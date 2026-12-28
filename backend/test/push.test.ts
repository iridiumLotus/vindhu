import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createHttp2Server, type Http2Server, type IncomingHttpHeaders } from "node:http2";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parsePush, type Config } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { matrixUserId, type MatrixAdmin } from "../src/matrix.js";
import { ApnsSender, FcmSender, openPushSenders, type PushPlatform, type PushResult } from "../src/push.js";
import { parseRelay } from "../src/relay.js";

const config: Config = {
  port: 0,
  databaseUrl: "",
  jwtSecret: "test-secret",
  devOtp: true,
  otpPepper: "pepper",
  matrix: { internalUrl: "x", publicUrl: "https://api.vindhu.test", serverName: "vindhu.test", registrationSharedSecret: "s", passwordPepper: "p" },
  internalToken: "internal",
  contactEmail: "privacy@vindhu.test",
  siteUrl: "https://vindhu.test",
  smtpUrl: null,
  mailFrom: "Vindhu <noreply@vindhu.test>",
  reviewEmail: "review@vindhu.test",
  reviewCode: "123456",
  reviewContacts: ["helper@vindhu.test"],
  testEmails: [],
  adminEmails: [],
};
const matrix: MatrixAdmin = {
  async setPassword() { return "created"; },
  async deactivateUser() {},
  async setLocked() {},
  async roomState() { return null; },
  async deleteRoom() {},
  async joinedRooms() { return []; },
};

