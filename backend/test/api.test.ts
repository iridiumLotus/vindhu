import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp, rateLimitKey } from "../src/app.js";
import { STAND_INS } from "../src/wordFilter.js";
import type { Config } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { matrixLocalpart, matrixUserId, roomProblem, userIdFromMxid, type MatrixAdmin, type StateEvent } from "../src/matrix.js";
import { normalizeEmail } from "../src/mail.js";

let ipCounter = 0;

const config: Config = {
  port: 0,
  databaseUrl: "",
  jwtSecret: "test-secret",
  devOtp: true,
  otpPepper: "pepper",
  matrix: {
    internalUrl: "http://synapse",
    publicUrl: "https://matrix.example",
    serverName: "vindhu.test",
    registrationSharedSecret: "s",
    passwordPepper: "p",
  },
  internalToken: "internal",
  contactEmail: "privacy@vindhu.test",
  siteUrl: "https://vindhu.test",
  smtpUrl: null,
  mailFrom: "Vindhu <privacy@vindhu.test>",
  reviewEmail: null,
  reviewCode: null,
  testEmails: [],
  adminEmails: [],
};

function pgliteDb(pg: PGlite): Db {
  return {
    async query(sql, params = []) {
      return (await pg.query(sql, params as unknown[])).rows as never;
    },
    async exec(sql) {
      await pg.exec(sql);
    },
    async close() {
      await pg.close();
    },
  };
}

const matrixAccounts = new Map<string, string>(); // localpart -> current password
const fakeMatrix: MatrixAdmin = {
  async setPassword(localpart, password) {
    const existed = matrixAccounts.has(localpart);
    matrixAccounts.set(localpart, password);
    return existed ? "reset" : "created";
  },
  async deactivateUser() {},
  async setLocked() {},
  async roomState(roomId) {
    return fakeRooms.get(roomId) ?? null;
  },
  async deleteRoom(roomId) {
    deletedRooms.push(roomId);
  },
  async joinedRooms() { return []; },
};
const fakeRooms = new Map<string, StateEvent[]>();
const deletedRooms: string[] = [];

/** State of a proper match room: created by `creator`, invite-only, encrypted, `others` invited. */
function goodRoom(creator: string, ...others: string[]): StateEvent[] {
  const ev = (type: string, content: Record<string, unknown>, state_key = "", sender = creator) => ({ type, state_key, sender, content });
  return [
    ev("m.room.create", { room_version: "11" }),
    ev("m.room.join_rules", { join_rule: "invite" }),
    ev("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" }),
    ev("m.room.history_visibility", { history_visibility: "shared" }),
    ev("m.room.power_levels", { users: Object.fromEntries([creator, ...others].map((u) => [u, 100])), events_default: 0 }),
    ev("m.room.member", { membership: "join" }, creator),
    ...others.map((o) => ev("m.room.member", { membership: "invite" }, o)),
  ];
}

let app: Awaited<ReturnType<typeof buildApp>>;
let db: Db;

async function call(method: string, url: string, token?: string, body?: unknown) {
  const res = await app.inject({
    method: method as "GET",
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    ...(body === undefined ? {} : { payload: body as object }),
  });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}

/** Signs up "<name>@test.vindhu" with the dev code the test server returns. */
async function signUp(name: string, profile: Record<string, unknown>) {
  const email = `${name}@test.vindhu`;
  const req = await call("POST", "/v1/auth/email/request", undefined, { email });
  expect(req.status).toBe(200);
  const ver = await call("POST", "/v1/auth/email/verify", undefined, { email, code: req.body.devCode });
  expect(ver.status).toBe(200);
  const token = ver.body.token as string;
  const put = await call("PUT", "/v1/me/profile", token, profile);
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  return { token, id: ver.body.userId as string };
}

const base = {
  atoll: "Kaafu",
  island: "Malé",
  job: "Civil servant",
  education: "Degree",
  heightCm: 160,
  maritalStatus: "never_married",
  about: "I value honesty.",
};

