import { createPrivateKey, createSign, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, constants, type ClientHttp2Session } from "node:http2";
import { canMeet, type Db } from "./db.js";
import { RELAY_MARK, type Relay } from "./relay.js";

/**
 * Phone notifications for a new interest, a new match and a new message.
 *
 * They pass through Apple and Google, so all three are exactly the same: something is new in
 * Vindhu. Never who, what, or even which of the three. The app shows the rest once it's open.
 */
export type PushPlatform = "ios" | "android";

/** What the notification says on iOS. Android gets no text at all: the app has its own copy of it. */
export const PUSH_TEXT = "You have something new in Vindhu";

/**
 * "gone": this phone no longer has the app, or turned notifications off, so forget its address.
 * "later": worth one more try. "refused": our settings are wrong; the sender has logged why.
 */
export type PushResult = "sent" | "gone" | "later" | "refused";

export interface PushSender {
  send(address: string): Promise<PushResult>;
  close?(): void;
}
export type PushSenders = Partial<Record<PushPlatform, PushSender>>;

type Warn = (message: string) => void;

/** How long Apple and Google keep trying a phone that is switched off. */
const KEEP_SECONDS = 3 * 24 * 60 * 60;
const TIMEOUT_MS = 15_000;

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

// ---- Apple --------------------------------------------------------------------

export interface ApnsSettings {
  /** The .p8 key's contents. */
  key: string;
  keyId: string;
  teamId: string;
  /** The app's bundle ID. */
  topic: string;
  /** Apple's production server, unless a test says otherwise. TestFlight uses production too. */
  url?: string;
  /** Goes to Apple through this instead. */
  relay?: Relay;
}

export class ApnsSender implements PushSender {
  private readonly key: KeyObject;
  private readonly url: string;
  private session: ClientHttp2Session | null = null;
  private token: { value: string; madeAt: number } | null = null;

  constructor(private readonly settings: ApnsSettings, private readonly warn: Warn = console.warn) {
    this.key = createPrivateKey(settings.key);
    this.url = settings.relay?.url ?? settings.url ?? "https://api.push.apple.com";
  }

  /** Apple wants the same token used for 20 to 60 minutes. */
  private authorization(): string {
    const now = Date.now();
    if (!this.token || now - this.token.madeAt > 45 * 60_000) {
      const unsigned = `${base64url({ alg: "ES256", kid: this.settings.keyId })}.${base64url({ iss: this.settings.teamId, iat: Math.floor(now / 1000) })}`;
      const signature = sign("sha256", Buffer.from(unsigned), { key: this.key, dsaEncoding: "ieee-p1363" });
      this.token = { value: `${unsigned}.${signature.toString("base64url")}`, madeAt: now };
    }
    return `bearer ${this.token.value}`;
  }

  /** One connection for everything, closed after a few quiet minutes. */
  private connection(): ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session;
    const session = connect(this.url);
    const forget = () => {
      if (this.session === session) this.session = null;
    };
    session.on("error", forget);
    session.on("close", forget);
    session.on("goaway", () => {
      forget();
      session.close();
    });
    session.setTimeout(5 * 60_000, () => session.close());
    session.unref();
    this.session = session;
    return session;
  }

  async send(address: string): Promise<PushResult> {
    let answer: { status: number; reason: string };
    try {
      answer = await this.post(address);
    } catch (e) {
      this.settings.relay?.failed("apple", e);
      return "later";
    }
    const { status, reason } = answer;
    if (status === 200) return "sent";
    if (status === 410 || reason === "BadDeviceToken") return "gone";
    if (status === 429 || status >= 500) return "later";
    if (reason === "ExpiredProviderToken") {
      this.token = null;
      return "later";
    }
    this.warn(`Apple refused a notification: ${status} ${reason}`);
    return "refused";
  }

  private post(address: string): Promise<{ status: number; reason: string }> {
    return new Promise((resolve, reject) => {
      const session = this.connection();
      const { relay } = this.settings;
      const request = session.request({
        ...relay?.headers,
        [constants.HTTP2_HEADER_METHOD]: "POST",
        [constants.HTTP2_HEADER_PATH]: `${relay ? "/apple" : ""}/3/device/${address}`,
        authorization: this.authorization(),
        "apns-topic": this.settings.topic,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + KEEP_SECONDS),
        // A newer one takes the place of the one before it.
        "apns-collapse-id": "new",
      });
      let status = 0;
      let mark: unknown;
      let body = "";
      request.setEncoding("utf8");
      request.setTimeout(TIMEOUT_MS, () => {
        // The connection may have died without saying so: the next one goes over a new connection,
        // and this one closes once whatever else is on it is done.
        if (this.session === session) this.session = null;
        request.destroy(new Error("timeout"));
        session.close();
      });
      request.on("response", (headers) => {
        status = Number(headers[constants.HTTP2_HEADER_STATUS]);
        mark = headers[RELAY_MARK];
      });
      request.on("data", (chunk: string) => (body += chunk));
      request.on("error", reject);
      request.on("close", () => reject(new Error("closed early")));
      request.on("end", () => {
        if (!status) return reject(new Error("no answer"));
        try {
          relay?.check("apple", mark, status);
        } catch (e) {
          return reject(e);
        }
        let reason = "";
        try {
          reason = String((JSON.parse(body || "{}") as { reason?: unknown }).reason ?? "");
        } catch {
          // The status says enough.
        }
        resolve({ status, reason });
      });
      request.end(JSON.stringify({ aps: { alert: PUSH_TEXT, sound: "default" } }));
    });
  }

  close(): void {
    this.session?.destroy();
    this.session = null;
  }
}

