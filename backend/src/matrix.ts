import { createHmac, randomBytes } from "node:crypto";
import type { Config } from "./config.js";

/**
 * Provisions Matrix accounts on our Synapse. The API never sees message content:
 * chats are end-to-end encrypted between the two apps.
 *
 * Users get a random, single-use password. The app logs in with it once and then
 * replaces it with one only the phone knows (see docs/THREAT_MODEL.md), so the
 * API cannot log in as anyone afterwards.
 */
export interface MatrixAdmin {
  /** Creates the account, or (if it exists) resets its password. Returns which happened. */
  setPassword(localpart: string, password: string, displayName: string): Promise<"created" | "reset">;
  deactivateUser(mxid: string): Promise<void>;
  /** Locks or unlocks an account: a locked account can't use the chat server at all (used for bans). */
  setLocked(mxid: string, locked: boolean): Promise<void>;
  /** The room's current state events, or null if the room doesn't exist. */
  roomState(roomId: string): Promise<StateEvent[] | null>;
  /** Removes everyone from the room and purges it (used when a match ends). */
  deleteRoom(roomId: string): Promise<void>;
  /** Rooms the account has joined ([] if it has no chat account). */
  joinedRooms(mxid: string): Promise<string[]>;
}

export interface StateEvent {
  type: string;
  state_key: string;
  sender: string;
  content: Record<string, unknown>;
}

/**
 * Why a room can't be a match's chat, or null if it can: it must be created by `creator`,
 * invite-only, encrypted with Megolm, nobody but the two of them may ever have been a member
 * (someone who left still counts: a room isn't reused for a new match), `other` must be invited
 * or already in it (otherwise a room nobody can join could take the match's one chat), and `other`
 * must have at least the creator's power and be allowed to write (or the creator could mute or kick them).
 */