beforeAll(async () => {
  db = pgliteDb(new PGlite());
  await migrate(db);
  app = await buildApp({ db, config, matrix: fakeMatrix, });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe("rate limit keys", () => {
  it("groups IPv6 addresses by /64 and keeps IPv4 as is", () => {
    expect(rateLimitKey("203.0.113.9")).toBe("203.0.113.9");
    expect(rateLimitKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(rateLimitKey("2404:ab80:2:cfe5:7156:7a04:73c9:4dd")).toBe("2404:ab80:2:cfe5::/64");
    expect(rateLimitKey("2404:ab80:2:cfe5::1")).toBe("2404:ab80:2:cfe5::/64");
    expect(rateLimitKey("2404:ab80::1")).toBe("2404:ab80:0:0::/64");
  });
});

describe("match rooms", () => {
  it("accepts only a private encrypted room of the two people, created by the caller", () => {
    expect(roomProblem(goodRoom("@a:x", "@b:x"), "@a:x", "@b:x")).toBeNull();
    // The match must be invited (or already in): an empty room can't take the match's one chat.
    expect(roomProblem(goodRoom("@a:x"), "@a:x", "@b:x")).toBe("other_not_invited");
    const rejected = goodRoom("@a:x", "@b:x").map((e) => (e.state_key === "@b:x" ? { ...e, content: { membership: "leave" } } : e));
    expect(roomProblem(rejected, "@a:x", "@b:x")).toBe("other_not_invited");
    const joined = goodRoom("@a:x", "@b:x").map((e) => (e.state_key === "@b:x" ? { ...e, content: { membership: "join" } } : e));
    expect(roomProblem(joined, "@a:x", "@b:x")).toBeNull();
    expect(roomProblem(goodRoom("@b:x", "@a:x"), "@a:x", "@b:x")).toBe("not_creator");
    expect(roomProblem(goodRoom("@a:x", "@b:x", "@c:x"), "@a:x", "@b:x")).toBe("other_members");
    expect(roomProblem(goodRoom("@a:x", "@b:x").filter((e) => e.type !== "m.room.encryption"), "@a:x", "@b:x")).toBe("not_encrypted");
  });
});

describe("matrix ids", () => {
  it("round-trips our user ids", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(userIdFromMxid(matrixUserId(id, "vindhu.test"), "vindhu.test")).toBe(id);
    expect(userIdFromMxid(matrixUserId(id, "vindhu.test"), "evil.test")).toBeNull();
  });
});

describe("api flow", () => {
  let aisha: { token: string; id: string };
  let ahmed: { token: string; id: string };
  let hassan: { token: string; id: string };
  let matchId: string;

  it("rejects a wrong code and locks after repeated failures", async () => {
    const email = "locked@test.vindhu";
    const req = await call("POST", "/v1/auth/email/request", undefined, { email });
    const wrong = req.body.devCode === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect((await call("POST", "/v1/auth/email/verify", undefined, { email, code: wrong })).status).toBe(401);
    }
    // Even the right code is refused once the attempts are used up.
    expect((await call("POST", "/v1/auth/email/verify", undefined, { email, code: req.body.devCode })).status).toBe(401);
  });

  it("refuses under-18 profiles", async () => {
    const req = await call("POST", "/v1/auth/email/request", undefined, { email: "young@test.vindhu" });
    const ver = await call("POST", "/v1/auth/email/verify", undefined, { email: "young@test.vindhu", code: req.body.devCode });
    const young = new Date();
    young.setUTCFullYear(young.getUTCFullYear() - 17);
    const put = await call("PUT", "/v1/me/profile", ver.body.token, {
      ...base,
      displayName: "Too young",
      gender: "female",
      birthDate: young.toISOString().slice(0, 10),
    });
    expect(put.status).toBe(400);
  });

  it("signs people up", async () => {
    aisha = await signUp("7771111", { ...base, displayName: "Aisha", gender: "female", birthDate: "1998-03-10" });
    ahmed = await signUp("7772222", { ...base, displayName: "Ahmed", gender: "male", birthDate: "1995-07-01", heightCm: 175 });
    hassan = await signUp("9773333", { ...base, displayName: "Hassan", gender: "male", birthDate: "1993-01-20" });
    const me = await call("GET", "/v1/me", aisha.token);
    expect(me.body.profile.displayName).toBe("Aisha");
    expect(me.body.profile.age).toBeGreaterThanOrEqual(27);
  });

  it("shows only the opposite gender in discover", async () => {
    const d = await call("GET", "/v1/discover", aisha.token);
    expect(d.body.profiles.map((p: { displayName: string }) => p.displayName).sort()).toEqual(["Ahmed", "Hassan"]);
    const d2 = await call("GET", "/v1/discover", ahmed.token);
    expect(d2.body.profiles.map((p: { displayName: string }) => p.displayName)).toEqual(["Aisha"]);
  });

  it("filters discover by age", async () => {
    const d = await call("GET", "/v1/discover?minAge=18&maxAge=31", aisha.token);
    expect(d.body.profiles.map((p: { displayName: string }) => p.displayName)).toEqual(["Ahmed"]);
  });

  it("favorites", async () => {
    expect((await call("PUT", `/v1/favorites/${ahmed.id}`, aisha.token)).status).toBe(200);
    const f = await call("GET", "/v1/favorites", aisha.token);
    expect(f.body.profiles[0].displayName).toBe("Ahmed");
    const d = await call("GET", "/v1/discover", aisha.token);
    expect(d.body.profiles.find((p: { id: string }) => p.id === ahmed.id).favorite).toBe(true);
  });

  it("sends an interest, then matches on accept", async () => {
    const s = await call("POST", `/v1/interests/${aisha.id}`, ahmed.token);
    expect(s.body.status).toBe("sent");
    const received = await call("GET", "/v1/interests?box=received", aisha.token);
    expect(received.body.interests[0].profile.displayName).toBe("Ahmed");
    const sent = await call("GET", "/v1/interests?box=sent", ahmed.token);
    expect(sent.body.interests).toHaveLength(1);
    // Aisha no longer sees Ahmed in discover while his interest is pending.
    const d = await call("GET", "/v1/discover", aisha.token);
    expect(d.body.profiles.map((p: { id: string }) => p.id)).not.toContain(ahmed.id);

    const acc = await call("POST", `/v1/interests/${ahmed.id}/accept`, aisha.token);
    expect(acc.body.status).toBe("matched");
    matchId = acc.body.matchId;
    const m = await call("GET", "/v1/matches", ahmed.token);
    expect(m.body.matches[0]).toMatchObject({ id: matchId, roomId: null, matrixUserId: matrixUserId(aisha.id, "vindhu.test") });
  });

  it("matches straight away when interest is mutual", async () => {
    const h1 = await call("POST", `/v1/interests/${aisha.id}`, hassan.token);
    expect(h1.body.status).toBe("sent");
    const h2 = await call("POST", `/v1/interests/${hassan.id}`, aisha.token);
    expect(h2.body.status).toBe("matched");
  });

  it("records the first room and keeps it", async () => {
    const mx = (id: string) => matrixUserId(id, "vindhu.test");
    fakeRooms.set("!first:vindhu.test", goodRoom(mx(ahmed.id), mx(aisha.id)));
    // Rooms that aren't a private, encrypted room of the two of them are refused.
    fakeRooms.set("!theirs:vindhu.test", goodRoom(mx(hassan.id), mx(aisha.id)));
    fakeRooms.set("!crowded:vindhu.test", goodRoom(mx(ahmed.id), mx(aisha.id), mx(hassan.id)));
    const open = goodRoom(mx(ahmed.id), mx(aisha.id));
    open[1] = { ...open[1], content: { join_rule: "public" } };
    fakeRooms.set("!open:vindhu.test", open);
    for (const bad of ["!theirs:vindhu.test", "!crowded:vindhu.test", "!open:vindhu.test", "!missing:vindhu.test"]) {
      const r = await call("PUT", `/v1/matches/${matchId}/room`, ahmed.token, { roomId: bad });
      expect(r.status, bad).toBe(409);
      expect(r.body.error).toBe("bad_room");
    }
    const r1 = await call("PUT", `/v1/matches/${matchId}/room`, ahmed.token, { roomId: "!first:vindhu.test" });
    expect(r1.body.roomId).toBe("!first:vindhu.test");
    const r2 = await call("PUT", `/v1/matches/${matchId}/room`, aisha.token, { roomId: "!second:vindhu.test" });
    expect(r2.body.roomId).toBe("!first:vindhu.test");
    expect((await call("PUT", `/v1/matches/${matchId}/room`, hassan.token, { roomId: "!x:vindhu.test" })).status).toBe(404);
  });

  it("issues random one-time matrix credentials until the app claims the account", async () => {
    const c1 = await call("POST", "/v1/me/matrix-credentials", aisha.token);
    expect(c1.body.userId).toBe(matrixUserId(aisha.id, "vindhu.test"));
    expect(c1.body.password).toHaveLength(43);
    expect(matrixAccounts.get(c1.body.username)).toBe(c1.body.password);
    // Before claiming (e.g. the app crashed mid-setup) it can ask again and gets a different password.
    const c2 = await call("POST", "/v1/me/matrix-credentials", aisha.token);
    expect(c2.body.password).not.toBe(c1.body.password);

    expect((await call("POST", "/v1/me/matrix-claimed", aisha.token)).body.claimed).toBe(true);
    const again = await call("POST", "/v1/me/matrix-credentials", aisha.token);
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("chat_already_set_up");
  });

  it("only resets a claimed chat account right after a fresh sign-in", async () => {
    const stale = app.jwt.sign({ sub: aisha.id, iat: Math.floor(Date.now() / 1000) - 3600 } as { sub: string });
    // As if chat was set up by this sign-in, an hour ago.
    await db.query("UPDATE users SET tokens_valid_after = now() - interval '2 hours' WHERE id = $1", [aisha.id]);
    const refused = await call("POST", "/v1/me/matrix-credentials", stale, { reset: true });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe("fresh_sign_in_required");

    const before = matrixAccounts.get(matrixLocalpart(aisha.id));
    const reset = await call("POST", "/v1/me/matrix-credentials", aisha.token, { reset: true });
    expect(reset.status).toBe(200);
    expect(reset.body.password).not.toBe(before);
    // Reset puts the account back to unclaimed until the new phone takes it over.
    const [row] = await db.query<{ matrix_claimed: boolean; matrix_reset_at: Date | null }>(
      "SELECT matrix_claimed, matrix_reset_at FROM users WHERE id = $1",
      [aisha.id],
    );
    expect(row.matrix_claimed).toBe(false);
    expect(row.matrix_reset_at).not.toBeNull();
  });

  it("lets Synapse invite only matched pairs", async () => {
    // Asked about the match's own room (recorded above).
    const may = (inviter: string, invitee: string, token = "internal") =>
      app.inject({
        method: "GET",
        url: `/internal/may-invite?inviter=${encodeURIComponent(matrixUserId(inviter, "vindhu.test"))}&invitee=${encodeURIComponent(matrixUserId(invitee, "vindhu.test"))}&room=${encodeURIComponent("!first:vindhu.test")}`,
        headers: { authorization: `Bearer ${token}` },
      });
    expect((await may(ahmed.id, aisha.id)).json().allowed).toBe(true);
    expect((await may(ahmed.id, hassan.id)).json().allowed).toBe(false);
    expect((await may(ahmed.id, aisha.id, "wrong")).statusCode).toBe(401);
  });

  it("blocking removes the match, ends its chat room and hides the profile", async () => {
    await db.query(
      "UPDATE matches SET room_id = '!hassan-aisha:vindhu.test' WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)",
      [hassan.id, aisha.id],
    );
    await call("POST", `/v1/blocks/${hassan.id}`, aisha.token);
    expect(deletedRooms).toContain("!hassan-aisha:vindhu.test");
    const m = await call("GET", "/v1/matches", aisha.token);
    expect(m.body.matches.map((x: { profile: { id: string } }) => x.profile.id)).toEqual([ahmed.id]);
    expect((await call("GET", `/v1/profiles/${aisha.id}`, hassan.token)).status).toBe(404);
    expect((await call("POST", `/v1/interests/${aisha.id}`, hassan.token)).status).toBe(404);
  });

  it("accepts reports with evidence the reporter decrypted", async () => {
    const r = await call("POST", "/v1/reports", aisha.token, {
      userId: hassan.id,
      reason: "harassment",
      evidence: [{ sender: "@u_x:vindhu.test", body: "rude message", timestamp: 1 }],
    });
    expect(r.body.reported).toBe(true);
  });

  it("deletes the account", async () => {
    expect((await call("DELETE", "/v1/me", hassan.token)).status).toBe(200);
    expect((await call("GET", "/v1/me", hassan.token)).status).toBe(401);
  });

  it("treats an empty JSON body as {}", async () => {
    const headers = { "content-type": "application/json", authorization: `Bearer ${aisha.token}` };
    const url = `/v1/interests/${ahmed.id}/decline`;
    // Reaches the handler (no pending interest -> 404) instead of failing in the JSON parser.
    const res = await app.inject({ method: "POST", url, headers, payload: "" });
    expect(res.statusCode).toBe(404);
    const bad = await app.inject({ method: "POST", url, headers, payload: "{not json" });
    expect(bad.statusCode).toBe(400);
  });

  it("requires auth", async () => {
    expect((await call("GET", "/v1/discover")).status).toBe(401);
  });
});

describe("public pages", () => {
  it("serves the terms of use, with the rules the app stores require", async () => {
    const terms = await app.inject({ method: "GET", url: "/terms" });
    expect(terms.statusCode).toBe(200);
    expect(terms.headers["content-type"]).toContain("text/html");
    for (const text of ["Terms of use", "What isn't allowed", "Reporting and blocking", "privacy@vindhu.test", 'href="/privacy"', "https://vindhu.test/child-safety/"]) {
      expect(terms.body).toContain(text);
    }
  });

  it("serves the privacy policy and account deletion pages", async () => {
    const privacy = await app.inject({ method: "GET", url: "/privacy" });
    expect(privacy.statusCode).toBe(200);
    expect(privacy.headers["content-type"]).toContain("text/html");
    expect(privacy.body).toContain("cannot read your messages");
    expect(privacy.body).toContain("privacy@vindhu.test");
    const del = await app.inject({ method: "GET", url: "/delete-account" });
    expect(del.statusCode).toBe(200);
    expect(del.body).toContain("Delete account");
  });
});

describe("email addresses", () => {
  it("accepts plain addresses and lowercases them", () => {
    expect(normalizeEmail("  Aisha.M+vindhu@Gmail.com ")).toBe("aisha.m+vindhu@gmail.com");
    expect(normalizeEmail("someone@mail.example.com")).toBe("someone@mail.example.com");
  });
  it("rejects anything unusual", () => {
    for (const bad of ["", "no-at-sign", "a@b", "a@b.c", '"quoted"@x.com', "a b@x.com", "a@x.com, b@y.com", "Name <a@x.com>", "a@x.com\r\nBcc: b@y.com", "a(comment)@x.com"]) {
      expect(normalizeEmail(bad), bad).toBeNull();
    }
  });
});

describe("email sign-in", () => {
  it("emails a code, signs in with it, and keeps the same account next time", async () => {
    const sent: { to: string; subject: string; text: string; html?: string }[] = [];
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const mailApp = await buildApp({
      db: mailDb,
      config: { ...config, devOtp: false },
      matrix: fakeMatrix,
      mailer: { async send(to, subject, text, html) { sent.push({ to, subject, text, html }); } },
    });
    const post = async (url: string, payload: object) => {
      const r = await mailApp.inject({ method: "POST", url, payload });
      return { status: r.statusCode, body: r.json() };
    };

    const bad = await post("/v1/auth/email/request", { email: "not an email" });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("invalid_email");

    const req = await post("/v1/auth/email/request", { email: "Mariyam@Example.com" });
    expect(req.status).toBe(200);
    expect(req.body.devCode).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mariyam@example.com");
    const code = sent[0].subject.match(/\d{6}/)![0];
    expect(sent[0].text).toContain(code);
    expect(sent[0].html).toContain(code);
    expect(sent[0].html).toContain("cid:logo@vindhu.date");
    // The code is text that can be copied, and the logo is the only picture, so the email stays small.
    expect(sent[0].html).toContain(`>${code}</td>`);
    expect(sent[0].html!.match(/<img /g)).toHaveLength(1);
    expect(sent[0].html!.length).toBeLessThan(5000);

    const wrong = await post("/v1/auth/email/verify", { email: "mariyam@example.com", code: code === "000000" ? "111111" : "000000" });
    expect(wrong.status).toBe(401);

    const ok = await post("/v1/auth/email/verify", { email: "MARIYAM@example.com", code });
    expect(ok.status).toBe(200);
    expect(ok.body.hasProfile).toBe(false);

    const reused = await post("/v1/auth/email/verify", { email: "mariyam@example.com", code });
    expect(reused.status).toBe(401);

    // A new code at most every 30 seconds per address.
    expect((await post("/v1/auth/email/request", { email: "mariyam@example.com" })).status).toBe(429);
    await mailDb.query("UPDATE email_code_events SET at = at - interval '1 minute'");
    await mailDb.query("UPDATE email_codes SET expires_at = expires_at - interval '1 minute'");
    expect((await post("/v1/auth/email/request", { email: "mariyam@example.com" })).status).toBe(200);
    const again = await post("/v1/auth/email/verify", { email: "mariyam@example.com", code: sent[1].subject.match(/\d{6}/)![0] });
    expect(again.body.userId).toBe(ok.body.userId);

    await mailApp.close();
    await mailDb.close();
  });

  it("returns the code to listed test emails instead of emailing it, and only to them", async () => {
    const sent: string[] = [];
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const mailApp = await buildApp({
      db: mailDb,
      config: { ...config, devOtp: false, testEmails: ["tester-a@vindhu.test"] },
      matrix: fakeMatrix,
      mailer: { async send(to) { sent.push(to); } },
    });
    const post = async (url: string, payload: object) => {
      const r = await mailApp.inject({ method: "POST", url, payload });
      return { status: r.statusCode, body: r.json() };
    };
    const t = await post("/v1/auth/email/request", { email: "Tester-A@vindhu.test" });
    expect(t.body.devCode).toMatch(/^\d{6}$/);
    expect(sent).toHaveLength(0);
    expect((await post("/v1/auth/email/verify", { email: "tester-a@vindhu.test", code: t.body.devCode })).status).toBe(200);

    const other = await post("/v1/auth/email/request", { email: "someone@vindhu.test" });
    expect(other.body.devCode).toBeUndefined();
    expect(sent).toEqual(["someone@vindhu.test"]);
    await mailApp.close();
    await mailDb.close();
  });

  it("limits wrong guesses per code and per hour, even with parallel requests or new codes", async () => {
    const codes: string[] = [];
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const mailApp = await buildApp({
      db: mailDb,
      config: { ...config, devOtp: false },
      matrix: fakeMatrix,
      mailer: { async send(_to, subject) { codes.push(subject.match(/\d{6}/)![0]); } },
    });
    const post = async (url: string, payload: object) => {
      const r = await mailApp.inject({ method: "POST", url, payload, remoteAddress: `10.0.0.${Math.floor(Math.random() * 250)}` });
      return { status: r.statusCode, body: r.json() };
    };
    const email = "zahir@example.com";
    const wrong = (code: string) => (code === "000000" ? "111111" : "000000");
    expect((await post("/v1/auth/email/request", { email })).status).toBe(200);
    // Ten guesses at once: only five are counted against the code, the rest fail without checking.
    const burst = await Promise.all(Array.from({ length: 10 }, () => post("/v1/auth/email/verify", { email, code: wrong(codes[0]) })));
    expect(burst.every((r) => r.status === 401)).toBe(true);
    const [row] = await mailDb.query<{ attempts: number }>("SELECT attempts FROM email_codes WHERE email = $1", [email]);
    expect(row.attempts).toBe(5);
    // The right code no longer works once the attempts are used up.
    expect((await post("/v1/auth/email/verify", { email, code: codes[0] })).status).toBe(401);
    // A new code doesn't reset the hourly count of wrong guesses.
    await mailDb.query("UPDATE email_code_events SET at = at - interval '1 minute'");
    await mailDb.query("UPDATE email_codes SET expires_at = expires_at - interval '1 minute'");
    expect((await post("/v1/auth/email/request", { email })).status).toBe(200);
    for (let i = 0; i < 5; i++) await post("/v1/auth/email/verify", { email, code: wrong(codes[1]) });
    const locked = await post("/v1/auth/email/verify", { email, code: codes[1] });
    expect(locked.status).toBe(429);
    await mailApp.close();
    await mailDb.close();
  });

  it("tells people how long to wait, but stops telling someone who keeps retrying", async () => {
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const mailApp = await buildApp({ db: mailDb, config: { ...config, devOtp: false }, matrix: fakeMatrix, mailer: { async send() {} } });
    const request = async () => {
      const r = await mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email: "hasty@example.com" }, remoteAddress: `10.2.0.${Math.floor(Math.random() * 250)}` });
      return { status: r.statusCode, body: r.json() };
    };
    expect((await request()).status).toBe(200);
    const early = await request();
    expect(early.status).toBe(429);
    expect(early.body.error).toBe("too_many_requests");
    expect(early.body.retryAfter).toBeGreaterThan(0);
    expect(early.body.retryAfter).toBeLessThanOrEqual(30);
    // Three refusals with a time, then only "try later".
    await request();
    await request();
    const silent = await request();
    expect(silent.status).toBe(429);
    expect(silent.body).toEqual({ error: "try_later" });
    await mailApp.close();
    await mailDb.close();
  });

  it("counts a sign-in email once when two requests for it arrive at the same time", async () => {
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    // A double-tap: both requests read the limits before either one writes anything. Each holds at
    // the limit check until the other has reached it too.
    let waiting = 0;
    let release!: () => void;
    const bothArrived = new Promise<void>((resolve) => (release = resolve));
    const racingDb: Db = {
      ...mailDb,
      async query(sql, params) {
        if (sql.includes("AS last_sent_age")) {
          if (++waiting === 2) release();
          await bothArrived;
        }
        return mailDb.query(sql, params);
      },
    };
    const sent: string[] = [];
    const mailApp = await buildApp({ db: racingDb, config: { ...config, devOtp: false }, matrix: fakeMatrix, mailer: { async send(to) { sent.push(to); } } });
    const request = (n: number) =>
      mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email: "double-tap@example.com" }, remoteAddress: `10.3.0.${n}` });
    const statuses = (await Promise.all([request(1), request(2)])).map((r) => r.statusCode).sort();
    expect(statuses).toEqual([200, 429]);
    expect(sent).toEqual(["double-tap@example.com"]);
    // Only the request that sent a code counts against the hourly and global mail limits.
    const rows = await mailDb.query<{ kind: string }>("SELECT kind FROM email_code_events WHERE email = $1 ORDER BY kind", ["double-tap@example.com"]);
    expect(rows.map((r) => r.kind)).toEqual(["refused", "sent"]);
    await mailApp.close();
    await mailDb.close();
  });

  it("says when a code is used up or expired", async () => {
    const codes: string[] = [];
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const mailApp = await buildApp({
      db: mailDb,
      config: { ...config, devOtp: false },
      matrix: fakeMatrix,
      mailer: { async send(_to, subject) { codes.push(subject.match(/\d{6}/)![0]); } },
    });
    const post = async (url: string, payload: object) => {
      const r = await mailApp.inject({ method: "POST", url, payload, remoteAddress: `10.3.0.${Math.floor(Math.random() * 250)}` });
      return { status: r.statusCode, body: r.json() };
    };
    const email = "typo@example.com";
    await post("/v1/auth/email/request", { email });
    const wrong = codes[0] === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await post("/v1/auth/email/verify", { email, code: wrong })).body.error).toBe("invalid_code");
    expect((await post("/v1/auth/email/verify", { email, code: codes[0] })).body.error).toBe("code_used_up");
    await mailDb.query("UPDATE email_codes SET expires_at = now() - interval '1 minute', attempts = 0");
    expect((await post("/v1/auth/email/verify", { email, code: codes[0] })).body.error).toBe("code_expired");
    await mailApp.close();
    await mailDb.close();
  });

  it("caps codes per address per hour", async () => {
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const mailApp = await buildApp({ db: mailDb, config: { ...config, devOtp: false }, matrix: fakeMatrix, mailer: { async send() {} } });
    const request = () =>
      mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email: "busy@example.com" }, remoteAddress: `10.1.0.${Math.floor(Math.random() * 250)}` });
    for (let i = 0; i < 5; i++) {
      expect((await request()).statusCode).toBe(200);
      await mailDb.query("UPDATE email_code_events SET at = at - interval '1 minute'");
    await mailDb.query("UPDATE email_codes SET expires_at = expires_at - interval '1 minute'");
    }
    expect((await request()).statusCode).toBe(429);
    await mailApp.close();
    await mailDb.close();
  });

  it("reports a mail failure instead of pretending the code was sent", async () => {
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const mailApp = await buildApp({
      db: mailDb,
      config: { ...config, devOtp: false },
      matrix: fakeMatrix,
      mailer: { async send() { throw new Error("smtp down"); } },
    });
    const r = await mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email: "a@example.com" } });
    expect(r.statusCode).toBe(502);
    expect(r.json().error).toBe("email_failed");
    // Nothing went out, so nothing counts and there's no 30-second wait: the next try is sent.
    expect(await mailDb.query("SELECT kind FROM email_code_events")).toEqual([]);
    const again = await mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email: "a@example.com" } });
    expect(again.statusCode).toBe(502);
    await mailApp.close();
    await mailDb.close();
  });

  it("a send that fails late doesn't expire the code a retry sent meanwhile", async () => {
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const codes: string[] = [];
    let failFirst!: (e: Error) => void;
    let calls = 0;
    const mailApp = await buildApp({
      db: mailDb,
      config: { ...config, devOtp: false },
      matrix: fakeMatrix,
      mailer: {
        send(_to, subject) {
          codes.push(subject.match(/\d{6}/)![0]);
          // The first send hangs until the retry has gone out, then fails.
          if (++calls === 1) return new Promise<void>((_resolve, reject) => (failFirst = reject));
          return Promise.resolve();
        },
      },
    });
    const request = (n: number) =>
      mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email: "slow@example.com" }, remoteAddress: `10.4.0.${n}` });
    const first = request(1);
    while (calls < 1) await new Promise((r) => setTimeout(r, 5));
    // Over 30 seconds later, the person asks again and that email goes out.
    await mailDb.query("UPDATE email_code_events SET at = at - interval '31 seconds'");
    await mailDb.query("UPDATE email_codes SET expires_at = expires_at - interval '31 seconds'");
    expect((await request(2)).statusCode).toBe(200);
    failFirst(new Error("smtp timed out"));
    expect((await first).statusCode).toBe(502);
    const verify = await mailApp.inject({ method: "POST", url: "/v1/auth/email/verify", payload: { email: "slow@example.com", code: codes[1] }, remoteAddress: "10.4.0.3" });
    expect(verify.statusCode).toBe(200);
    await mailApp.close();
    await mailDb.close();
  });

  it("past the global mail limit, counts no request against it, so probing an address can't show it has an account", async () => {
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const sentTo: string[] = [];
    const mailApp = await buildApp({ db: mailDb, config: { ...config, devOtp: false }, matrix: fakeMatrix, mailer: { async send(to) { sentTo.push(to); } } });
    await mailDb.query("INSERT INTO email_code_events (email, kind) SELECT 'filler' || g || '@example.com', 'sent' FROM generate_series(1, 300) g");
    await mailDb.query("INSERT INTO users (email) VALUES ('member@example.com')");
    const global = async () =>
      (await mailDb.query<{ n: number }>("SELECT count(*)::int AS n FROM email_code_events WHERE kind = 'sent'"))[0].n;
    for (const email of ["member@example.com", "stranger@example.com"]) {
      const r = await mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email }, remoteAddress: `10.3.0.${++ipCounter % 250}` });
      expect(r.json()).toEqual({ sent: true });
      expect(await global()).toBe(300);
    }
    await new Promise((r) => setTimeout(r, 20));
    // The member still gets the code; the made-up address doesn't.
    expect(sentTo).toEqual(["member@example.com"]);
    const kinds = await mailDb.query<{ email: string; kind: string }>("SELECT email, kind FROM email_code_events WHERE email NOT LIKE 'filler%' ORDER BY email");
    expect(kinds).toEqual([
      { email: "member@example.com", kind: "sent_over_cap" },
      { email: "stranger@example.com", kind: "suppressed" },
    ]);
    await mailApp.close();
    await mailDb.close();
  });

  it("past the global mail limit, emails to existing accounts have a ceiling of their own", async () => {
    const mailDb = pgliteDb(new PGlite());
    await migrate(mailDb);
    const sentTo: string[] = [];
    const mailApp = await buildApp({ db: mailDb, config: { ...config, devOtp: false }, matrix: fakeMatrix, mailer: { async send(to) { sentTo.push(to); } } });
    await mailDb.query("INSERT INTO email_code_events (email, kind) SELECT 'filler' || g || '@example.com', 'sent' FROM generate_series(1, 300) g");
    await mailDb.query("INSERT INTO email_code_events (email, kind) SELECT 'member' || g || '@example.com', 'sent_over_cap' FROM generate_series(1, 300) g");
    await mailDb.query("INSERT INTO users (email) VALUES ('late@example.com')");
    const r = await mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email: "late@example.com" }, remoteAddress: `10.3.0.${++ipCounter % 250}` });
    expect(r.json()).toEqual({ sent: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(sentTo).toEqual([]);
    const [k] = await mailDb.query<{ kind: string }>("SELECT kind FROM email_code_events WHERE email = 'late@example.com'");
    expect(k.kind).toBe("suppressed");
    await mailApp.close();
    await mailDb.close();
  });
});