// ---- Google -------------------------------------------------------------------

export interface FcmSettings {
  projectId: string;
  /** The service account that may send, and its private key. */
  clientEmail: string;
  privateKey: string;
  packageName: string;
  /** Google's servers, unless a test says otherwise. */
  url?: string;
  authUrl?: string;
  /** Goes to Google through this instead. */
  relay?: Relay;
}

export class FcmSender implements PushSender {
  private readonly key: KeyObject;
  private access: { token: string; until: number } | null = null;

  constructor(private readonly settings: FcmSettings, private readonly warn: Warn = console.warn) {
    this.key = createPrivateKey(settings.privateKey);
  }

  private async post(place: "google" | "google-auth", path: string, headers: Record<string, string>, body: string): Promise<Response> {
    const { relay, url, authUrl } = this.settings;
    const direct = place === "google" ? (url ?? "https://fcm.googleapis.com") : (authUrl ?? "https://oauth2.googleapis.com");
    const res = await fetch(`${relay ? `${relay.url}/${place}` : direct}${path}`, {
      method: "POST",
      headers: { ...headers, ...relay?.headers },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((e: unknown) => {
      relay?.failed(place, e);
      throw e;
    });
    relay?.check(place, res.headers.get(RELAY_MARK), res.status);
    return res;
  }

  private async accessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.access && this.access.until > now + 60) return this.access.token;
    // The address it's for is always Google's, whatever address (`authUrl`) a test sends it to.
    const claims = {
      iss: this.settings.clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    };
    const unsigned = `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url(claims)}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(this.key).toString("base64url");
    const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` });
    const res = await this.post("google-auth", "/token", { "content-type": "application/x-www-form-urlencoded" }, body.toString());
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status < 500 && res.status !== 429) this.warn(`Google refused our notification key: ${res.status}`);
      throw new Error(`token ${res.status}`);
    }
    const { access_token, expires_in } = (await res.json()) as { access_token: string; expires_in: number };
    this.access = { token: access_token, until: now + expires_in };
    return access_token;
  }

  async send(address: string): Promise<PushResult> {
    try {
      const res = await this.post(
        "google",
        `/v1/projects/${this.settings.projectId}/messages:send`,
        { authorization: `Bearer ${await this.accessToken()}`, "content-type": "application/json" },
        JSON.stringify({
          message: {
            fid: address,
            // No text: the app writes the notification itself, so Google only learns that there is one.
            android: {
              priority: "HIGH",
              ttl: `${KEEP_SECONDS}s`,
              collapse_key: "new",
              restricted_package_name: this.settings.packageName,
              data: { new: "1" },
            },
          },
        }),
      );
      if (res.ok) {
        await res.body?.cancel();
        return "sent";
      }
      const text = await res.text();
      if (res.status === 404 && text.includes("UNREGISTERED")) return "gone";
      if (res.status === 401) this.access = null;
      if (res.status === 401 || res.status === 429 || res.status >= 500) return "later";
      const code = /"errorCode"\s*:\s*"(\w+)"/.exec(text)?.[1] ?? /"status"\s*:\s*"(\w+)"/.exec(text)?.[1] ?? "";
      this.warn(`Google refused a notification: ${res.status} ${code}`);
      return "refused";
    } catch {
      return "later";
    }
  }
}

// ---- Settings -----------------------------------------------------------------