export function roomProblem(state: StateEvent[], creator: string, other: string): string | null {
  const find = (type: string) => state.find((e) => e.type === type && e.state_key === "");
  const create = find("m.room.create");
  if (!create) return "no_room";
  if (create.sender !== creator) return "not_creator";
  if (create.content.type !== undefined) return "special_room";
  // Room version 12 lists extra creators, who outrank everyone: only the match may be one.
  const extra = create.content.additional_creators;
  if (extra !== undefined && (!Array.isArray(extra) || extra.some((u) => u !== other))) return "other_creators";
  if (find("m.room.join_rules")?.content.join_rule !== "invite") return "not_invite_only";
  if (find("m.room.encryption")?.content.algorithm !== MEGOLM) return "not_encrypted";
  if (find("m.room.history_visibility")?.content.history_visibility === "world_readable") return "world_readable";
  const members = state.filter((e) => e.type === "m.room.member");
  if (members.some((e) => e.state_key !== creator && e.state_key !== other)) return "other_members";
  if (members.find((e) => e.state_key === creator)?.content.membership !== "join") return "creator_left";
  const theirs = members.find((e) => e.state_key === other)?.content.membership;
  if (theirs !== "invite" && theirs !== "join") return "other_not_invited";
  const levels = find("m.room.power_levels")?.content;
  if (!levels) return "no_power_levels";
  const level = powerLevel(create, levels);
  const writeLevel = num((levels.events as Record<string, unknown> | undefined)?.["m.room.encrypted"]) ?? num(levels.events_default) ?? 0;
  if (level(other) < level(creator) || level(other) < writeLevel) return "unequal_power";
  return null;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/**
 * Someone's power level in a room. From room version 12 on, the creator and any additional
 * creators outrank everyone (they aren't listed in the power levels at all).
 */
function powerLevel(create: StateEvent, levels: Record<string, unknown>): (user: string) => number {
  const version = String(create.content.room_version ?? "1");
  const creatorsPrivileged = /^\d+$/.test(version) && Number(version) >= 12;
  const extra = Array.isArray(create.content.additional_creators) ? create.content.additional_creators : [];
  const creators = new Set([create.sender, ...extra.filter((u): u is string => typeof u === "string")]);
  const users = (levels.users ?? {}) as Record<string, unknown>;
  return (user) => {
    if (creatorsPrivileged && creators.has(user)) return Infinity;
    return num(users[user]) ?? num(levels.users_default) ?? 0;
  };
}

/** The only room encryption the apps use (and the only one the homeserver module accepts). */
export const MEGOLM = "m.megolm.v1.aes-sha2";

export function matrixLocalpart(userId: string): string {
  return "u_" + userId.replace(/-/g, "").toLowerCase();
}

export function matrixUserId(userId: string, serverName: string): string {
  return `@${matrixLocalpart(userId)}:${serverName}`;
}

/** Parses "@u_<hex>:server" back to our UUID, or null if it isn't one of ours. */
export function userIdFromMxid(mxid: string, serverName: string): string | null {
  const m = /^@u_([0-9a-f]{32}):(.+)$/.exec(mxid);
  if (!m || m[2] !== serverName) return null;
  const h = m[1];
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The admin bot's Matrix name: "vindhu-admin-" and a part only someone with the server's secret can work out. */
export function adminLocalpart(passwordPepper: string): string {
  return "vindhu-admin-" + createHmac("sha256", passwordPepper).update("matrix-admin-name").digest("hex").slice(0, 16);
}

export function oneTimePassword(): string {
  return randomBytes(32).toString("base64url");
}

/** Every request to Synapse gives up after this long, so a stuck homeserver can't hold requests open. */
const SYNAPSE_TIMEOUT_MS = 30_000;
const timedFetch = (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(SYNAPSE_TIMEOUT_MS) });

export class SynapseAdmin implements MatrixAdmin {
  private adminToken: string | null = null;
  private adminLogin: Promise<string> | null = null;

  constructor(private readonly cfg: Config["matrix"]) {}

  /** Shared-secret registration. Returns false if the user already exists. */
  private async register(username: string, password: string, displayName: string, admin: boolean): Promise<boolean> {
    const url = `${this.cfg.internalUrl}/_synapse/admin/v1/register`;
    const nonceRes = await timedFetch(url);
    if (!nonceRes.ok) throw new Error(`Synapse nonce request failed: ${nonceRes.status}`);
    const { nonce } = (await nonceRes.json()) as { nonce: string };
    const mac = createHmac("sha1", this.cfg.registrationSharedSecret)
      .update([nonce, username, password, admin ? "admin" : "notadmin"].join("\x00"))
      .digest("hex");
    const res = await timedFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nonce, username, displayname: displayName, password, admin, mac }),
    });
    if (res.ok) return true;
    const body = (await res.json().catch(() => ({}))) as { errcode?: string };
    if (body.errcode === "M_USER_IN_USE") return false;
    throw new Error(`Synapse registration failed: ${res.status} ${JSON.stringify(body)}`);
  }

  /**
   * The internal admin bot is the only account whose password is derived from a server secret.
   * Its name is derived from one too: Synapse refuses logins to an account after a few wrong
   * passwords, so anyone who knew the name could keep the API from signing in.
   */
  private getAdminToken(): Promise<string> {
    if (this.adminToken) {
      this.demoteLegacyOnce(this.adminToken);
      return Promise.resolve(this.adminToken);
    }
    // One login at a time: requests that arrive meanwhile wait for it.
    this.adminLogin ??= this.loginAdmin().finally(() => {
      this.adminLogin = null;
    });
    return this.adminLogin;
  }

  private async loginAdmin(): Promise<string> {
    const username = adminLocalpart(this.cfg.passwordPepper);
    const password = createHmac("sha256", this.cfg.passwordPepper).update("matrix-admin").digest("base64url");
    await this.register(username, password, "Vindhu", true);
    const res = await timedFetch(`${this.cfg.internalUrl}/_matrix/client/v3/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user: username }, password }),
    });
    if (!res.ok) throw new Error(`Admin login failed: ${res.status}`);
    this.adminToken = ((await res.json()) as { access_token: string }).access_token;
    this.demoteLegacyOnce(this.adminToken);
    return this.adminToken;
  }

  /** In the background. Tried again with the next admin request if it fails. */
  private demoteLegacyOnce(token: string): void {
    this.legacyDemoted ??= this.demoteLegacyAdmin(token).catch((e) => {
      console.warn("Taking admin rights from the old @vindhu-admin account failed; will retry:", (e as Error).message);
      this.legacyDemoted = null;
    });
  }

  private legacyDemoted: Promise<void> | null = null;

  /**
   * Older versions used a fixed name, @vindhu-admin, for the admin bot. Anyone who ever learned
   * its password could act as a server admin, so on upgrade it loses its admin rights.
   */
  private async demoteLegacyAdmin(token: string): Promise<void> {
    const legacy = `@vindhu-admin:${this.cfg.serverName}`;
    if (legacy === `@${adminLocalpart(this.cfg.passwordPepper)}:${this.cfg.serverName}`) return;
    const url = `${this.cfg.internalUrl}/_synapse/admin/v2/users/${encodeURIComponent(legacy)}`;
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const res = await timedFetch(url, { headers });
    if (res.status === 404) return;
    if (!res.ok) throw new Error(`lookup: ${res.status}`);
    if (((await res.json()) as { admin?: boolean }).admin !== true) return;
    const put = await timedFetch(url, { method: "PUT", headers, body: JSON.stringify({ admin: false }) });
    if (!put.ok) throw new Error(`change: ${put.status}`);
  }

  /** An admin request. If Synapse no longer accepts the token, signs in again once and retries. */
  private async adminFetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
    let used = "";
    const send = async () => {
      const token = (used = await this.getAdminToken());
      return timedFetch(`${this.cfg.internalUrl}${path}`, {
        method: init.method ?? "GET",
        headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    };
    const res = await send();
    if (res.status !== 401) return res;
    // Another request may already have signed in again: only a token nobody replaced is dropped.
    if (this.adminToken === used) this.adminToken = null;
    return send();
  }

  private admin(method: string, path: string, body: unknown): Promise<Response> {
    return this.adminFetch(path, { method, body });
  }

  async setPassword(localpart: string, password: string, displayName: string): Promise<"created" | "reset"> {
    if (await this.register(localpart, password, displayName, false)) return "created";
    const mxid = `@${localpart}:${this.cfg.serverName}`;
    // Signing out every existing device: a reset means the old phone is gone or untrusted.
    const res = await this.admin("POST", `/_synapse/admin/v1/reset_password/${encodeURIComponent(mxid)}`, {
      new_password: password,
      logout_devices: true,
    });
    if (!res.ok) throw new Error(`Password reset failed: ${res.status}`);
    return "reset";
  }

  async deactivateUser(mxid: string): Promise<void> {
    const res = await this.admin("POST", `/_synapse/admin/v1/deactivate/${encodeURIComponent(mxid)}`, { erase: true });
    if (!res.ok && res.status !== 404) throw new Error(`Deactivate failed: ${res.status}`);
    // After the erase, so a problem here can't leave the account active.
    await this.deleteUploads(mxid);
  }

  /** Deletes the files (photos) the user uploaded. They're encrypted, but nothing should outlive the account. */
  private async deleteUploads(mxid: string): Promise<void> {
    // Each call deletes one page of the user's media; repeat until none is left.
    for (let page = 0; page < 100; page++) {
      const res = await this.adminFetch(`/_synapse/admin/v1/users/${encodeURIComponent(mxid)}/media?limit=500`, { method: "DELETE" });
      if (res.status === 404) return;
      if (!res.ok) throw new Error(`Media delete failed: ${res.status}`);
      const { deleted_media } = (await res.json()) as { deleted_media?: string[] };
      if (!deleted_media?.length) return;
    }
  }

  async setLocked(mxid: string, locked: boolean): Promise<void> {
    const path = `/_synapse/admin/v2/users/${encodeURIComponent(mxid)}`;
    // This PUT would create the account if it didn't exist; someone who never chatted has none.
    const exists = await this.adminFetch(path);
    if (exists.status === 404) return;
    if (!exists.ok) throw new Error(`User lookup failed: ${exists.status}`);
    const res = await this.admin("PUT", path, { locked });
    if (!res.ok) throw new Error(`Lock failed: ${res.status}`);
  }

  async roomState(roomId: string): Promise<StateEvent[] | null> {
    const res = await this.adminFetch(`/_synapse/admin/v1/rooms/${encodeURIComponent(roomId)}/state`);
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) throw new Error(`Room state failed: ${res.status}`);
    return ((await res.json()) as { state: StateEvent[] }).state;
  }

  async joinedRooms(mxid: string): Promise<string[]> {
    const res = await this.adminFetch(`/_synapse/admin/v1/users/${encodeURIComponent(mxid)}/joined_rooms`);
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`Joined rooms failed: ${res.status}`);
    return ((await res.json()) as { joined_rooms: string[] }).joined_rooms;
  }

  async deleteRoom(roomId: string): Promise<void> {
    // Runs in the background on Synapse: everyone is made to leave, then the room is purged.
    const res = await this.admin("DELETE", `/_synapse/admin/v2/rooms/${encodeURIComponent(roomId)}`, {
      block: false,
      purge: true,
    });
    if (!res.ok && res.status !== 404) throw new Error(`Room delete failed: ${res.status}`);
  }
}