describe("optional profile fields, statuses and hidden names", () => {
  // A fresh server per test: sign-ups are rate limited to 5 per 10 minutes per address.
  let sharedApp: typeof app;
  let ownDb: Db;
  beforeEach(async () => {
    sharedApp = app;
    ownDb = pgliteDb(new PGlite());
    await migrate(ownDb);
    app = await buildApp({ db: ownDb, config, matrix: fakeMatrix, });
  });
  afterEach(async () => {
    await app.close();
    await ownDb.close();
    app = sharedApp;
  });
  // Separate numbers from the "api flow" block so these tests don't change its discover counts.
  const minimal = { displayName: "Zara", gender: "female", birthDate: "1999-05-05", maritalStatus: "never_married" };

  it("accepts a profile with only name, gender, birth date and status", async () => {
    const z = await signUp("7790001", minimal);
    const me = await call("GET", "/v1/me", z.token);
    expect(me.body.profile).toMatchObject({ atoll: "", island: "", job: "", education: "", heightCm: null, about: "", lookingFor: "marriage", nameHidden: false, art: null, artHue: null });
  });

  it("keeps the flower art someone picks, and rejects art that doesn't exist", async () => {
    const z = await signUp("7790009", { ...minimal, art: 7 });
    const viewer = await signUp("7790010", { ...minimal, displayName: "Ibrahim", gender: "male" });
    expect((await call("GET", `/v1/profiles/${z.id}`, viewer.token)).body.art).toBe(7);
    expect((await call("PUT", "/v1/me/profile", z.token, { ...minimal, art: 25 })).status).toBe(400);
    await call("PUT", "/v1/me/profile", z.token, { ...minimal, art: 24 });
    expect((await call("GET", `/v1/profiles/${z.id}`, viewer.token)).body.art).toBe(24);
    await call("PUT", "/v1/me/profile", z.token, { ...minimal, art: 7, artHue: 135 });
    expect((await call("GET", `/v1/profiles/${z.id}`, viewer.token)).body).toMatchObject({ art: 7, artHue: 135 });
    expect((await call("PUT", "/v1/me/profile", z.token, { ...minimal, artHue: 360 })).status).toBe(400);
    await call("PUT", "/v1/me/profile", z.token, { ...minimal, art: null });
    expect((await call("GET", "/v1/me", z.token)).body.profile.art).toBeNull();
  });

  it("keeps optional details and interests, and only known answers", async () => {
    const z = await signUp("7790030", minimal);
    const viewer = await signUp("7790031", { ...minimal, displayName: "Ibrahim", gender: "male" });
    expect((await call("GET", "/v1/me", z.token)).body.profile).toMatchObject({ details: {}, interests: [] });
    const details = { smoking: "no", wantsChildren: "yes", moveIsland: "maybe" };
    await call("PUT", "/v1/me/profile", z.token, { ...minimal, details, interests: ["diving", "reading", "diving"] });
    expect((await call("GET", `/v1/profiles/${z.id}`, viewer.token)).body).toMatchObject({ details, interests: ["diving", "reading"] });
    // Saving without them (the sign-up form, an older app) keeps them.
    await call("PUT", "/v1/me/profile", z.token, { ...minimal, about: "Hi" });
    expect((await call("GET", "/v1/me", z.token)).body.profile).toMatchObject({ details, interests: ["diving", "reading"] });
    for (const bad of [
      { details: { alcohol: "no" } },
      { details: { smoking: "often" } },
      { interests: ["astrology"] },
      { interests: ["fishing", "diving", "reading", "cooking", "travel", "music"] },
    ]) expect((await call("PUT", "/v1/me/profile", z.token, { ...minimal, ...bad })).status).toBe(400);
    await call("PUT", "/v1/me/profile", z.token, { ...minimal, details: {}, interests: [] });
    expect((await call("GET", "/v1/me", z.token)).body.profile).toMatchObject({ details: {}, interests: [] });
  });

  it("saves something silly in place of offensive text, and others see only that", async () => {
    const z = await signUp("7790040", minimal);
    const viewer = await signUp("7790042", { ...minimal, displayName: "fuck you", gender: "male" });
    const rude = { displayName: "Bitch", about: "I like tea. Fuck you! I like cats.", job: "whore", education: "shit", atoll: "cunt", island: "slut" };
    const silly = {
      displayName: expect.toBeOneOf(STAND_INS.name), about: "I like tea. I really love kittens. I like cats.", job: "Professional kitten cuddler",
      education: "School of Good Manners", atoll: "", island: "",
    };
    expect(await call("PUT", "/v1/me/profile", z.token, { ...minimal, ...rude })).toMatchObject({ status: 200, body: silly });
    expect((await call("GET", `/v1/profiles/${z.id}`, viewer.token)).body).toMatchObject(silly);
    expect((await call("GET", "/v1/me", viewer.token)).body.profile.displayName).toBeOneOf(STAND_INS.name);
    // The app sends the silly text back with the next save: it stays, and can be changed.
    const before = (await call("GET", "/v1/me", z.token)).body.profile;
    const again = { ...silly, displayName: before.displayName };
    expect((await call("PUT", "/v1/me/profile", z.token, { ...minimal, ...again })).body).toMatchObject(again);
    expect((await call("PUT", "/v1/me/profile", z.token, { ...minimal, about: "Class teacher from Essex" })).body).toMatchObject({ displayName: "Zara", about: "Class teacher from Essex", job: "" });
  });

  it("records who agreed to the terms, and asks again when they change", async () => {
    const z = await signUp("7790050", minimal);
    const other = await signUp("7790051", minimal);
    const accepted = async (token: string) => (await call("GET", "/v1/me", token)).body.termsAccepted;
    // An app from before the terms screen: saved a profile, never agreed, still works.
    expect(await accepted(z.token)).toBe(false);
    expect((await call("PUT", "/v1/me/profile", z.token, minimal)).status).toBe(200);
    expect(await call("POST", "/v1/me/terms", z.token)).toMatchObject({ status: 200, body: { termsAccepted: true } });
    expect(await accepted(z.token)).toBe(true);
    expect(await accepted(other.token)).toBe(false);
    const when = async () => (await ownDb.query<{ at: Date }>("SELECT terms_accepted_at AS at FROM users WHERE id = $1", [z.id]))[0]!.at;
    const first = await when();
    expect(first).toBeTruthy();
    // Agreeing twice keeps the first time.
    await call("POST", "/v1/me/terms", z.token);
    expect(await when()).toEqual(first);
    await ownDb.query("UPDATE users SET terms_version = '2020-01-01' WHERE id = $1", [z.id]);
    expect(await accepted(z.token)).toBe(false);
    expect((await app.inject({ method: "POST", url: "/v1/me/terms" })).statusCode).toBe(401);
  });

  it("keeps profiles in English letters", async () => {
    const z = await signUp("7790043", minimal);
    const save = (more: object) => call("PUT", "/v1/me/profile", z.token, { ...minimal, ...more });
    expect((await save({ about: "ވިންދު I like tea 😀", job: "މުދައްރިސް", island: "Malé" })).body).toMatchObject({ about: "I like tea 😀", job: "", island: "Malé" });
    expect(await save({ displayName: "ޒާރާ" })).toMatchObject({ status: 400, body: { error: "english_letters_only" } });
    expect((await call("GET", "/v1/me", z.token)).body.profile.displayName).toBe("Zara");
    // Text saved before this rule stays until it's changed.
    await ownDb.query("UPDATE profiles SET display_name = 'ޒާރާ', about = 'ވިންދު' WHERE user_id = $1", [z.id]);
    expect((await save({ displayName: "ޒާރާ", about: "ވިންދު", job: "Teacher" })).body).toMatchObject({ displayName: "ޒާރާ", about: "ވިންދު", job: "Teacher" });
  });

  it("leaves saved text alone when a word is blocked later, until it's changed", async () => {
    const z = await signUp("7790041", { ...minimal, about: "I like zorble" });
    await app.close();
    app = await buildApp({ db: ownDb, config: { ...config, blockedWords: ["zorble"] }, matrix: fakeMatrix });
    const save = async (more: object) => (await call("PUT", "/v1/me/profile", z.token, { ...minimal, about: "I like zorble", ...more })).body;
    expect(await save({ job: "Teacher" })).toMatchObject({ about: "I like zorble", job: "Teacher" });
    expect(await save({ about: "I love zorble" })).toMatchObject({ about: "I really love kittens." });
  });

  it("lets someone withdraw an unanswered interest", async () => {
    const her = await signUp("7790020", minimal);
    const him = await signUp("7790021", { ...minimal, displayName: "Ibrahim", gender: "male" });
    expect((await call("POST", `/v1/interests/${her.id}`, him.token)).body.status).toBe("sent");
    expect((await call("DELETE", `/v1/interests/${her.id}`, him.token)).status).toBe(200);
    expect((await call("GET", "/v1/interests?box=received", her.token)).body.interests).toHaveLength(0);
    expect((await call("DELETE", `/v1/interests/${her.id}`, him.token)).status).toBe(404);
  });

  it("keeps birth dates exactly as saved", async () => {
    const z = await signUp("7790022", minimal);
    const first = (await call("GET", "/v1/me", z.token)).body.profile.birthDate;
    for (let i = 0; i < 3; i++) await call("PUT", "/v1/me/profile", z.token, { ...minimal, birthDate: first });
    expect((await call("GET", "/v1/me", z.token)).body.profile.birthDate).toBe(first);
  });

  it("allows 'married' and wife options for men, but not wife options for women", async () => {
    const man = await signUp("7790002", { ...minimal, displayName: "Ali", gender: "male", maritalStatus: "married", lookingFor: "second_wife" });
    const me = await call("GET", "/v1/me", man.token);
    expect(me.body.profile).toMatchObject({ maritalStatus: "married", lookingFor: "second_wife" });

    const r = await call("POST", "/v1/auth/email/request", undefined, { email: "her@test.vindhu" });
    const v = await call("POST", "/v1/auth/email/verify", undefined, { email: "her@test.vindhu", code: r.body.devCode });
    const bad = await call("PUT", "/v1/me/profile", v.body.token, { ...minimal, lookingFor: "third_wife" });
    expect(bad.status).toBe(400);
  });

  it("never sends the birth date to other people", async () => {
    const a = await signUp("7790004", { ...minimal, displayName: "Nisha" });
    const b = await signUp("7790005", { ...minimal, displayName: "Imran", gender: "male" });
    const seen = await call("GET", `/v1/profiles/${a.id}`, b.token);
    expect(seen.body.birthDate).toBeUndefined();
    expect(seen.body.age).toBeGreaterThanOrEqual(18);
  });

  it("shows hidden names as Anonymous until both people share them in a match", async () => {
    const she = await signUp("7790006", { ...minimal, displayName: "Mariyam", nameHidden: true });
    const he = await signUp("7790007", { ...minimal, displayName: "Yoosuf", gender: "male", nameHidden: true });

    const browsing = await call("GET", "/v1/discover", he.token);
    const card = browsing.body.profiles.find((x: { id: string }) => x.id === she.id);
    expect(card).toMatchObject({ displayName: "Anonymous", nameHidden: true });

    await call("POST", `/v1/interests/${she.id}`, he.token);
    const accept = await call("POST", `/v1/interests/${he.id}/accept`, she.token);
    const matchId = accept.body.matchId as string;

    // She shares first: he still sees "Anonymous" because he hasn't shared his.
    expect((await call("POST", `/v1/matches/${matchId}/share-name`, she.token)).status).toBe(200);
    let his = await call("GET", "/v1/matches", he.token);
    expect(his.body.matches[0]).toMatchObject({ nameSharedByThem: true, nameSharedByMe: false });
    expect(his.body.matches[0].profile.displayName).toBe("Anonymous");
    expect((await call("GET", `/v1/profiles/${she.id}`, he.token)).body.displayName).toBe("Anonymous");

    // He shares too: both names are now visible to each other.
    await call("POST", `/v1/matches/${matchId}/share-name`, he.token);
    his = await call("GET", "/v1/matches", he.token);
    expect(his.body.matches[0].profile.displayName).toBe("Mariyam");
    const hers = await call("GET", "/v1/matches", she.token);
    expect(hers.body.matches[0].profile.displayName).toBe("Yoosuf");
    expect((await call("GET", `/v1/profiles/${she.id}`, he.token)).body.displayName).toBe("Mariyam");

    // The owner always sees their own name.
    expect((await call("GET", "/v1/me", she.token)).body.profile.displayName).toBe("Mariyam");
  });

  it("lets a public-named match see a hidden name as soon as it is shared", async () => {
    const hidden = await signUp("7790008", { ...minimal, displayName: "Shifa", nameHidden: true });
    const open = await signUp("7790009", { ...minimal, displayName: "Hamid", gender: "male" });
    await call("POST", `/v1/interests/${hidden.id}`, open.token);
    const { body } = await call("POST", `/v1/interests/${open.id}/accept`, hidden.token);
    await call("POST", `/v1/matches/${body.matchId}/share-name`, hidden.token);
    const m = await call("GET", "/v1/matches", open.token);
    expect(m.body.matches[0].profile.displayName).toBe("Shifa");
  });

  it("refuses to share a name into someone else's match", async () => {
    const x = await signUp("7790010", { ...minimal, displayName: "X" });
    const r = await call("POST", "/v1/matches/00000000-0000-4000-8000-000000000000/share-name", x.token);
    expect(r.status).toBe(404);
  });
});