export interface PushConfig {
  apns: { keyFile: string; keyId: string; teamId: string } | null;
  fcm: { serviceAccountFile: string } | null;
  /** Bundle ID and package name of the apps. */
  appId: string;
  /** Straight to Apple and Google, which then see this server's address. */
  direct: boolean;
}

/**
 * Opens the keys named in the settings. A missing or broken one only turns notifications off for
 * that platform, and says so: it must never keep the whole service from starting. The keys
 * themselves are never logged. Going straight to Apple and Google has to be asked for: a relay
 * that's missing or wrongly set must not give this server's address away.
 */
export function openPushSenders(config: PushConfig, relaySetting: Relay | "unusable" | null, warn: Warn = console.warn): PushSenders {
  const senders: PushSenders = {};
  if (!config.apns && !config.fcm) return senders;
  if (relaySetting === "unusable" || (!relaySetting && !config.direct)) {
    warn(relaySetting ? "RELAY_URL and RELAY_SECRET can't be used, so there are no notifications." : "Notifications need RELAY_URL and RELAY_SECRET, or PUSH_DIRECT=true. There are none until then.");
    return senders;
  }
  const relay = relaySetting ?? undefined;
  if (config.apns) {
    try {
      const { keyFile, keyId, teamId } = config.apns;
      senders.ios = new ApnsSender({ key: readFileSync(keyFile, "utf8"), keyId, teamId, topic: config.appId, relay }, warn);
    } catch (e) {
      warn(`APNS_KEY_FILE can't be used (${problem(e)}), so there are no iOS notifications.`);
    }
  }
  if (config.fcm) {
    try {
      const account = JSON.parse(readFileSync(config.fcm.serviceAccountFile, "utf8")) as Record<string, unknown>;
      const { project_id: projectId, client_email: clientEmail, private_key: privateKey } = account;
      if (typeof projectId !== "string" || typeof clientEmail !== "string" || typeof privateKey !== "string") throw new Error("not a service account file");
      senders.android = new FcmSender({ projectId, clientEmail, privateKey, packageName: config.appId, relay }, warn);
    } catch (e) {
      warn(`FCM_SERVICE_ACCOUNT_FILE can't be used (${problem(e)}), so there are no Android notifications.`);
    }
  }
  return senders;
}

/** Only an error's code or our own words: a parser's message can quote the file it was reading. */
function problem(e: unknown): string {
  const { code, message } = e as { code?: string; message?: string };
  return code ?? (message === "not a service account file" ? message : "not a valid key");
}

/** Local development: says that a notification would have gone out. */
export class LogPushSender implements PushSender {
  constructor(private readonly platform: PushPlatform) {}
  async send(address: string): Promise<PushResult> {
    console.log(`[push] ${this.platform} ${address.slice(0, 6)}…: ${PUSH_TEXT}`);
    return "sent";
  }
}

// ---- Who gets one, and when -----------------------------------------------------

/** How long a sign-in lasts. A phone whose sign-in has run out gets no more notifications. */
export const SIGN_IN_DAYS = 30;

export interface Notifier {
  /** There's something new for this person, because of `from`. Returns at once: nothing waits for Apple or Google. */
  news(uid: string, from: string): void;
  /** They're using the app right now. */
  active(uid: string): void;
  /** Resolves when nothing is being sent (for tests). */
  settled(): Promise<void>;
  close(): void;
}

