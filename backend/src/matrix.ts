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
 * (someone who left still counts: a room isn't reused for a new match), and `other` must be invited
 * or already in it (otherwise a room nobody can join could take the match's one chat).
 */
export function roomProblem(state: StateEvent[], creator: string, other: string): string | null {
  const find = (type: string) => state.find((e) => e.type === type && e.state_key === "");
  const create = find("m.room.create");
  if (!create) return "no_room";
  if (create.sender !== creator) return "not_creator";
  if (create.content.type !== undefined) return "special_room";
  if (find("m.room.join_rules")?.content.join_rule !== "invite") return "not_invite_only";
  if (find("m.room.encryption")?.content.algorithm !== MEGOLM) return "not_encrypted";
  if (find("m.room.history_visibility")?.content.history_visibility === "world_readable") return "world_readable";
  const members = state.filter((e) => e.type === "m.room.member");
  if (members.some((e) => e.state_key !== creator && e.state_key !== other)) return "other_members";
  if (members.find((e) => e.state_key === creator)?.content.membership !== "join") return "creator_left";
  const theirs = members.find((e) => e.state_key === other)?.content.membership;
  if (theirs !== "invite" && theirs !== "join") return "other_not_invited";
  return null;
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

export function oneTimePassword(): string {
  return randomBytes(32).toString("base64url");
}

export class SynapseAdmin implements MatrixAdmin {
  private adminToken: string | null = null;

  constructor(private readonly cfg: Config["matrix"]) {}

  /** Shared-secret registration. Returns false if the user already exists. */
  private async register(username: string, password: string, displayName: string, admin: boolean): Promise<boolean> {
    const url = `${this.cfg.internalUrl}/_synapse/admin/v1/register`;
    const nonceRes = await fetch(url);
    if (!nonceRes.ok) throw new Error(`Synapse nonce request failed: ${nonceRes.status}`);
    const { nonce } = (await nonceRes.json()) as { nonce: string };
    const mac = createHmac("sha1", this.cfg.registrationSharedSecret)
      .update([nonce, username, password, admin ? "admin" : "notadmin"].join("\x00"))
      .digest("hex");
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nonce, username, displayname: displayName, password, admin, mac }),
    });
    if (res.ok) return true;
    const body = (await res.json().catch(() => ({}))) as { errcode?: string };
    if (body.errcode === "M_USER_IN_USE") return false;
    throw new Error(`Synapse registration failed: ${res.status} ${JSON.stringify(body)}`);
  }

  /** The internal admin bot is the only account whose password is derived from a server secret. */
  private async getAdminToken(): Promise<string> {
    if (this.adminToken) return this.adminToken;
    const username = "vindhu-admin";
    const password = createHmac("sha256", this.cfg.passwordPepper).update("matrix-admin").digest("base64url");
    await this.register(username, password, "Vindhu", true);
    const res = await fetch(`${this.cfg.internalUrl}/_matrix/client/v3/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user: username }, password }),
    });
    if (!res.ok) throw new Error(`Admin login failed: ${res.status}`);
    this.adminToken = ((await res.json()) as { access_token: string }).access_token;
    return this.adminToken;
  }

  private async admin(method: string, path: string, body: unknown): Promise<Response> {
    const token = await this.getAdminToken();
    return fetch(`${this.cfg.internalUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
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
    const token = await this.getAdminToken();
    // Each call deletes one page of the user's media; repeat until none is left.
    for (let page = 0; page < 100; page++) {
      const res = await fetch(
        `${this.cfg.internalUrl}/_synapse/admin/v1/users/${encodeURIComponent(mxid)}/media?limit=500`,
        { method: "DELETE", headers: { authorization: `Bearer ${token}` } },
      );
      if (res.status === 404) return;
      if (!res.ok) throw new Error(`Media delete failed: ${res.status}`);
      const { deleted_media } = (await res.json()) as { deleted_media?: string[] };
      if (!deleted_media?.length) return;
    }
  }

  async setLocked(mxid: string, locked: boolean): Promise<void> {
    const path = `/_synapse/admin/v2/users/${encodeURIComponent(mxid)}`;
    // This PUT would create the account if it didn't exist; someone who never chatted has none.
    const token = await this.getAdminToken();
    const exists = await fetch(`${this.cfg.internalUrl}${path}`, { headers: { authorization: `Bearer ${token}` } });
    if (exists.status === 404) return;
    if (!exists.ok) throw new Error(`User lookup failed: ${exists.status}`);
    const res = await this.admin("PUT", path, { locked });
    if (!res.ok) throw new Error(`Lock failed: ${res.status}`);
  }

  async roomState(roomId: string): Promise<StateEvent[] | null> {
    const token = await this.getAdminToken();
    const res = await fetch(`${this.cfg.internalUrl}/_synapse/admin/v1/rooms/${encodeURIComponent(roomId)}/state`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) throw new Error(`Room state failed: ${res.status}`);
    return ((await res.json()) as { state: StateEvent[] }).state;
  }

  async joinedRooms(mxid: string): Promise<string[]> {
    const token = await this.getAdminToken();
    const res = await fetch(`${this.cfg.internalUrl}/_synapse/admin/v1/users/${encodeURIComponent(mxid)}/joined_rooms`, {
      headers: { authorization: `Bearer ${token}` },
    });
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