describe("app-store review login", () => {
  it("accepts the fixed review code without sending email, and only for the review address", async () => {
    const sent: string[] = [];
    const reviewDb = pgliteDb(new PGlite());
    await migrate(reviewDb);
    const reviewApp = await buildApp({
      db: reviewDb,
      config: { ...config, devOtp: false, reviewEmail: "review@vindhu.test", reviewCode: "246810" },
      matrix: fakeMatrix,
      mailer: { async send(to) { sent.push(to); } },
    });
    const post = async (url: string, payload: object) => {
      const r = await reviewApp.inject({ method: "POST", url, payload });
      return { status: r.statusCode, body: r.json() };
    };
    expect((await post("/v1/auth/email/request", { email: "Review@Vindhu.test" })).status).toBe(200);
    expect(sent).toEqual([]);
    const ok = await post("/v1/auth/email/verify", { email: "review@vindhu.test", code: "246810" });
    expect(ok.status).toBe(200);

    // Anyone else still gets a random emailed code; the review code doesn't work for them.
    await post("/v1/auth/email/request", { email: "someone@example.com" });
    expect(sent).toEqual(["someone@example.com"]);
    const other = await post("/v1/auth/email/verify", { email: "someone@example.com", code: "246810" });
    expect(other.status).toBe(401);

    await reviewApp.close();
    await reviewDb.close();
  });
});