export function createNotifier(options: {
  db: Db;
  senders: PushSenders;
  log: (e: unknown) => void;
  /** At most one notification per person in this time, whatever happens. */
  gapMs?: number;
  retryMs?: number;
}): Notifier {
  const { db, senders, log, gapMs = 60_000, retryMs = 60_000 } = options;
  const platforms = Object.keys(senders);
  const lastSent = new Map<string, number>();
  const lastActive = new Map<string, number>();
  const waiting = new Map<string, { timer: NodeJS.Timeout; from: Set<string> }>();
  const retries = new Set<NodeJS.Timeout>();
  const sending = new Set<Promise<void>>();
  let closed = false;

  function forgetOld(map: Map<string, number>, now: number) {
    if (map.size > 5_000) for (const [uid, at] of map) if (now - at > gapMs) map.delete(uid);
  }

  function start(work: Promise<void>) {
    const mine = work.catch(log).finally(() => sending.delete(mine));
    sending.add(mine);
  }

  function sendNow(uid: string, from: Set<string>) {
    const now = Date.now();
    forgetOld(lastSent, now);
    lastSent.set(uid, now);
    start(toAllPhones(uid, from));
  }

  /** Whether there's still something of theirs to find. A block, an unmatch or a withdrawn interest takes it back. */
  async function stillThere(uid: string, from: Set<string>): Promise<boolean> {
    const found = await db.query(
      `SELECT 1 FROM users u WHERE u.id = ANY($2::uuid[]) AND NOT u.banned
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker = u.id AND b.blocked = $1) OR (b.blocker = $1 AND b.blocked = u.id))
         AND (EXISTS (SELECT 1 FROM matches m WHERE m.user_a = LEAST(u.id, $1) AND m.user_b = GREATEST(u.id, $1))
           OR EXISTS (SELECT 1 FROM interests i JOIN profiles a ON a.user_id = i.from_user JOIN profiles b ON b.user_id = i.to_user
             WHERE i.from_user = u.id AND i.to_user = $1 AND i.status = 'pending' AND ${canMeet("a", "b")}))
       LIMIT 1`,
      [uid, [...from]],
    );
    return found.length > 0;
  }

  async function toAllPhones(uid: string, from: Set<string>): Promise<void> {
    // Checked at the last moment: they may have been banned or moved to another phone since.
    const phones = await db.query<{ platform: PushPlatform; address: string }>(
      `SELECT d.platform, d.address FROM push_devices d JOIN users u ON u.id = d.user_id
       WHERE d.user_id = $1 AND d.platform = ANY($2::text[]) AND NOT u.banned
         AND (u.tokens_valid_after IS NULL OR d.signed_in_at >= u.tokens_valid_after)
         AND d.signed_in_at > now() - make_interval(days => $3)`,
      [uid, platforms, SIGN_IN_DAYS],
    );
    if (phones.length === 0 || !(await stillThere(uid, from))) return;
    await Promise.all(phones.map((p) => toPhone(uid, p.platform, p.address, from)));
  }

  /** Without `from` this was the second try. */
  async function toPhone(uid: string, platform: PushPlatform, address: string, from?: Set<string>): Promise<void> {
    const asked = new Date();
    const result = await senders[platform]!.send(address);
    if (result === "gone") {
      // Unless the phone told us its address again meanwhile.
      await db.query("DELETE FROM push_devices WHERE platform = $1 AND address = $2 AND told_at <= $3", [platform, address, asked]);
    } else if (result === "later" && from && !closed) {
      const timer = setTimeout(() => {
        retries.delete(timer);
        if (!closed) start(retry(uid, platform, address, from, asked.getTime()));
      }, retryMs);
      timer.unref();
      retries.add(timer);
    }
  }

  async function retry(uid: string, platform: PushPlatform, address: string, from: Set<string>, since: number): Promise<void> {
    if ((lastActive.get(uid) ?? 0) > since) return;
    // Another one has gone out meanwhile, or is about to: that says the same.
    if ((lastSent.get(uid) ?? 0) > since || waiting.has(uid)) return;
    // They may have signed out or turned notifications off while this waited.
    const still = await db.query("SELECT 1 FROM push_devices WHERE user_id = $1 AND platform = $2 AND address = $3", [uid, platform, address]);
    if (still.length === 0 || !(await stillThere(uid, from))) return;
    lastSent.set(uid, Date.now());
    await toPhone(uid, platform, address);
  }

  return {
    news(uid, sender) {
      if (closed || platforms.length === 0) return;
      const now = Date.now();
      const wait = (lastSent.get(uid) ?? -Infinity) + gapMs - now;
      const already = waiting.get(uid);
      if (wait <= 0 && !already) return sendNow(uid, new Set([sender]));
      // Someone writing ten messages in a row makes one or two notifications, not ten. The later
      // one is only for people who haven't opened the app since: the others have seen it already.
      clearTimeout(already?.timer);
      const from = (already?.from ?? new Set()).add(sender);
      const timer = setTimeout(() => {
        waiting.delete(uid);
        if ((lastActive.get(uid) ?? 0) <= now) sendNow(uid, from);
      }, Math.max(wait, 0));
      timer.unref();
      waiting.set(uid, { timer, from });
    },
    active(uid) {
      if (platforms.length === 0) return;
      const now = Date.now();
      forgetOld(lastActive, now);
      lastActive.set(uid, now);
    },
    async settled() {
      while (sending.size > 0) await Promise.all(sending);
    },
    close() {
      closed = true;
      for (const timer of [...[...waiting.values()].map((w) => w.timer), ...retries]) clearTimeout(timer);
      for (const sender of Object.values(senders)) sender.close?.();
    },
  };
}