const GAP = 120;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("who gets a notification", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let sent: string[] = [];
  let answer: (address: string) => PushResult = () => "sent";
  let n = 0;
  const sender = (platform: PushPlatform) => ({ async send(address: string) { sent.push(`${platform}:${address}`); return answer(address); } });

  beforeAll(async () => {
    const pg = new PGlite();
    db = {
      async query(sql, params = []) { return (await pg.query(sql, params as unknown[])).rows as never; },
      async exec(sql) { await pg.exec(sql); },
      async close() { await pg.close(); },
    };
    await migrate(db);
    app = await buildApp({ db, config, matrix, push: { ios: sender("ios"), android: sender("android") }, pushTiming: { gapMs: GAP, retryMs: 60 } });
  });
  afterAll(async () => { await app.close(); await db.close(); });
  beforeEach(() => { sent = []; answer = () => "sent"; });

  async function call(method: string, url: string, token?: string, body?: unknown) {
    const res = await app.inject({
      method: method as "GET", url, remoteAddress: `10.8.${Math.floor(++n / 250)}.${n % 250}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  }
  const settled = () => (app as unknown as { notificationsSettled: () => Promise<void> }).notificationsSettled();

  /** Signed in `ago` seconds ago, with the API's own key. */
  const signIn = (id: string, ago = 0) => app.jwt.sign({ sub: id, iat: Math.floor(Date.now() / 1000) - ago });
  let people = 0;
  async function person(gender: "male" | "female", email = `p${++people}@vindhu.test`) {
    const [{ id }] = await db.query<{ id: string }>("INSERT INTO users (email) VALUES ($1) RETURNING id", [email]);
    await db.query(
      "INSERT INTO profiles (user_id, display_name, gender, birth_date, marital_status, looking_for, atoll, island) VALUES ($1, 'Someone', $2, '1995-01-01', 'never_married', 'marriage', '', '')",
      [id, gender],
    );
    return { id, token: signIn(id), mxid: matrixUserId(id, "vindhu.test") };
  }
  const phone = (c: string) => c.repeat(22);
  async function on(token: string, c: string) {
    expect((await call("PUT", "/v1/me/notifications", token, { platform: "android", address: phone(c) })).body).toEqual({ on: true });
  }
  async function pair() {
    const [a, b] = [await person("male"), await person("female")];
    const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    const room = `!${a.id}:vindhu.test`;
    await db.query("INSERT INTO matches (user_a, user_b, room_id) VALUES ($1, $2, $3)", [lo, hi, room]);
    const write = (from: { mxid: string }) =>
      app.inject({ method: "POST", url: "/internal/new-message", headers: { authorization: "Bearer internal" }, payload: { room, sender: from.mxid } });
    return { a, b, room, write };
  }

  it("says which platforms this server can reach", async () => {
    const a = await person("male");
    expect((await call("GET", "/v1/me", a.token)).body.notifications).toEqual(["ios", "android"]);
  });

  it("nobody who didn't ask for them", async () => {
    const [a, b] = [await person("male"), await person("female")];
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await settled();
    expect(sent).toEqual([]);
  });

  it("nobody about an interest that's hidden by the time it would be told", async () => {
    const [a, b, c] = [await person("male"), await person("female"), await person("male")];
    await on(b.token, "h");
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await settled();
    expect(sent).toHaveLength(1);
    // The next one waits for the gap, and she looks for friends before that.
    await call("POST", `/v1/interests/${b.id}`, c.token);
    await db.query("UPDATE profiles SET looking_for = 'friendship', friends = true WHERE user_id = $1", [b.id]);
    await wait(GAP + 40);
    await settled();
    expect(sent).toHaveLength(1);
  });

  it("a new interest, once, even when it's withdrawn and sent again", async () => {
    const [a, b] = [await person("male"), await person("female")];
    await on(b.token, "a");
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await settled();
    expect(sent).toEqual([`android:${phone("a")}`]);
    await wait(GAP + 20);
    await call("DELETE", `/v1/interests/${b.id}`, a.token);
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await wait(GAP + 40);
    expect(sent).toHaveLength(1);
  });

  it("a match tells the other person, both ways it can happen", async () => {
    const [a, b, c] = [await person("male"), await person("female"), await person("female")];
    await on(a.token, "b");
    await on(b.token, "c");
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await settled();
    sent = [];
    expect((await call("POST", `/v1/interests/${a.id}/accept`, b.token)).body.status).toBe("matched");
    await settled();
    expect(sent).toEqual([`android:${phone("b")}`]);
    // Both sent an interest: the first one hears of it.
    await wait(GAP + 20);
    await call("POST", `/v1/interests/${c.id}`, a.token);
    sent = [];
    expect((await call("POST", `/v1/interests/${a.id}`, c.token)).body.status).toBe("matched");
    await settled();
    expect(sent).toEqual([`android:${phone("b")}`]);
  });

  it("a decline tells nobody", async () => {
    const [a, b] = [await person("male"), await person("female")];
    await on(a.token, "d");
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await call("POST", `/v1/interests/${a.id}/decline`, b.token);
    await settled();
    expect(sent).toEqual([]);
  });

  it("the store reviewer's interest in a real person looks sent and goes nowhere", async () => {
    const reviewer = await person("male", "review@vindhu.test");
    const b = await person("female");
    await on(b.token, "e");
    expect((await call("POST", `/v1/interests/${b.id}`, reviewer.token)).body).toEqual({ status: "sent" });
    await settled();
    expect(sent).toEqual([]);
  });

  it("a message tells only the other person", async () => {
    const { a, b, write } = await pair();
    await on(a.token, "f");
    await on(b.token, "g");
    expect((await write(a)).json()).toEqual({ ok: true });
    await settled();
    expect(sent).toEqual([`android:${phone("g")}`]);
  });

  it("not for a message from outside the match, from someone blocked or banned, or without the homeserver's password", async () => {
    const { a, b, room, write } = await pair();
    const stranger = await person("male");
    await on(b.token, "h");
    await write(stranger);
    await write({ mxid: "@bot:elsewhere.test" });
    const wrong = await app.inject({ method: "POST", url: "/internal/new-message", headers: { authorization: "Bearer nope" }, payload: { room, sender: a.mxid } });
    expect(wrong.statusCode).toBe(401);
    await db.query("UPDATE users SET banned = true WHERE id = $1", [a.id]);
    await write(a);
    await db.query("UPDATE users SET banned = false WHERE id = $1", [a.id]);
    await db.query("INSERT INTO blocks (blocker, blocked, listed) VALUES ($1, $2, true)", [b.id, a.id]);
    await write(a);
    await settled();
    expect(sent).toEqual([]);
  });

  it("many messages at once make one now and one later", async () => {
    const { a, b, write } = await pair();
    await on(b.token, "i");
    for (let i = 0; i < 10; i++) await write(a);
    await settled();
    expect(sent).toHaveLength(1);
    await wait(GAP + 60);
    expect(sent).toHaveLength(2);
    await wait(GAP + 60);
    expect(sent).toHaveLength(2);
  });

  it("not the later one, when the app was opened since", async () => {
    const { a, b, write } = await pair();
    await on(b.token, "j");
    await write(a);
    await write(a);
    await wait(5);
    await call("GET", "/v1/me", b.token);
    await wait(GAP + 60);
    expect(sent).toHaveLength(1);
  });

  it("not the later one, when what it was about has been taken back", async () => {
    const { a, b, write } = await pair();
    const c = await person("male");
    await on(b.token, "u");
    await write(a);
    await write(a);
    await call("POST", `/v1/interests/${b.id}`, c.token);
    await db.query("INSERT INTO blocks (blocker, blocked, listed) VALUES ($1, $2, true)", [a.id, b.id]);
    await call("DELETE", `/v1/interests/${b.id}`, c.token);
    await wait(GAP + 60);
    expect(sent).toHaveLength(1);
    // One of the two still stands: they're told.
    const d = await person("male");
    await wait(GAP);
    await call("POST", `/v1/interests/${b.id}`, d.token);
    await settled();
    expect(sent).toHaveLength(2);
    const e = await person("male");
    await call("POST", `/v1/interests/${b.id}`, e.token);
    await call("DELETE", `/v1/interests/${b.id}`, d.token);
    await wait(GAP + 60);
    expect(sent).toHaveLength(3);
  });

  it("stops when it's turned off, and only on that phone", async () => {
    const { a, b, write } = await pair();
    const other = signIn(b.id, 100);
    await on(b.token, "k");
    await on(other, "l");
    // Without a sign-in: the app may only get through after signing out.
    expect((await call("POST", "/v1/notifications/off", undefined, { platform: "android", address: phone("k") })).body).toEqual({ on: false });
    await write(a);
    await settled();
    expect(sent).toEqual([`android:${phone("l")}`]);
  });

  it("a phone belongs to whoever signed in on it last, and a sign-in has one address", async () => {
    const { a, b, write } = await pair();
    const newcomer = await person("male");
    await on(b.token, "m");
    await on(newcomer.token, "m");
    await write(a);
    await settled();
    expect(sent).toEqual([]);
    await on(b.token, "n");
    await on(b.token, "o");
    await wait(GAP + 20);
    await write(a);
    await settled();
    expect(sent).toEqual([`android:${phone("o")}`]);
  });

  it("ends with the sign-in: after 30 days, after chat moved to another phone, and on a ban", async () => {
    const { a, b, write } = await pair();
    await on(signIn(b.id, 29 * 86400), "p");
    await db.query("UPDATE push_devices SET signed_in_at = now() - interval '31 days' WHERE user_id = $1", [b.id]);
    await write(a);
    await settled();
    expect(sent).toEqual([]);
    // Signing in again on the same phone starts over.
    await on(b.token, "p");
    await wait(GAP + 20);
    await write(a);
    await settled();
    expect(sent).toHaveLength(1);
    await db.query("UPDATE users SET tokens_valid_after = now() + interval '1 minute' WHERE id = $1", [b.id]);
    await wait(GAP + 20);
    await write(a);
    await settled();
    expect(sent).toHaveLength(1);
  });

  it("a new phone taking over chat forgets the old one", async () => {
    const b = await person("female");
    await on(signIn(b.id, 500), "q");
    const now = signIn(b.id);
    await on(now, "r");
    await db.query("UPDATE users SET matrix_claimed = true WHERE id = $1", [b.id]);
    expect((await call("POST", "/v1/me/matrix-credentials", now, { reset: true })).status).toBe(200);
    expect(await db.query("SELECT address FROM push_devices WHERE user_id = $1", [b.id])).toEqual([{ address: phone("r") }]);
  });

  it("goes with the account", async () => {
    const b = await person("female");
    await on(b.token, "s");
    expect((await call("DELETE", "/v1/me", b.token)).status).toBe(200);
    expect(await db.query("SELECT 1 FROM push_devices WHERE address = $1", [phone("s")])).toEqual([]);
  });

  it("forgets a phone that's gone, tries again when it's worth it, and never answers slower or fails for it", async () => {
    const { a, b, write } = await pair();
    await on(b.token, "t");
    answer = () => "later";
    await write(a);
    await wait(150);
    await settled();
    expect(sent).toHaveLength(2);
    answer = () => { throw new Error("no network"); };
    await wait(GAP);
    expect((await write(a)).statusCode).toBe(200);
    await settled();
    answer = () => "gone";
    await wait(GAP + 20);
    await write(a);
    await settled();
    expect(await db.query("SELECT 1 FROM push_devices WHERE user_id = $1", [b.id])).toEqual([]);
  });

  it("a second try and a later one don't both arrive", async () => {
    const { a, b, write } = await pair();
    await on(b.token, "v");
    answer = () => "later";
    await write(a);
    await write(a);
    await wait(80);
    answer = () => "sent";
    await wait(GAP * 2);
    await settled();
    expect(sent).toHaveLength(2);
  });

  it("refuses addresses that can't be one, and people who aren't signed in", async () => {
    const a = await person("male");
    for (const body of [
      { platform: "ios", address: "../3/device" }, { platform: "ios", address: "zz".repeat(32) }, { platform: "android", address: "a b" },
      { platform: "web", address: "a".repeat(64) }, { platform: "android", address: "a".repeat(400) }, {},
    ]) expect((await call("PUT", "/v1/me/notifications", a.token, body)).status).toBe(400);
    expect((await call("PUT", "/v1/me/notifications", undefined, { platform: "ios", address: "a".repeat(64) })).status).toBe(401);
    expect((await call("POST", "/v1/notifications/off", undefined, { platform: "android", address: "%" })).status).toBe(400);
  });
});

describe("Apple", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  let server: Http2Server;
  let seen: { headers: IncomingHttpHeaders; body: string }[] = [];
  let reply: { status: number; reason?: string } = { status: 200 };
  let sessions = 0;
  let sender: ApnsSender;
  const warnings: string[] = [];

  beforeAll(async () => {
    server = createHttp2Server();
    server.on("session", () => sessions++);
    server.on("stream", (stream, headers) => {
      let body = "";
      stream.on("data", (c) => (body += c));
      stream.on("end", () => {
        seen.push({ headers, body });
        if (reply.status === 0) return stream.session?.destroy();
        if (reply.status === 1 && String(headers[":path"]).endsWith("bad")) return stream.close(2);
        if (reply.status === 1) return void setTimeout(() => { stream.respond({ ":status": 200 }); stream.end(); }, 60);
        stream.respond({ ":status": reply.status });
        stream.end(reply.reason ? JSON.stringify({ reason: reply.reason }) : "");
      });
      stream.on("error", () => {});
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    sender = new ApnsSender({ key, keyId: "KEY1234567", teamId: "TEAM123456", topic: "org.vindhu.app", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }, (m) => warnings.push(m));
  });
  afterEach(() => { seen = []; reply = { status: 200 }; });
  afterAll(() => { sender.close(); server.close(); });

  it("gets the same words every time, signed with our key, over one connection", async () => {
    expect(await Promise.all([sender.send("ab".repeat(32)), sender.send("cd".repeat(32))])).toEqual(["sent", "sent"]);
    expect(sessions).toBe(1);
    const { headers, body } = seen[0];
    expect(headers).toMatchObject({ ":method": "POST", ":path": `/3/device/${"ab".repeat(32)}`, "apns-topic": "org.vindhu.app", "apns-push-type": "alert", "apns-collapse-id": "new" });
    expect(JSON.parse(body)).toEqual({ aps: { alert: "You have something new in Vindhu", sound: "default" } });
    expect(seen[1].body).toBe(body);
    const [head, claims, signature] = String(headers.authorization).replace("bearer ", "").split(".");
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString()).iss).toBe("TEAM123456");
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("knows a phone that's gone from a bad moment and from our own mistake", async () => {
    const result = async (status: number, reason: string) => { reply = { status, reason }; return sender.send("ab".repeat(32)); };
    expect(await result(410, "Unregistered")).toBe("gone");
    expect(await result(400, "BadDeviceToken")).toBe("gone");
    expect(await result(429, "TooManyRequests")).toBe("later");
    expect(await result(503, "ServiceUnavailable")).toBe("later");
    expect(await result(400, "DeviceTokenNotForTopic")).toBe("refused");
    expect(await result(403, "InvalidProviderToken")).toBe("refused");
    expect(warnings).toHaveLength(2);
    expect(warnings.join()).not.toContain("abab");
  });

  it("makes a new signature when Apple says it has expired, and only then", async () => {
    const auth = async (status: number, reason: string) => { reply = { status, reason }; const r = await sender.send("ab".repeat(32)); return [r, seen.at(-1)!.headers.authorization]; };
    const [, first] = await auth(200, "");
    expect(await auth(403, "BadCertificate")).toEqual(["refused", first]);
    expect(await auth(403, "ExpiredProviderToken")).toEqual(["later", first]);
    expect((await auth(200, ""))[1]).not.toBe(first);
  });

  it("one that fails doesn't take the others with it", async () => {
    reply = { status: 1 };
    const before = sessions;
    expect(await Promise.all(["ab", "bad", "cd"].map((x) => sender.send(x)))).toEqual(["sent", "later", "sent"]);
    expect(sessions).toBe(before);
  });

  it("opens a new connection after one breaks", async () => {
    reply = { status: 0 };
    expect(await sender.send("ab".repeat(32))).toBe("later");
    reply = { status: 200 };
    expect(await sender.send("ab".repeat(32))).toBe("sent");
  });
});

describe("Google", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  let server: Server;
  let url = "";
  let seen: { path: string; auth?: string; body: string }[] = [];
  let reply: { status: number; body: object } = { status: 200, body: {} };
  let sender: FcmSender;
  const warnings: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ path: req.url!, auth: req.headers.authorization, body });
        const { status, body: out } = req.url === "/token" ? { status: 200, body: { access_token: "access", expires_in: 3600 } } : reply;
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(out));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    sender = new FcmSender({ projectId: "proj", clientEmail: "push@proj.test", privateKey: pem, packageName: "org.vindhu.app", url, authUrl: url }, (m) => warnings.push(m));
  });
  afterEach(() => { seen = []; reply = { status: 200, body: {} }; });
  afterAll(() => server.close());

  it("isn't told what the notification says, and is asked for access once", async () => {
    expect(await sender.send("fid-of-a-phone-1234567")).toBe("sent");
    expect(await sender.send("fid-of-a-phone-1234567")).toBe("sent");
    expect(seen.map((s) => s.path)).toEqual(["/token", "/v1/projects/proj/messages:send", "/v1/projects/proj/messages:send"]);
    const assertion = new URLSearchParams(seen[0].body).get("assertion")!;
    const [head, claims, signature] = assertion.split(".");
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({ iss: "push@proj.test", aud: "https://oauth2.googleapis.com/token", scope: "https://www.googleapis.com/auth/firebase.messaging" });
    expect(seen[1].auth).toBe("Bearer access");
    const { message } = JSON.parse(seen[1].body);
    expect(message.fid).toBe("fid-of-a-phone-1234567");
    expect(message.android.data).toEqual({ new: "1" });
    expect(JSON.stringify(message)).not.toMatch(/notification|title|interest|match|message/i);
  });

  it("knows a phone that's gone from a bad moment and from our own mistake", async () => {
    const result = async (status: number, errorCode: string) => {
      reply = { status, body: { error: { status: "X", details: [{ errorCode }] } } };
      return sender.send("fid-of-a-phone-1234567");
    };
    expect(await result(404, "UNREGISTERED")).toBe("gone");
    expect(await result(429, "QUOTA_EXCEEDED")).toBe("later");
    expect(await result(503, "UNAVAILABLE")).toBe("later");
    expect(await result(403, "SENDER_ID_MISMATCH")).toBe("refused");
    expect(warnings).toEqual(["Google refused a notification: 403 SENDER_ID_MISMATCH"]);
  });

  it("counts an unreachable Google as a bad moment", async () => {
    const lost = new FcmSender({ projectId: "p", clientEmail: "e", privateKey: pem, packageName: "a", url: "http://127.0.0.1:9", authUrl: "http://127.0.0.1:9" }, () => {});
    expect(await lost.send("x")).toBe("later");
  });
});

describe("settings", () => {
  it("a missing or broken key turns notifications off, says so and never shows the key", () => {
    const dir = mkdtempSync(join(tmpdir(), "vindhu-push-"));
    try {
      const warnings: string[] = [];
      const bad = join(dir, "bad");
      writeFileSync(bad, "TOP-SECRET-KEY");
      const open = (env: Record<string, string>) => Object.keys(openPushSenders(parsePush({ PUSH_DIRECT: "true", ...env }), parseRelay(env), (m) => warnings.push(m)));
      expect(open({})).toEqual([]);
      expect(warnings).toEqual([]);
      expect(open({ APNS_KEY_FILE: bad, APNS_KEY_ID: "a", APNS_TEAM_ID: "b", FCM_SERVICE_ACCOUNT_FILE: bad })).toEqual([]);
      expect(open({ FCM_SERVICE_ACCOUNT_FILE: join(dir, "none") })).toEqual([]);
      expect(warnings).toHaveLength(3);
      expect(warnings.join()).not.toContain("SECRET");
      const ec = join(dir, "ec.p8");
      writeFileSync(ec, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }));
      expect(open({ APNS_KEY_FILE: ec, APNS_KEY_ID: "a", APNS_TEAM_ID: "b" })).toEqual(["ios"]);
      expect(open({ APNS_KEY_FILE: ec })).toEqual([]);
      // Never straight to Apple unless that was asked for, whatever is wrong with the relay's settings.
      const ios = { APNS_KEY_FILE: ec, APNS_KEY_ID: "a", APNS_TEAM_ID: "b", PUSH_DIRECT: "" };
      const secret = "s".repeat(40);
      expect(open(ios)).toEqual([]);
      expect(open({ ...ios, RELAY_URL: "https://relay.vindhu.test", RELAY_SECRET: secret })).toEqual(["ios"]);
      for (const wrong of [{ RELAY_URL: "https://relay.vindhu.test" }, { RELAY_SECRET: secret }, { RELAY_URL: "http://relay.vindhu.test", RELAY_SECRET: secret }, { RELAY_URL: "https://relay.vindhu.test/x", RELAY_SECRET: secret }, { RELAY_URL: "https://relay.vindhu.test", RELAY_SECRET: "short" }])
        expect(open({ ...ios, PUSH_DIRECT: "true", ...wrong })).toEqual([]);
      expect(warnings.join()).not.toContain(secret);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