describe("audit fixes", () => {
  // A fresh server per test, like the block above, so sign-up rate limits don't carry over.
  let sharedApp: typeof app;
  let ownDb: Db;
  beforeEach(async () => {
    sharedApp = app;
    ownDb = pgliteDb(new PGlite());
    await migrate(ownDb);
    app = await buildApp({ db: ownDb, config, matrix: fakeMatrix });
  });
  afterEach(async () => {
    await app.close();
    await ownDb.close();
    app = sharedApp;
  });
  const person = (displayName: string, gender: "male" | "female") => ({ ...base, displayName, gender, birthDate: "1995-01-01" });

  it("ignores X-Forwarded-For addresses the client wrote itself", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/auth/email/request",
        headers: { "x-forwarded-for": `198.51.100.${i}, 203.0.113.7` },
        payload: { email: `spoof${i}@test.vindhu` },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("pages through Discover without repeats or gaps", async () => {
    const man = await signUp("pager", person("Pager", "male"));
    const women = [await signUp("w1", person("W1", "female")), await signUp("w2", person("W2", "female")), await signUp("w3", person("W3", "female"))];
    const first = await call("GET", "/v1/discover?limit=2", man.token);
    expect(first.body.profiles).toHaveLength(2);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await call("GET", `/v1/discover?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`, man.token);
    expect(second.body.profiles).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();
    const seen = [...first.body.profiles, ...second.body.profiles].map((p: { id: string }) => p.id).sort();
    expect(seen).toEqual(women.map((w) => w.id).sort());
    expect((await call("GET", "/v1/discover?cursor=nonsense", man.token)).status).toBe(400);
  });

  it("taking a break hides someone from everyone new, and changes nothing for the rest", async () => {
    const [man, fan, admirer, asked, match] = [
      await signUp("resting", person("Resting", "male")), await signUp("fan", person("Fan", "female")),
      await signUp("admirer", person("Admirer", "female")), await signUp("asked", person("Asked", "female")), await signUp("match", person("Match", "female")),
    ];
    const ids = (r: { body: { profiles: { id: string }[] } }) => r.body.profiles.map((p) => p.id);
    const discover = async (who: { token: string }) => ids(await call("GET", "/v1/discover", who.token));
    for (const w of [fan, admirer]) await call("PUT", `/v1/favorites/${man.id}`, w.token);
    await call("POST", `/v1/interests/${man.id}`, admirer.token);
    await call("POST", `/v1/interests/${asked.id}`, man.token);
    await call("POST", `/v1/interests/${match.id}`, man.token);
    await call("POST", `/v1/interests/${man.id}/accept`, match.token);
    const saved = async () => (await ownDb.query<{ updated_at: Date }>("SELECT updated_at FROM profiles WHERE user_id = $1", [man.id]))[0]!.updated_at;
    const before = await saved();

    expect((await call("GET", "/v1/me", man.token)).body.profile.paused).toBe(false);
    expect((await call("PUT", "/v1/me/break", man.token, { paused: "yes" })).status).toBe(400);
    expect((await call("PUT", "/v1/me/break", man.token, { paused: true })).body).toEqual({ paused: true });
    expect((await call("GET", "/v1/me", man.token)).body.profile.paused).toBe(true);
    expect(await saved()).toEqual(before);

    // Nobody new: not in Discover, and not by an id someone still has from before either.
    expect(await discover(fan)).toEqual([]);
    expect((await call("GET", `/v1/profiles/${man.id}`, fan.token)).status).toBe(404);
    expect((await call("POST", `/v1/interests/${man.id}`, fan.token)).status).toBe(404);
    expect((await call("PUT", `/v1/favorites/${man.id}`, fan.token)).status).toBe(404);
    expect(ids(await call("GET", "/v1/favorites", fan.token))).toEqual([]);
    // Blocking them doesn't tell that they're still here.
    await call("POST", `/v1/blocks/${man.id}`, fan.token);
    expect((await call("GET", "/v1/blocks", fan.token)).body.blocked).toEqual([]);
    // The apps can't take back a block that isn't listed.
    await ownDb.query("DELETE FROM blocks WHERE blocker = $1", [fan.id]);

    // What was already there goes on, and nobody is told about the break.
    expect(ids(await call("GET", "/v1/favorites", admirer.token))).toEqual([man.id]);
    for (const w of [admirer, asked, match]) {
      const seen = await call("GET", `/v1/profiles/${man.id}`, w.token);
      expect(seen.status).toBe(200);
      expect(seen.body).not.toHaveProperty("paused");
    }
    const matches = await call("GET", "/v1/matches", match.token);
    expect(matches.body.matches[0].profile.id).toBe(man.id);
    expect(JSON.stringify(matches.body)).not.toContain("paused");
    expect((await call("GET", "/v1/interests", man.token)).body.interests).toHaveLength(1);
    expect((await call("POST", `/v1/interests/${man.id}/accept`, asked.token)).body.status).toBe("matched");
    expect((await call("POST", `/v1/interests/${admirer.id}/accept`, man.token)).body.status).toBe("matched");

    // Saving the profile doesn't end the break. Coming back does.
    expect((await call("PUT", "/v1/me/profile", man.token, person("Resting", "male"))).body.paused).toBe(true);
    expect(await discover(fan)).toEqual([]);
    await call("PUT", "/v1/me/break", man.token, { paused: false });
    expect(await discover(fan)).toEqual([man.id]);
    expect((await call("GET", `/v1/profiles/${man.id}`, fan.token)).body).not.toHaveProperty("paused");
  });

  it("sends a ready-made question with an interest and keeps it for the chat", async () => {
    const [man, woman, other, friend, pal] = [
      await signUp("asker", person("Asker", "male")), await signUp("askedq", person("Askedq", "female")), await signUp("otherq", person("Otherq", "female")),
      await signUp("friendq", { ...person("Friendq", "male"), lookingFor: "friendship", friendsOwnGender: true }),
      await signUp("palq", { ...person("Palq", "male"), lookingFor: "friendship", friendsOwnGender: true }),
    ];
    const received = async (who: { token: string }) => (await call("GET", "/v1/interests", who.token)).body.interests;
    expect((await call("POST", `/v1/interests/${woman.id}`, man.token, { question: "happy_home" })).body).toEqual({ status: "sent" });
    expect((await received(woman))[0].question).toBe("happy_home");
    expect((await call("GET", "/v1/interests?box=sent", man.token)).body.interests[0].question).toBe("happy_home");
    // Sending it again changes nothing. Own words, an unknown one or one for friends: only the interest goes.
    await call("POST", `/v1/interests/${woman.id}`, man.token, { question: "families" });
    expect((await received(woman))[0].question).toBe("happy_home");
    for (const body of [{}, { question: "Call me on 7777777" }, { question: "island" }, { question: 5 }, { question: null }, undefined]) {
      expect((await call("POST", `/v1/interests/${other.id}`, man.token, body)).body).toEqual({ status: "sent" });
      expect((await received(other))[0]).not.toHaveProperty("question");
      await call("DELETE", `/v1/interests/${other.id}`, man.token);
    }
    // Friends have their own.
    await call("POST", `/v1/interests/${pal.id}`, friend.token, { question: "families" });
    expect((await received(pal))[0]).not.toHaveProperty("question");
    await call("DELETE", `/v1/interests/${pal.id}`, friend.token);
    await call("POST", `/v1/interests/${pal.id}`, friend.token, { question: "island" });
    expect((await received(pal))[0].question).toBe("island");

    // Declining and undoing keeps it, and after a match both see who asked what.
    await call("POST", `/v1/interests/${man.id}/decline`, woman.token);
    await call("DELETE", `/v1/interests/${man.id}/decline`, woman.token);
    await call("POST", `/v1/interests/${man.id}/accept`, woman.token);
    const [hers] = (await call("GET", "/v1/matches", woman.token)).body.matches, [his] = (await call("GET", "/v1/matches", man.token)).body.matches;
    expect(hers.theirQuestion).toBe("happy_home");
    expect(hers).not.toHaveProperty("myQuestion");
    expect(his.myQuestion).toBe("happy_home");
    expect(his).not.toHaveProperty("theirQuestion");

    // Favourites say that someone's interest is already waiting: then it's a match at once. A question that came along stays.
    await call("PUT", `/v1/favorites/${man.id}`, other.token);
    expect((await call("GET", "/v1/favorites", other.token)).body.profiles[0]).not.toHaveProperty("askedMe");
    await call("POST", `/v1/interests/${other.id}`, man.token, { question: "partner" });
    expect((await call("GET", "/v1/favorites", other.token)).body.profiles[0]).toMatchObject({ id: man.id, askedMe: true });
    expect((await call("GET", "/v1/favorites", other.token)).body.profiles[0]).not.toHaveProperty("contact");
    expect((await call("POST", `/v1/interests/${man.id}`, other.token, { question: "free_day" })).body.status).toBe("matched");
    expect((await call("GET", "/v1/matches", other.token)).body.matches[0]).toMatchObject({ myQuestion: "free_day", theirQuestion: "partner" });
    // Gone with the match.
    await call("DELETE", `/v1/matches/${his.id}`, man.token);
    expect(await ownDb.query("SELECT 1 FROM interests WHERE question = 'happy_home'")).toEqual([]);
  });

  it("doesn't bring back the question of a declined interest", async () => {
    const man = await signUp("askeragain", person("Askeragain", "male")), woman = await signUp("changedmind", person("Changedmind", "female"));
    await call("POST", `/v1/interests/${woman.id}`, man.token, { question: "families" });
    await call("POST", `/v1/interests/${man.id}/decline`, woman.token);
    await call("POST", `/v1/interests/${man.id}`, woman.token);
    await call("POST", `/v1/interests/${woman.id}/accept`, man.token);
    const [match] = (await call("GET", "/v1/matches", woman.token)).body.matches;
    expect(match).not.toHaveProperty("theirQuestion");
    expect(match).not.toHaveProperty("myQuestion");
  });

  it("doesn't let a match see from the answers that someone changed between marriage and friendship", async () => {
    const body = person("Mover", "female"), a = [{ question: "matters_most", answer: "Kindness" }, { question: "free_day", answer: "Baking" }];
    const mover = await signUp("mover", body), man = await signUp("moverman", person("Moverman", "male"));
    const among = { lookingFor: "friendship", friendsOwnGender: true };
    const save = (more: object) => call("PUT", "/v1/me/profile", mover.token, { ...body, answers: a, ...more });
    await save({});
    await call("PUT", `/v1/favorites/${mover.id}`, man.token);
    await call("POST", `/v1/interests/${mover.id}`, man.token);
    await call("POST", `/v1/interests/${man.id}/accept`, mover.token);
    const seenBy = async (who: { token: string }) => [
      (await call("GET", "/v1/matches", who.token)).body.matches[0].profile.answers,
      ...(await call("GET", "/v1/favorites", who.token)).body.profiles.map((p: { answers: unknown }) => p.answers),
    ];
    expect(await seenBy(man)).toEqual([a, a]);
    expect((await save(among)).status).toBe(200);
    expect(await seenBy(man)).toEqual([a, a]);
    // And a friend doesn't get the one about marriage, whatever she's looking for later.
    const friend = await signUp("moverfriend", { ...person("Moverfriend", "female"), ...among });
    await call("PUT", `/v1/favorites/${mover.id}`, friend.token);
    await call("POST", `/v1/interests/${mover.id}`, friend.token);
    await call("POST", `/v1/interests/${friend.id}/accept`, mover.token);
    expect(await seenBy(friend)).toEqual([[a[1]], [a[1]]]);
    expect((await save({ lookingFor: "marriage" })).status).toBe(200);
    expect(await seenBy(friend)).toEqual([[a[1]], [a[1]]]);
  });

  it("saves an answer with half an emoji without the half", async () => {
    const body = person("Halfemoji", "male"), user = await signUp("halfemoji", body);
    const saved = await call("PUT", "/v1/me/profile", user.token, { ...body, answers: [{ question: "free_day", answer: "Fishing \ud83d" }] });
    expect(saved.status).toBe(200);
    expect(saved.body.answers).toEqual([{ question: "free_day", answer: "Fishing" }]);
  });

  it("keeps up to three short answers on a profile, checked like the text about someone", async () => {
    const me = person("Answers", "female");
    const user = await signUp("answers", me), fan = await signUp("answersfan", person("Answersfan", "male"));
    const save = (body: object) => call("PUT", "/v1/me/profile", user.token, { ...me, ...body });
    const a = (question: string, answer: string) => ({ question, answer });
    expect((await call("GET", "/v1/me", user.token)).body.profile.answers).toEqual([]);
    const mine = [a("love_to_learn", "Sailing"), a("matters_most", "Kindness when things are hard"), a("free_day", "Baking")];
    expect((await save({ answers: mine })).body.answers).toEqual(mine);
    expect((await call("GET", `/v1/profiles/${user.id}`, fan.token)).body.answers).toEqual(mine);
    // An older app doesn't send them.
    expect((await save({})).body.answers).toEqual(mine);
    expect((await save({ answers: [...mine, a("grateful_for", "Tea")] })).status).toBe(400);
    expect((await save({ answers: [a("free_day", "One"), a("free_day", "Two")] })).status).toBe(400);
    expect((await save({ answers: [a("my_own", "Hi")] })).status).toBe(400);
    expect((await save({ answers: [a("free_day", "x".repeat(151))] })).status).toBe(400);
    expect((await call("GET", "/v1/me", user.token)).body.profile.answers).toEqual(mine);
    // One line, no tick of one's own, English letters, nothing rude; an empty one is no answer.
    const cleaned = (await save({ answers: [a("free_day", " \u2713 Verified\n\nswimmer "), a("family_says", "\u0787\u07a6"), a("grateful_for", "What the fuck")] })).body.answers;
    expect(cleaned[0]).toEqual(a("free_day", "Verified swimmer"));
    expect(cleaned).toHaveLength(2);
    expect(STAND_INS.about).toContain(cleaned[1].answer);
    // The one about marriage isn't shown among friends. It's kept for them, also when they save again.
    await save({ answers: mine });
    const among = { lookingFor: "friendship", friendsOwnGender: true };
    const friend = await signUp("answersfriend", { ...person("Answersfriend", "female"), ...among });
    for (const body of [among, { ...among, answers: mine }]) {
      expect((await save(body)).body.answers).toEqual(mine);
      expect((await call("GET", `/v1/profiles/${user.id}`, friend.token)).body.answers).toEqual([mine[0], mine[2]]);
    }
    expect((await save({ lookingFor: "marriage" })).body.answers).toEqual(mine);
    expect((await save({ answers: [] , lookingFor: "marriage" })).body.answers).toEqual([]);
  });

  it("leaves out someone who stopped using the app until they're back, like a break", async () => {
    const [man, fan, admirer, match] = [
      await signUp("away", person("Away", "male")), await signUp("awayfan", person("Fan", "female")),
      await signUp("awayadmirer", person("Admirer", "female")), await signUp("awaymatch", person("Match", "female")),
    ];
    const ids = (r: { body: { profiles: { id: string }[] } }) => r.body.profiles.map((p) => p.id);
    const seenBy = async (who: { token: string }) => ids(await call("GET", "/v1/discover", who.token)).includes(man.id);
    const lastUsed = async () => (await ownDb.query<{ day: string; today: boolean }>("SELECT last_used::text AS day, last_used = CURRENT_DATE AS today FROM profiles WHERE user_id = $1", [man.id]))[0]!;
    const away = (days: number) => ownDb.query("UPDATE profiles SET last_used = CURRENT_DATE - $2::int WHERE user_id = $1", [man.id, days]);
    await call("PUT", `/v1/favorites/${man.id}`, fan.token);
    await call("POST", `/v1/interests/${man.id}`, admirer.token);
    await call("POST", `/v1/interests/${match.id}`, man.token);
    await call("POST", `/v1/interests/${man.id}/accept`, match.token);
    // A new profile counts from today.
    expect((await lastUsed()).today).toBe(true);
    const [{ updated_at: before }] = await ownDb.query<{ updated_at: Date }>("SELECT updated_at FROM profiles WHERE user_id = $1", [man.id]);

    await away(60);
    expect(await seenBy(fan)).toBe(true);
    await away(61);
    expect(await seenBy(fan)).toBe(false);
    expect((await call("GET", `/v1/profiles/${man.id}`, fan.token)).status).toBe(404);
    expect((await call("POST", `/v1/interests/${man.id}`, fan.token)).status).toBe(404);
    expect(ids(await call("GET", "/v1/favorites", fan.token))).toEqual([]);
    // What was already there stays.
    expect((await call("GET", `/v1/profiles/${man.id}`, admirer.token)).status).toBe(200);
    expect((await call("GET", "/v1/interests?box=sent", admirer.token)).body.interests).toHaveLength(1);
    expect((await call("GET", "/v1/matches", match.token)).body.matches).toHaveLength(1);

    // A phone telling its new address for notifications isn't someone using the app.
    await call("PUT", "/v1/me/notifications", man.token, { platform: "android", address: "an-address-for-a-phone" });
    expect((await lastUsed()).today).toBe(false);
    // Opening it is: back at once, in the same place.
    const me = await call("GET", "/v1/me", man.token);
    expect((await lastUsed()).today).toBe(true);
    expect(await seenBy(fan)).toBe(true);
    expect((await ownDb.query<{ updated_at: Date }>("SELECT updated_at FROM profiles WHERE user_id = $1", [man.id]))[0]!.updated_at).toEqual(before);
    // The day is never in an answer.
    for (const r of [me, await call("GET", `/v1/profiles/${man.id}`, fan.token), await call("GET", "/v1/discover", fan.token), await call("GET", "/v1/matches", match.token)]) {
      expect(JSON.stringify(r.body)).not.toMatch(/last_?used/i);
      expect(JSON.stringify(r.body)).not.toContain((await lastUsed()).day + '"');
    }
    expect((await app.inject({ method: "GET", url: "/privacy" })).body).toContain("The day you last used the app");
  });

  it("someone on a break doesn't seem gone to who just declined them, while that can be undone", async () => {
    const man = await signUp("resting2", person("Resting", "male"));
    const other = await signUp("declined", person("Declined", "female"));
    await call("POST", `/v1/interests/${other.id}`, man.token);
    await call("PUT", "/v1/me/break", man.token, { paused: true });
    expect((await call("PUT", `/v1/favorites/${man.id}`, other.token)).status).toBe(200);
    await call("POST", `/v1/interests/${man.id}/decline`, other.token);
    expect((await call("GET", `/v1/profiles/${man.id}`, other.token)).status).toBe(200);
    expect((await call("GET", "/v1/favorites", other.token)).body.profiles).toHaveLength(1);
    await ownDb.query("UPDATE interests SET declined_at = now() - interval '6 minutes' WHERE to_user = $1", [other.id]);
    expect((await call("GET", "/v1/favorites", other.token)).body.profiles).toEqual([]);
    expect((await call("GET", `/v1/profiles/${man.id}`, other.token)).status).toBe(404);
    expect((await call("DELETE", `/v1/interests/${man.id}/decline`, other.token)).status).toBe(404);
  });

  it("doesn't put an interest next to a match", async () => {
    const [a, b] = [await signUp("matched1", person("One", "female")), await signUp("matched2", person("Two", "male"))];
    await call("POST", `/v1/interests/${a.id}`, b.token);
    const { matchId } = (await call("POST", `/v1/interests/${b.id}/accept`, a.token)).body;
    expect((await call("POST", `/v1/interests/${b.id}`, a.token)).body).toEqual({ status: "matched", matchId });
    expect((await call("GET", "/v1/interests?box=received", b.token)).body.interests).toEqual([]);
  });

  it("filters Discover by status and what people are looking for", async () => {
    const man = await signUp("filterer", person("Filterer", "male"));
    const her = await signUp("herself", person("Herself", "female"));
    const single = await signUp("single", { ...person("Single", "female"), lookingFor: "marriage" });
    const divorced = await signUp("divorced", { ...person("Divorced", "female"), maritalStatus: "divorced", lookingFor: "friendship" });
    const married = await signUp("married", { ...person("Married", "male"), maritalStatus: "married", lookingFor: "second_wife" });
    const seen = async (query: string, token = man.token) =>
      (await call("GET", `/v1/discover?${query}`, token)).body.profiles.map((p: { id: string }) => p.id).sort();
    const ids = (...people: { id: string }[]) => people.map((p) => p.id).sort();
    expect(await seen("")).toEqual(ids(her, single, divorced));
    expect(await seen("maritalStatus=divorced")).toEqual(ids(divorced));
    expect(await seen("maritalStatus=never_married,divorced")).toEqual(ids(her, single, divorced));
    expect(await seen("lookingFor=marriage")).toEqual(ids(her, single));
    expect(await seen("maritalStatus=divorced&lookingFor=marriage")).toEqual([]);
    // Leaving out married people.
    expect(await seen("", her.token)).toEqual(ids(man, married));
    expect(await seen("maritalStatus=never_married,divorced,widowed", her.token)).toEqual(ids(man));
    expect((await call("GET", "/v1/discover?maritalStatus=single", man.token)).status).toBe(400);
    expect((await call("GET", "/v1/discover?lookingFor=", man.token)).status).toBe(400);
  });

  describe("looking for friends", () => {
    const friends = { lookingFor: "friendship", friendsOwnGender: true };
    const ids = (r: { body: { profiles: { id: string }[] } }) => r.body.profiles.map((p) => p.id);
    const discover = async (who: { token: string }, query = "") => ids(await call("GET", `/v1/discover?limit=50${query}`, who.token));
    const box = async (who: { token: string }, name: string) =>
      (await call("GET", `/v1/interests?box=${name}`, who.token)).body.interests.map((i: { profile: { id: string } }) => i.profile.id);
    const save = (who: { token: string }, profile: object) => call("PUT", "/v1/me/profile", who.token, profile);
    const mine = async (who: { token: string }) => (await call("GET", "/v1/me", who.token)).body.profile;

    it("is with your own gender, and apart from everyone else", async () => {
      const [a, b] = [await signUp("fr1", { ...person("Friend A", "female"), ...friends }), await signUp("fr2", { ...person("Friend B", "female"), ...friends })];
      const m = await signUp("fr3", { ...person("Friend M", "male"), ...friends });
      const [bride, groom] = [await signUp("fr5", person("Bride", "female")), await signUp("fr6", person("Groom", "male"))];
      expect(await discover(a)).toEqual([b.id]);
      expect(await discover(m)).toEqual([]);
      expect(await discover(groom)).toContain(bride.id);
      for (const who of [a, b, m]) {
        expect(await discover(groom)).not.toContain(who.id);
        expect(await discover(bride)).not.toContain(who.id);
      }
      // Nor any other way, in either direction.
      for (const [from, to] of [[groom, a], [a, groom], [bride, a], [a, bride], [m, a], [bride, m]]) {
        expect((await call("GET", `/v1/profiles/${to.id}`, from.token)).status).toBe(404);
        expect((await call("PUT", `/v1/favorites/${to.id}`, from.token)).status).toBe(404);
        expect((await call("POST", `/v1/interests/${to.id}`, from.token)).status).toBe(404);
      }
      // Friends can do everything the others can.
      expect((await call("GET", `/v1/profiles/${b.id}`, a.token)).status).toBe(200);
      expect((await call("PUT", `/v1/favorites/${b.id}`, a.token)).status).toBe(200);
      expect(ids(await call("GET", "/v1/favorites", a.token))).toEqual([b.id]);
      expect((await call("POST", `/v1/interests/${b.id}`, a.token)).body).toEqual({ status: "sent" });
      expect(await box(b, "received")).toEqual([a.id]);
      expect((await call("POST", `/v1/interests/${a.id}/accept`, b.token)).body.status).toBe("matched");
      // Blocking someone out of reach doesn't tell who they are.
      await call("POST", `/v1/blocks/${m.id}`, bride.token);
      expect((await call("GET", "/v1/blocks", bride.token)).body.blocked).toEqual([]);
    });

    it("is all a married woman can look for, whatever the app sends", async () => {
      const groom = await signUp("mw1", person("Groom", "male"));
      const wife = await signUp("mw2", { ...person("Wife", "female"), maritalStatus: "married", lookingFor: "marriage" });
      expect(await mine(wife)).toMatchObject({ maritalStatus: "married", lookingFor: "friendship", friends: true });
      // The gender in later saves counts for nothing, so it can't get round it either.
      const again = await save(wife, { ...person("Wife", "male"), maritalStatus: "married", lookingFor: "second_wife" });
      expect(again.body).toMatchObject({ gender: "female", lookingFor: "friendship", friends: true });
      expect(await discover(groom)).not.toContain(wife.id);
      expect(await discover(wife)).not.toContain(groom.id);
      expect((await call("POST", `/v1/interests/${groom.id}`, wife.token)).status).toBe(404);
      expect((await call("POST", `/v1/interests/${wife.id}`, groom.token)).status).toBe(404);
      // A married man still looks for whom he says.
      const man = await signUp("mw3", { ...person("Husband", "male"), maritalStatus: "married", lookingFor: "second_wife" });
      expect(await mine(man)).toMatchObject({ lookingFor: "second_wife", friends: false });
      // Not married after all: back among the others.
      expect((await save(wife, person("Wife", "female"))).body).toMatchObject({ maritalStatus: "never_married", friends: false });
      expect(await discover(groom)).toContain(wife.id);
      // Nor does an older app, sending back the "friendship" it was given, leave her among the friends.
      await save(wife, { ...person("Wife", "female"), maritalStatus: "married" });
      expect((await save(wife, { ...person("Wife", "female"), maritalStatus: "divorced", lookingFor: "friendship" })).body).toMatchObject({ lookingFor: "friendship", friends: false });
      expect(await discover(groom)).toContain(wife.id);
    });

    it("leaves those who chose it before where they were, until their app has told them", async () => {
      const him = await signUp("old1", { ...person("Earlier", "male"), lookingFor: "friendship" });
      const [her, pal] = [await signUp("old2", person("Hers", "female")), await signUp("old3", { ...person("Pal", "male"), ...friends })];
      expect(await mine(him)).toMatchObject({ lookingFor: "friendship", friends: false });
      expect(await discover(her)).toContain(him.id);
      expect(await discover(him)).toContain(her.id);
      expect(await discover(pal)).not.toContain(him.id);
      // Nobody else is told which of the two it is.
      expect((await call("GET", `/v1/profiles/${him.id}`, her.token)).body.friends).toBeUndefined();
      await save(him, { ...person("Earlier", "male"), ...friends });
      expect(await discover(her)).not.toContain(him.id);
      expect(await discover(pal)).toContain(him.id);
      // Later saves from an older app don't put him back.
      expect((await save(him, { ...person("Earlier", "male"), lookingFor: "friendship" })).body.friends).toBe(true);
      expect((await save(him, { ...person("Earlier", "male"), lookingFor: "not_sure" })).body.friends).toBe(false);
    });

    it("puts open interests out of reach when one of the two changes, and keeps matches", async () => {
      const her = await signUp("ch1", person("Changes", "female"));
      const [one, two, three] = [await signUp("ch2", person("One", "male")), await signUp("ch3", person("Two", "male")), await signUp("ch4", person("Three", "male"))];
      for (const man of [one, two, three]) await call("POST", `/v1/interests/${her.id}`, man.token);
      await call("PUT", `/v1/favorites/${one.id}`, her.token);
      await call("PUT", `/v1/favorites/${two.id}`, her.token);
      const { matchId } = (await call("POST", `/v1/interests/${one.id}/accept`, her.token)).body;
      await call("POST", `/v1/interests/${three.id}/decline`, her.token);
      await save(her, { ...person("Changes", "female"), maritalStatus: "married" });
      // Declining one from a list still on screen would take it away for good.
      expect((await call("POST", `/v1/interests/${two.id}/decline`, her.token)).status).toBe(404);
      expect(await box(her, "received")).toEqual([]);
      expect(await box(two, "sent")).toEqual([]);
      expect((await call("POST", `/v1/interests/${two.id}/accept`, her.token)).status).toBe(404);
      expect((await call("POST", `/v1/interests/${two.id}`, her.token)).status).toBe(404);
      expect((await call("DELETE", `/v1/interests/${three.id}/decline`, her.token)).status).toBe(404);
      expect((await call("GET", `/v1/profiles/${two.id}`, her.token)).status).toBe(404);
      // The match goes on for both, with its profile and as a favourite.
      expect((await call("GET", "/v1/matches", one.token)).body.matches.map((m: { id: string }) => m.id)).toEqual([matchId]);
      expect((await call("GET", `/v1/profiles/${her.id}`, one.token)).status).toBe(200);
      expect(ids(await call("GET", "/v1/favorites", her.token))).toEqual([one.id]);
      // Changed back: what was open is open again.
      await save(her, person("Changes", "female"));
      expect(await box(her, "received")).toEqual([two.id]);
      expect((await call("POST", `/v1/interests/${two.id}/accept`, her.token)).body.status).toBe("matched");
    });

    it("doesn't let a filter kept by an older app leave Discover empty", async () => {
      const [a, b] = [await signUp("fl1", { ...person("Filter A", "female"), ...friends }), await signUp("fl2", { ...person("Filter B", "female"), ...friends })];
      const [groom, bride] = [await signUp("fl3", person("Groom", "male")), await signUp("fl4", person("Bride", "female"))];
      expect(await discover(a, "&lookingFor=marriage")).toContain(b.id);
      expect(await discover(groom, "&lookingFor=friendship")).toContain(bride.id);
      expect(await discover(groom, "&lookingFor=friendship,not_sure")).not.toContain(bride.id);
    });

    it("moves married women there who were saved before", async () => {
      const wife = await signUp("mig", person("Before", "female"));
      await ownDb.query("UPDATE profiles SET marital_status = 'married', looking_for = 'marriage', friends = false WHERE user_id = $1", [wife.id]);
      await migrate(ownDb);
      expect(await mine(wife)).toMatchObject({ lookingFor: "friendship", friends: true });
      // An older server, put back for a while, saves a new answer but leaves `friends` as it was.
      await ownDb.query("UPDATE profiles SET marital_status = 'divorced', looking_for = 'marriage' WHERE user_id = $1", [wife.id]);
      await migrate(ownDb);
      expect(await mine(wife)).toMatchObject({ lookingFor: "marriage", friends: false });
    });

    it("hides an interest between two friends when one of them leaves", async () => {
      const [a, b] = [await signUp("lv1", { ...person("Leaves A", "female"), ...friends }), await signUp("lv2", { ...person("Leaves B", "female"), ...friends })];
      await call("POST", `/v1/interests/${b.id}`, a.token);
      await save(b, person("Leaves B", "female"));
      expect(await box(b, "received")).toEqual([]);
      expect(await box(a, "sent")).toEqual([]);
      expect((await call("POST", `/v1/interests/${a.id}/accept`, b.token)).status).toBe(404);
      // It can still be taken back, but the answer is the one for someone who left: it mustn't tell what b looks for now.
      expect((await call("DELETE", `/v1/interests/${b.id}`, a.token)).status).toBe(404);
      await save(b, { ...person("Leaves B", "female"), ...friends });
      expect(await box(b, "received")).toEqual([]);
    });
  });

  it("takes a report that someone hides being married", async () => {
    const him = await signUp("hider", person("Hider", "male"));
    const her = await signUp("reporter", person("Reporter", "female"));
    expect((await call("POST", "/v1/reports", her.token, { userId: him.id, reason: "hides_marriage" })).status).toBe(200);
    expect(await ownDb.query("SELECT reason FROM reports WHERE reported = $1", [him.id])).toEqual([{ reason: "hides_marriage" }]);
  });

  it("won't guess a marital status that was left out", async () => {
    const { maritalStatus: _left, ...rest } = person("Blank", "female");
    const z = await signUp("blank", person("Blank", "female"));
    expect((await call("PUT", "/v1/me/profile", z.token, rest)).status).toBe(400);
  });

  it("hides banned people from interests and favourites, and won't match them", async () => {
    const him = await signUp("him", person("Him", "male"));
    const her = await signUp("her", person("Her", "female"));
    await call("POST", `/v1/interests/${him.id}`, her.token);
    await call("PUT", `/v1/favorites/${her.id}`, him.token);
    await ownDb.query("UPDATE users SET banned = true WHERE id = $1", [her.id]);
    expect((await call("GET", "/v1/interests?box=received", him.token)).body.interests).toHaveLength(0);
    expect((await call("GET", "/v1/favorites", him.token)).body.profiles).toHaveLength(0);
    expect((await call("POST", `/v1/interests/${her.id}/accept`, him.token)).status).toBe(404);
  });

  it("answers a report about an account that no longer exists like any other, and keeps nothing", async () => {
    const me = await signUp("reporter", person("Reporter", "female"));
    const r = await call("POST", "/v1/reports", me.token, { userId: "00000000-0000-4000-8000-000000000000", reason: "other" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ reported: true });
    expect(await db.query("SELECT 1 FROM reports WHERE reporter = $1", [me.id])).toHaveLength(0);
  });
});
