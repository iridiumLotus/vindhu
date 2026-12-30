import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { matrixUserId, roomProblem, SynapseAdmin, type MatrixAdmin, type StateEvent } from "../src/matrix.js";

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
  reviewEmail: null,
  reviewCode: null,
  testEmails: [],
  adminEmails: [],
};

const rooms = new Map<string, StateEvent[]>();
const deleted: string[] = [];
const joined = new Map<string, string[]>();
const matrix: MatrixAdmin = {
  async setPassword() { return "created"; },
  async deactivateUser() {},
  async setLocked() {},
  async roomState(id) { return rooms.get(id) ?? null; },
  async deleteRoom(id) { deleted.push(id); },
  async joinedRooms(mxid) { return joined.get(mxid) ?? []; },
};

function pgDb(pg: PGlite): Db {
  return {
    async query(sql, params = []) { return (await pg.query(sql, params as unknown[])).rows as never; },
    async exec(sql) { await pg.exec(sql); },
    async close() { await pg.close(); },
  };
}

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let n = 0;

async function call(method: string, url: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({
    method: method as "GET",
    url,
    remoteAddress: `10.9.0.${++n % 250}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { payload: body as object }),
  });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}

async function person(name: string, gender: "male" | "female", nameHidden = false) {
  const email = `${name.toLowerCase()}@hardening.test`;
  const req = await call("POST", "/v1/auth/email/request", undefined, { email });
  const ver = await call("POST", "/v1/auth/email/verify", undefined, { email, code: req.body.devCode });
  const token = ver.body.token as string;
  const profile = { displayName: name, gender, birthDate: "1995-01-01", maritalStatus: "never_married", nameHidden };
  expect((await call("PUT", "/v1/me/profile", token, profile)).status).toBe(200);
  return { token, id: ver.body.userId as string, profile };
}

async function signedInWithoutProfile(): Promise<string> {
  const email = "noprofile@hardening.test";
  const req = await call("POST", "/v1/auth/email/request", undefined, { email });
  return (await call("POST", "/v1/auth/email/verify", undefined, { email, code: req.body.devCode })).body.token as string;
}

async function match(a: { token: string; id: string }, b: { token: string; id: string }): Promise<string> {
  await call("POST", `/v1/interests/${b.id}`, a.token);
  const r = await call("POST", `/v1/interests/${a.id}`, b.token);
  expect(r.body.status).toBe("matched");
  return r.body.matchId as string;
}

/** An unsigned token claiming to be `sub` (alg "none"). */
function forged(sub: string): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub, iat: Math.floor(Date.now() / 1000) })}.`;
}

beforeAll(async () => {
  db = pgDb(new PGlite());
  await migrate(db);
  app = await buildApp({ db, config, matrix });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe("rate limits", () => {
  it("doesn't count forged tokens against the account they name", async () => {
    const victim = await person("Victim", "female");
    const other = await person("Other", "male");
    for (let i = 0; i < 12; i++) {
      expect((await call("POST", "/v1/reports", forged(victim.id), { userId: other.id, reason: "other" })).status).toBe(401);
    }
    expect((await call("POST", "/v1/reports", victim.token, { userId: other.id, reason: "other" })).status).toBe(200);
  });
});

describe("hidden names", () => {
  it("counts a public name as shared, so hiding it again can't take it back", async () => {
    const a = await person("Aminath", "female", true);
    const b = await person("Bilal", "male", true);
    await match(a, b);
    const matchesOf = async (t: string) => (await call("GET", "/v1/matches", t)).body.matches[0];
    const shared = await matchesOf(a.token);
    await call("POST", `/v1/matches/${shared.id}/share-name`, a.token);
    // B turns their name public for a moment (reading A's name), then hides it again.
    expect((await call("PUT", "/v1/me/profile", b.token, { ...b.profile, nameHidden: false })).status).toBe(200);
    expect((await matchesOf(b.token)).profile.displayName).toBe("Aminath");
    expect((await call("PUT", "/v1/me/profile", b.token, b.profile)).status).toBe(200);
    // A can still see B's name: going public counted as sharing it.
    expect((await matchesOf(a.token)).nameSharedByThem).toBe(true);
    expect((await matchesOf(a.token)).profile.displayName).toBe("Bilal");
  });

  it("records a public name as shared when the match is made", async () => {
    const a = await person("Mariyam", "female", true);
    const b = await person("Shifan", "male", false);
    await match(a, b);
    expect((await call("GET", "/v1/matches", a.token)).body.matches[0].nameSharedByThem).toBe(true);
  });
});

describe("matches, favorites and reports", () => {
  it("leaves banned people out of matches, and refuses favorites across a block", async () => {
    const a = await person("Fathimath", "female");
    const b = await person("Ibrahim", "male");
    await match(a, b);
    await db.query("UPDATE users SET banned = true WHERE id = $1", [b.id]);
    expect((await call("GET", "/v1/matches", a.token)).body.matches).toHaveLength(0);
    await db.query("UPDATE users SET banned = false WHERE id = $1", [b.id]);
    await call("POST", `/v1/blocks/${a.id}`, b.token);
    expect((await call("PUT", `/v1/favorites/${b.id}`, a.token)).status).toBe(404);
  });

  it("keeps attached messages only when the two were matched", async () => {
    const a = await person("Raufa", "female");
    const b = await person("Nasih", "male");
    const evidence = [{ sender: "them", body: "made up", timestamp: 1 }];
    expect((await call("POST", "/v1/reports", a.token, { userId: b.id, reason: "harassment", evidence })).status).toBe(200);
    const [row] = await db.query<{ evidence: unknown; matched: boolean }>("SELECT evidence, matched FROM reports WHERE reporter = $1", [a.id]);
    expect(row).toEqual({ evidence: null, matched: false });
    await match(a, b);
    await call("POST", "/v1/reports", a.token, { userId: b.id, reason: "harassment", evidence });
    const kept = await db.query<{ matched: boolean }>("SELECT matched FROM reports WHERE reporter = $1 AND evidence IS NOT NULL", [a.id]);
    expect(kept).toEqual([{ matched: true }]);
  });

  it("keeps attached messages when the other person ended the match or blocked first", async () => {
    const evidence = [{ sender: "them", body: "send me money", timestamp: 1 }];
    const kept = (from: string) => db.query<{ evidence: unknown; matched: boolean }>("SELECT evidence, matched FROM reports WHERE reporter = $1", [from]);
    const a = await person("Zahira", "female");
    const b = await person("Latheef", "male");
    const id = await match(a, b);
    expect((await call("DELETE", `/v1/matches/${id}`, b.token)).status).toBe(200);
    expect((await call("POST", "/v1/reports", a.token, { userId: b.id, reason: "scam", evidence })).status).toBe(200);
    expect(await kept(a.id)).toEqual([{ evidence, matched: true }]);

    const c = await person("Shaheema", "female");
    await match(c, b);
    expect((await call("POST", `/v1/blocks/${c.id}`, b.token)).status).toBe(200);
    expect((await call("POST", "/v1/reports", c.token, { userId: b.id, reason: "scam", evidence })).status).toBe(200);
    expect(await kept(c.id)).toEqual([{ evidence, matched: true }]);
  });

  it("keeps long and odd messages in a report, instead of refusing it", async () => {
    const a = await person("Zulaikha", "female");
    const b = await person("Moosa", "male");
    await match(a, b);
    const long = "a".repeat(3998) + "\u{1F600}" + "b".repeat(60_000);
    const sent = [
      { sender: "them", body: long, timestamp: 1 },
      { sender: "them", body: "no\u0000thing \uD83D!", timestamp: 2, edited: true },
      ...Array.from({ length: 18 }, (_, i) => ({ sender: "them", body: "\u0001".repeat(9_000), timestamp: 3 + i })),
    ];
    expect((await call("POST", "/v1/reports", a.token, { userId: b.id, reason: "scam", details: "d".repeat(2001), evidence: sent })).status).toBe(200);
    const [row] = await db.query<{ evidence: { body: string; edited?: boolean }[]; details: string }>("SELECT evidence, details FROM reports WHERE reporter = $1", [a.id]);
    expect(row.evidence).toHaveLength(20);
    expect(row.evidence[0].body).toBe("a".repeat(3998) + "\uFFFD…");
    expect(row.evidence[1]).toMatchObject({ body: "nothing \uFFFD!", edited: true });
    expect(row.details).toBe("d".repeat(1999) + "…");
  });

  it("keeps names and other short answers on one line", async () => {
    const a = await person("Plain", "male");
    const save = (more: object) => call("PUT", "/v1/me/profile", a.token, { displayName: "Ali", gender: "male", birthDate: "1995-01-01", maritalStatus: "never_married", ...more });
    const saved = await save({ displayName: " Ali\n\u2713 Checked\u202E ", job: "Chef\n\nat sea", about: "One\r\ntwo\u202E \u0000three" });
    expect(saved.status).toBe(200);
    const { body: { profile } } = await call("GET", "/v1/me", a.token);
    expect(profile).toMatchObject({ displayName: "Ali Checked", job: "Chef at sea", about: "One\ntwo three" });
    for (const displayName of ["\u202E", " \n ", "\u2713"]) expect((await save({ displayName })).status).toBe(400);
  });

  it("remembers an ended match for 7 days, only for reports, and forgets it with either account", async () => {
    const sweep = (app as unknown as { sweepRoomDeletions: () => Promise<void> }).sweepRoomDeletions;
    const evidence = [{ sender: "them", body: "send me money", timestamp: 1 }];
    const pair = (a: { id: string }, b: { id: string }) => db.query<{ user_a: string; user_b: string }>(
      "SELECT * FROM ended_matches WHERE user_a = LEAST($1::uuid, $2::uuid) AND user_b = GREATEST($1::uuid, $2::uuid)", [a.id, b.id]);
    const age = (a: { id: string }, hours: number) =>
      db.query("UPDATE ended_matches SET ended_at = now() - make_interval(hours => $2) WHERE user_a = $1 OR user_b = $1", [a.id, hours]);
    const report = async (from: { token: string; id: string }, about: { id: string }) => {
      await call("POST", "/v1/reports", from.token, { userId: about.id, reason: "scam", evidence });
      const [row] = await db.query<{ evidence: unknown; matched: boolean }>("DELETE FROM reports WHERE reporter = $1 RETURNING evidence, matched", [from.id]);
      return row;
    };
    const a = await person("Naseema", "female");
    const b = await person("Waheed", "male");
    const id = await match(a, b);
    // A match that goes on leaves nothing here, and a stranger can't end one.
    const c = await person("Rasheed", "male");
    expect((await call("DELETE", `/v1/matches/${id}`, c.token)).status).toBe(404);
    expect(await pair(a, b)).toHaveLength(0);
    await call("DELETE", `/v1/matches/${id}`, b.token);
    // Just the pair and when: nothing about who ended it.
    expect(Object.keys((await pair(a, b))[0]).sort()).toEqual(["ended_at", "user_a", "user_b"]);

    // The match itself is over for everything else.
    expect((await call("GET", "/v1/matches", a.token)).body.matches).toHaveLength(0);
    const mx = (p: { id: string }) => encodeURIComponent(matrixUserId(p.id, config.matrix.serverName));
    const gate = await call("GET", `/internal/may-invite?inviter=${mx(a)}&invitee=${mx(b)}`, "internal");
    expect(gate.body).toEqual({ allowed: false });

    // Only for this pair, and only for 7 days, whether or not it was cleaned up yet.
    expect(await report(a, c)).toEqual({ evidence: null, matched: false });
    await age(a, 7 * 24 - 1);
    await sweep();
    expect(await report(a, b)).toEqual({ evidence, matched: true });
    await age(a, 7 * 24 + 1);
    expect(await report(a, b)).toEqual({ evidence: null, matched: false });
    await sweep();
    expect(await pair(a, b)).toHaveLength(0);

    // Matched again and ended again: the days count from the last time.
    await call("DELETE", `/v1/matches/${await match(a, b)}`, a.token);
    await age(a, 6 * 24);
    await match(a, b);
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    await db.query("UPDATE ended_matches SET ended_at = ended_at - interval '2 days' WHERE user_a = $1 OR user_b = $1", [a.id]);
    expect(await report(a, b)).toEqual({ evidence, matched: true });

    expect((await call("DELETE", "/v1/me", b.token)).status).toBe(200);
    expect(await db.query("SELECT 1 FROM ended_matches WHERE user_a = $1 OR user_b = $1", [a.id])).toHaveLength(0);
  });

  it("locks both accounts before it ends their match, as deleting an account does", async () => {
    // Otherwise an account deletion and an unmatch at the same moment could wait for each other.
    await db.exec(`
      CREATE TABLE locked_first (n int);
      CREATE FUNCTION note_locked() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        INSERT INTO locked_first SELECT count(*) FROM users WHERE id IN (OLD.user_a, OLD.user_b) AND xmax::text = pg_current_xact_id()::xid::text;
        RETURN OLD;
      END $$;
      CREATE TRIGGER note_locked BEFORE DELETE ON matches FOR EACH ROW EXECUTE FUNCTION note_locked();`);
    try {
      const a = await person("Lubna", "female");
      const b = await person("Hassan", "male");
      expect((await call("DELETE", `/v1/matches/${await match(a, b)}`, a.token)).status).toBe(200);
      await match(a, b);
      expect((await call("POST", `/v1/blocks/${a.id}`, b.token)).status).toBe(200);
      expect(await db.query("SELECT n FROM locked_first")).toEqual([{ n: 2 }, { n: 2 }]);
    } finally {
      await db.exec("DROP TRIGGER note_locked ON matches; DROP FUNCTION note_locked; DROP TABLE locked_first");
    }
  });

  it("doesn't note a pair that was blocked without ever matching", async () => {
    const a = await person("Hafsa", "female");
    const b = await person("Moosa", "male");
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    await call("POST", "/v1/reports", a.token, { userId: b.id, reason: "scam", evidence: [{ sender: "them", body: "made up", timestamp: 1 }] });
    expect(await db.query("SELECT evidence, matched FROM reports WHERE reporter = $1", [a.id])).toEqual([{ evidence: null, matched: false }]);
    expect(await db.query("SELECT 1 FROM ended_matches WHERE user_a = $1 OR user_b = $1", [a.id])).toHaveLength(0);
  });
});

describe("chat rooms", () => {
  const ev = (type: string, content: Record<string, unknown>, state_key = "", sender = "@a:x") => ({ type, state_key, sender, content });
  const room = (...extra: StateEvent[]): StateEvent[] => [
    ev("m.room.create", { room_version: "11" }),
    ev("m.room.join_rules", { join_rule: "invite" }),
    ev("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" }),
    ev("m.room.power_levels", { users: { "@a:x": 100, "@b:x": 100 }, events_default: 0 }),
    ev("m.room.member", { membership: "join" }, "@a:x"),
    ...extra,
  ];

  it("refuses a room its creator already left", () => {
    const left = room(ev("m.room.member", { membership: "invite" }, "@b:x")).map((e) =>
      e.type === "m.room.member" && e.state_key === "@a:x" ? ev("m.room.member", { membership: "leave" }, "@a:x") : e);
    expect(roomProblem(left, "@a:x", "@b:x")).toBe("creator_left");
  });

  it("refuses rooms someone else has ever been in, and other encryption", () => {
    expect(roomProblem(room(ev("m.room.member", { membership: "invite" }, "@b:x")), "@a:x", "@b:x")).toBeNull();
    expect(roomProblem(room(ev("m.room.member", { membership: "leave" }, "@c:x")), "@a:x", "@b:x")).toBe("other_members");
    const weak = room().map((e) => (e.type === "m.room.encryption" ? ev("m.room.encryption", { algorithm: "none" }) : e));
    expect(roomProblem(weak, "@a:x", "@b:x")).toBe("not_encrypted");
  });

  it("refuses a room where the creator outranks the other person", () => {
    const invited = ev("m.room.member", { membership: "invite" }, "@b:x");
    const withLevels = (content: Record<string, unknown>, version = "11") =>
      room(invited).map((e) =>
        e.type === "m.room.power_levels" ? ev("m.room.power_levels", content)
        : e.type === "m.room.create" ? ev("m.room.create", { room_version: version, ...(version === "12" ? { additional_creators: content.extra ?? [] } : {}) })
        : e);
    // private_chat: the invitee gets the default 0, the creator 100.
    expect(roomProblem(withLevels({ users: { "@a:x": 100 }, events_default: 0 }), "@a:x", "@b:x")).toBe("unequal_power");
    // Equal levels, but writing needs more than the other person has.
    expect(roomProblem(withLevels({ users: { "@a:x": 50, "@b:x": 50 }, events_default: 60 }), "@a:x", "@b:x")).toBe("unequal_power");
    expect(roomProblem(withLevels({ users: { "@a:x": 50, "@b:x": 50 }, events: { "m.room.encrypted": 60 } }), "@a:x", "@b:x")).toBe("unequal_power");
    expect(roomProblem(room(invited).filter((e) => e.type !== "m.room.power_levels"), "@a:x", "@b:x")).toBe("no_power_levels");
    // Room version 12: creators outrank everyone, so the other person has to be a creator too.
    expect(roomProblem(withLevels({ users: {}, events_default: 0 }, "12"), "@a:x", "@b:x")).toBe("unequal_power");
    expect(roomProblem(withLevels({ users: {}, events_default: 0, extra: ["@b:x"] }, "12"), "@a:x", "@b:x")).toBeNull();
    // Nobody else may be a creator, even someone who never joins.
    expect(roomProblem(withLevels({ users: {}, events_default: 0, extra: ["@b:x", "@c:x"] }, "12"), "@a:x", "@b:x")).toBe("other_creators");
  });

  it("only lets the homeserver invite into the match's own room", async () => {
    const a = await person("Hana", "female");
    const b = await person("Zayan", "male");
    const c = await person("Liya", "female");
    const d = await person("Adam", "male");
    const ab = await match(a, b);
    const cd = await match(c, d);
    const mx = (p: { id: string }) => matrixUserId(p.id, "vindhu.test");
    const ask = async (from: { id: string }, to: { id: string }, roomId?: string) =>
      (await call("GET", `/internal/may-invite?inviter=${encodeURIComponent(mx(from))}&invitee=${encodeURIComponent(mx(to))}${roomId ? `&room=${encodeURIComponent(roomId)}` : ""}`, undefined, undefined, { authorization: "Bearer internal" })).body.allowed;
    expect(await ask(a, b, "!new:x")).toBe(true); // no room recorded yet
    expect(await ask(a, b)).toBe(true); // creating a room: no ID yet
    expect(await ask(a, c)).toBe(false); // creating a room with someone they aren't matched with
    await db.query("UPDATE matches SET room_id = '!cd:x' WHERE id = $1", [cd]);
    expect(await ask(a, b, "!cd:x")).toBe(false); // another match's room
    await db.query("UPDATE matches SET room_id = '!ab:x' WHERE id = $1", [ab]);
    expect(await ask(a, b, "!ab:x")).toBe(true);
    expect(await ask(a, b, "!other:x")).toBe(false);
    expect(await ask(a, b)).toBe(false); // the match has its chat: no new room
    expect(await ask(a, c, "!ab:x")).toBe(false); // not matched
  });

  it("allows a few new rooms per match before its chat is recorded, not an endless stream", async () => {
    const a = await person("Nuha", "female");
    const b = await person("Riyaz", "male");
    await match(a, b);
    const mx = (p: { id: string }) => matrixUserId(p.id, "vindhu.test");
    const ask = async () =>
      (await call("GET", `/internal/may-invite?inviter=${encodeURIComponent(mx(b))}&invitee=${encodeURIComponent(mx(a))}`, undefined, undefined, { authorization: "Bearer internal" })).body.allowed;
    const answers = [];
    for (let i = 0; i < 11; i++) answers.push(await ask());
    expect(answers.slice(0, 10).every(Boolean)).toBe(true);
    expect(answers[10]).toBe(false);
  });

  it("shows profiles and takes favorites only as Discover would", async () => {
    const her = await person("Zara", "female");
    const him = await person("Faisal", "male");
    const other = await person("Saba", "female");
    expect((await call("GET", `/v1/profiles/${other.id}`, her.token)).status).toBe(404); // same gender
    expect((await call("GET", `/v1/profiles/${her.id}`, her.token)).status).toBe(200); // your own
    expect((await call("GET", `/v1/profiles/${him.id}`, her.token)).status).toBe(200);
    expect((await call("PUT", `/v1/favorites/${her.id}`, her.token)).status).toBe(400);
    expect((await call("PUT", `/v1/favorites/${other.id}`, her.token)).status).toBe(404);
    expect((await call("PUT", `/v1/favorites/${him.id}`, her.token)).status).toBe(200);
    const nobody = await signedInWithoutProfile();
    expect((await call("GET", `/v1/profiles/${him.id}`, nobody)).status).toBe(409);
    expect((await call("PUT", `/v1/favorites/${him.id}`, nobody)).status).toBe(409);
  });

  it("keeps trying to delete a match's room until it's gone", async () => {
    const a = await person("Shaha", "female");
    const b = await person("Yoosuf", "male");
    const id = await match(a, b);
    await db.query("UPDATE matches SET room_id = '!gone:x' WHERE id = $1", [id]);
    rooms.set("!gone:x", room());
    expect((await call("DELETE", `/v1/matches/${id}`, a.token)).status).toBe(200);
    expect(deleted).toContain("!gone:x");
    const sweep = (app as unknown as { sweepRoomDeletions: () => Promise<void> }).sweepRoomDeletions;
    // Still there: asked again, later.
    await db.query("UPDATE room_deletions SET next_at = now() - interval '1 second'");
    await sweep();
    expect(deleted.filter((r) => r === "!gone:x")).toHaveLength(2);
    expect((await db.query<{ tries: number }>("SELECT tries FROM room_deletions WHERE room_id = '!gone:x'"))[0].tries).toBe(2);
    // Gone: off the queue.
    rooms.delete("!gone:x");
    await db.query("UPDATE room_deletions SET next_at = now() - interval '1 second'");
    await sweep();
    expect(await db.query("SELECT 1 FROM room_deletions WHERE room_id = '!gone:x'")).toHaveLength(0);
  });

  it("ends every room the two are both still in when they unmatch or block, and retries if that fails", async () => {
    const a = await person("Mariyam", "female");
    const b = await person("Ismail", "male");
    const c = await person("Aminath", "female");
    const mx = (p: { id: string }) => matrixUserId(p.id, "vindhu.test");
    joined.set(mx(a), ["!recorded:x", "!early:x", "!aleft:x"]);
    joined.set(mx(b), ["!recorded:x", "!early:x", "!theirs:x"]); // b's chat with someone else
    joined.set(mx(c), ["!theirs:x"]);
    const id = await match(a, b);
    await db.query("UPDATE matches SET room_id = '!recorded:x' WHERE id = $1", [id]);
    expect((await call("DELETE", `/v1/matches/${id}`, b.token)).status).toBe(200);
    expect(deleted).toEqual(expect.arrayContaining(["!recorded:x", "!early:x"]));
    expect(deleted).not.toContain("!theirs:x");
    expect(deleted).not.toContain("!aleft:x");
    // Looked at once more later, for a join that was under way just then.
    joined.set(mx(a), ["!late:x"]);
    joined.set(mx(b), ["!late:x", "!theirs:x"]);
    const sweep = async () => {
      await db.query("UPDATE pair_cleanups SET next_at = now() - interval '1 second'");
      await (app as unknown as { sweepRoomDeletions: () => Promise<void> }).sweepRoomDeletions();
    };
    await sweep();
    expect(deleted).toContain("!late:x");
    expect(await db.query("SELECT 1 FROM pair_cleanups")).toHaveLength(0);

    // The homeserver is down during a block: the pair stays queued and the sweep finishes it.
    const real = matrix.joinedRooms;
    matrix.joinedRooms = async () => { throw new Error("down"); };
    expect((await call("POST", `/v1/blocks/${c.id}`, b.token)).status).toBe(200);
    expect(deleted).not.toContain("!theirs:x");
    expect(await db.query("SELECT 1 FROM pair_cleanups")).toHaveLength(1);
    matrix.joinedRooms = real;
    await sweep();
    expect(deleted).toContain("!theirs:x");
    expect(await db.query("SELECT 1 FROM pair_cleanups")).toHaveLength(0);
  });

  it("takes back a decline for a few minutes", async () => {
    const a = await person("Undoa", "female");
    const b = await person("Undob", "male");
    await call("POST", `/v1/interests/${a.id}`, b.token);
    const waiting = async () => (await call("GET", "/v1/interests", a.token)).body.interests.length;
    const undo = async () => (await call("DELETE", `/v1/interests/${b.id}/decline`, a.token)).status;
    expect(await undo()).toBe(404); // Nothing declined yet.
    await call("POST", `/v1/interests/${b.id}/decline`, a.token);
    expect(await waiting()).toBe(0);
    expect(await undo()).toBe(200);
    expect(await waiting()).toBe(1);
    expect(await db.query("SELECT 1 FROM hides WHERE user_id = $1", [a.id])).toHaveLength(0);
    // Not once the sender tried to withdraw it.
    await call("POST", `/v1/interests/${b.id}/decline`, a.token);
    expect((await call("DELETE", `/v1/interests/${a.id}`, b.token)).status).toBe(404);
    expect(await undo()).toBe(404);
    await db.query("UPDATE interests SET status = 'pending' WHERE to_user = $1", [a.id]);
    // Only the one who declined can, and only for a while.
    await call("POST", `/v1/interests/${b.id}/decline`, a.token);
    expect((await call("DELETE", `/v1/interests/${a.id}/decline`, b.token)).status).toBe(404);
    await db.query("UPDATE interests SET declined_at = now() - interval '6 minutes' WHERE to_user = $1", [a.id]);
    expect(await undo()).toBe(404);
    // Hiding them again doesn't start the time over.
    await call("POST", `/v1/hides/${b.id}`, a.token);
    expect(await undo()).toBe(404);
    // Neither does blocking and unblocking them.
    await db.query("UPDATE interests SET declined_at = now() WHERE to_user = $1", [a.id]);
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    await call("DELETE", `/v1/blocks/${b.id}`, a.token);
    expect(await undo()).toBe(404);
    expect(await waiting()).toBe(0);
  });

  it("never matches someone who withdrew or blocked at the same moment", async () => {
    for (const how of ["withdraw", "block"]) for (let i = 0; i < 4; i++) {
      const a = await person(`Race${how}a${"wxyz"[i]}`, "female");
      const b = await person(`Race${how}b${"wxyz"[i]}`, "male");
      await call("POST", `/v1/interests/${b.id}`, a.token);
      const turnDown = () => how === "block" ? call("POST", `/v1/blocks/${b.id}`, a.token) : call("DELETE", `/v1/interests/${b.id}`, a.token);
      const answer = () => call("POST", i < 2 ? `/v1/interests/${a.id}` : `/v1/interests/${a.id}/accept`, b.token);
      const [down] = i % 2 ? await Promise.all([turnDown(), answer()]) : (await Promise.all([answer(), turnDown()])).reverse();
      const matches = await db.query("SELECT 1 FROM matches WHERE $1 IN (user_a, user_b)", [a.id]);
      // A withdrawal that came too late says so; a block always wins.
      if (how === "block" || down.status === 200) expect(matches).toHaveLength(0);
    }
  });

  it("takes an id in capitals for the same person", async () => {
    const a = await person("Capsa", "female");
    const b = await person("Capsb", "male");
    await call("POST", `/v1/interests/${b.id.toUpperCase()}`, a.token);
    const [accepted] = await Promise.all([
      call("POST", `/v1/interests/${a.id.toUpperCase()}/accept`, b.token),
      call("POST", `/v1/blocks/${b.id}`, a.token),
    ]);
    expect([200, 404]).toContain(accepted.status);
    expect(await db.query("SELECT 1 FROM matches WHERE $1 IN (user_a, user_b)", [a.id])).toHaveLength(0);
  });

  it("doesn't keep a name shared at the moment of unmatching", async () => {
    for (const first of ["share", "unmatch"]) {
      const a = await person(`Leaves${first}a`, "female", true);
      const b = await person(`Leaves${first}b`, "male");
      const id = await match(a, b);
      const share = () => call("POST", `/v1/matches/${id}/share-name`, a.token);
      const unmatch = () => call("DELETE", `/v1/matches/${id}`, b.token);
      await Promise.all(first === "share" ? [share(), unmatch()] : [unmatch(), share()]);
      expect(await db.query("SELECT 1 FROM name_shares WHERE user_id = $1", [a.id])).toHaveLength(0);
    }
  });

  it("says in favourites who was already asked or matched", async () => {
    const a = await person("Stara", "female");
    const [b, c, d] = [await person("Starb", "male"), await person("Starc", "male"), await person("Stard", "male")];
    for (const p of [b, c, d]) await call("PUT", `/v1/favorites/${p.id}`, a.token);
    await call("POST", `/v1/interests/${b.id}`, a.token);
    await match(a, c);
    const list = (await call("GET", "/v1/favorites", a.token)).body.profiles as { id: string; contact?: string }[];
    const of = (p: { id: string }) => list.find((x) => x.id === p.id)?.contact;
    expect([of(b), of(c), of(d)]).toEqual(["sent", "matched", undefined]);
  });

  it("answers for someone banned as for someone who left", async () => {
    const a = await person("Hawwa", "female");
    const b = await person("Yoosuf", "male");
    const c = await person("Nihad", "male");
    const id = await match(a, b);
    await call("POST", `/v1/interests/${a.id}`, c.token);
    const d = await person("Adam", "male");
    await call("POST", `/v1/interests/${d.id}`, a.token);
    await db.query("UPDATE users SET banned = true WHERE id = ANY($1::uuid[])", [[b.id, c.id, d.id]]);
    for (const [method, url, body] of [
      ["POST", `/v1/matches/${id}/share-name`],
      ["PUT", `/v1/matches/${id}/room`, { roomId: "!a:b" }],
      ["DELETE", `/v1/matches/${id}`],
      ["POST", `/v1/interests/${c.id}/decline`],
      ["DELETE", `/v1/interests/${d.id}`],
    ] as const) {
      expect((await call(method, url, a.token, body)).status, url).toBe(404);
    }
    // Everything is still there if the ban is lifted.
    await db.query("UPDATE users SET banned = false WHERE id = ANY($1::uuid[])", [[b.id, c.id, d.id]]);
    expect((await call("POST", `/v1/interests/${c.id}/decline`, a.token)).status).toBe(200);
    expect((await call("DELETE", `/v1/matches/${id}`, a.token)).status).toBe(200);
  });

  it("doesn't end the new chat of a pair that matched again before a retry", async () => {
    const a = await person("Nashwa", "female");
    const b = await person("Hamid", "male");
    const mx = (p: { id: string }) => matrixUserId(p.id, "vindhu.test");
    const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    await db.query("INSERT INTO pair_cleanups (user_a, user_b, next_at) VALUES ($1, $2, now() - interval '1 second')", [lo, hi]);
    await match(a, b);
    joined.set(mx(a), ["!new:x"]);
    joined.set(mx(b), ["!new:x"]);
    await (app as unknown as { sweepRoomDeletions: () => Promise<void> }).sweepRoomDeletions();
    expect(deleted).not.toContain("!new:x");
    expect(await db.query("SELECT 1 FROM pair_cleanups WHERE user_a = $1", [lo])).toHaveLength(0);
  });

  it("can't re-create a match while a block is being handled, and hides blocked matches", async () => {
    const a = await person("Fathmath", "female");
    const b = await person("Ibrahim", "male");
    await call("POST", `/v1/interests/${b.id}`, a.token); // a likes b, still pending
    await db.query("INSERT INTO blocks (blocker, blocked) VALUES ($1, $2)", [a.id, b.id]); // the block's first step
    expect((await call("POST", `/v1/interests/${a.id}/accept`, b.token)).status).toBe(404);
    // Even a match row left over can't show up for either of them.
    const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    await db.query("INSERT INTO matches (user_a, user_b) VALUES ($1, $2) ON CONFLICT DO NOTHING", [lo, hi]);
    expect((await call("GET", "/v1/matches", a.token)).body.matches).toHaveLength(0);
    expect((await call("GET", "/v1/matches", b.token)).body.matches).toHaveLength(0);
  });
});

describe("sign-in mail limit", () => {
  it("lets existing accounts sign in when new sign-ups have used up the hourly limit", async () => {
    const sent: string[] = [];
    const strict = await buildApp({ db, config: { ...config, devOtp: false }, matrix, mailer: { async send(to) { sent.push(to); } } });
    try {
      await db.query("INSERT INTO users (email) VALUES ('known@hardening.test') ON CONFLICT DO NOTHING");
      await db.query("INSERT INTO email_code_events (email, kind) SELECT 'bot' || g || '@x.test', 'sent' FROM generate_series(1, 300) g");
      const ask = (email: string) =>
        strict.inject({ method: "POST", url: "/v1/auth/email/request", remoteAddress: `10.8.0.${++n % 250}`, payload: { email } });
      // Same answer either way, so it doesn't reveal who has an account; only the account gets mail.
      const stranger = await ask("stranger@hardening.test");
      const known = await ask("known@hardening.test");
      expect([stranger.statusCode, stranger.json()]).toEqual([200, { sent: true }]);
      expect([known.statusCode, known.json()]).toEqual([200, { sent: true }]);
      await new Promise((r) => setTimeout(r, 10));
      expect(sent).toEqual(["known@hardening.test"]);
      // Per-address limits count both the same way too.
      for (let i = 0; i < 4; i++) {
        await db.query("UPDATE email_code_events SET at = at - interval '1 minute' WHERE email NOT LIKE 'bot%'");
        await db.query("UPDATE email_codes SET expires_at = expires_at - interval '1 minute'");
        expect((await ask("stranger@hardening.test")).statusCode).toBe(200);
        expect((await ask("known@hardening.test")).statusCode).toBe(200);
      }
      await db.query("UPDATE email_code_events SET at = at - interval '1 minute' WHERE email NOT LIKE 'bot%'");
        await db.query("UPDATE email_codes SET expires_at = expires_at - interval '1 minute'");
      expect((await ask("stranger@hardening.test")).statusCode).toBe(429);
      expect((await ask("known@hardening.test")).statusCode).toBe(429);
    } finally {
      await strict.close();
      await db.query("DELETE FROM email_code_events");
    }
  });
});

describe("store review account", () => {
  it("only reaches the listed test accounts once REVIEW_CONTACTS is set", async () => {
    const limited = await buildApp({
      db, matrix,
      config: { ...config, reviewEmail: "reviewer@hardening.test", reviewContacts: ["helper@hardening.test", "contact@hardening.test"], hiddenEmails: ["helper@hardening.test"] },
    });
    try {
      const inj = async (method: string, url: string, token?: string, payload?: object) =>
        (await limited.inject({ method: method as "GET", url, remoteAddress: `10.7.0.${++n % 250}`,
          headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload ? { payload } : {}) })).json();
      const signUp = async (local: string, gender: string) => {
        const email = `${local}@hardening.test`;
        const { devCode } = await inj("POST", "/v1/auth/email/request", undefined, { email });
        const { token, userId } = await inj("POST", "/v1/auth/email/verify", undefined, { email, code: devCode });
        await inj("PUT", "/v1/me/profile", token, { displayName: local, gender, birthDate: "1990-01-01", maritalStatus: "never_married" });
        return { token, id: userId as string };
      };
      const reviewer = await signUp("reviewer", "male");
      const helper = await signUp("helper", "female");
      const stranger = await signUp("stranger", "female");
      const contact = await signUp("contact", "female");
      expect((await inj("POST", `/v1/interests/${stranger.id}`, reviewer.token)).status).toBe("sent");
      expect((await inj("GET", "/v1/interests", stranger.token)).interests).toHaveLength(0);
      expect(await db.query("SELECT 1 FROM interests WHERE from_user = $1", [reviewer.id])).toHaveLength(0);
      // It sees everyone, as any member with its profile would. Reports reach only the test accounts.
      const seen = (await inj("GET", "/v1/discover", reviewer.token)).profiles.map((p: { id: string }) => p.id);
      expect(seen).toContain(helper.id);
      expect(seen).toContain(stranger.id);
      const profile = await limited.inject({ method: "GET", url: `/v1/profiles/${stranger.id}`, remoteAddress: "10.7.1.1", headers: { authorization: `Bearer ${reviewer.token}` } });
      expect(profile.statusCode).toBe(200);
      const before = (await db.query("SELECT 1 FROM reports WHERE reported = $1", [stranger.id])).length;
      expect((await inj("POST", "/v1/reports", reviewer.token, { userId: stranger.id, reason: "other" })).reported).toBe(true);
      expect(await db.query("SELECT 1 FROM reports WHERE reported = $1", [stranger.id])).toHaveLength(before);
      // The reviewers' test accounts are never away, however long nobody used them. Anyone else is.
      await db.query("UPDATE profiles SET last_used = CURRENT_DATE - 400 WHERE user_id = ANY($1)", [[helper.id, stranger.id, contact.id, reviewer.id]]);
      const shown = (await inj("GET", "/v1/discover", reviewer.token)).profiles.map((p: { id: string }) => p.id);
      expect(shown).toContain(helper.id);
      expect(shown).toContain(contact.id);
      expect(shown).not.toContain(stranger.id);
      await db.query("UPDATE profiles SET last_used = CURRENT_DATE - 400 WHERE user_id = $1", [reviewer.id]);
      expect((await inj("GET", `/v1/profiles/${reviewer.id}`, helper.token)).id).toBe(reviewer.id);
      await db.query("UPDATE profiles SET last_used = CURRENT_DATE WHERE user_id = $1", [stranger.id]);
      // Hidden names and breaks hold for it like for any member.
      const others = async () => (await inj("GET", "/v1/discover", reviewer.token)).profiles.find((p: { id: string }) => p.id === stranger.id);
      await db.query("UPDATE profiles SET name_hidden = true WHERE user_id = $1", [stranger.id]);
      expect(await others()).toBeDefined();
      expect(JSON.stringify(await others())).not.toContain("stranger");
      expect(JSON.stringify(await inj("GET", `/v1/profiles/${stranger.id}`, reviewer.token))).not.toContain("stranger");
      await inj("PUT", "/v1/me/break", stranger.token, { paused: true });
      expect(await others()).toBeUndefined();
      await inj("PUT", "/v1/me/break", stranger.token, { paused: false });
      await db.query("UPDATE profiles SET name_hidden = false WHERE user_id = $1", [stranger.id]);
      // Favorites are its own list: nobody hears of them.
      const fav = await limited.inject({ method: "PUT", url: `/v1/favorites/${stranger.id}`, remoteAddress: "10.7.1.2", headers: { authorization: `Bearer ${reviewer.token}` } });
      expect(fav.statusCode).toBe(200);
      expect((await inj("GET", "/v1/favorites", reviewer.token)).profiles.map((p: { id: string }) => p.id)).toContain(stranger.id);
      // Blocking works on anyone it sees, and can be taken back.
      expect((await inj("POST", `/v1/blocks/${stranger.id}`, reviewer.token)).blocked).toBe(true);
      expect((await inj("GET", "/v1/discover", reviewer.token)).profiles.map((p: { id: string }) => p.id)).not.toContain(stranger.id);
      expect((await inj("GET", "/v1/blocks", reviewer.token)).blocked.map((b: { id: string }) => b.id)).toEqual([stranger.id]);
      // She doesn't notice.
      expect((await inj("POST", `/v1/interests/${reviewer.id}`, stranger.token)).status).toBe("sent");
      await inj("DELETE", `/v1/blocks/${stranger.id}`, reviewer.token);
      expect((await inj("GET", "/v1/discover", reviewer.token)).profiles.map((p: { id: string }) => p.id)).toContain(stranger.id);
      // The other way round nothing changes: members don't see it. Accepting and incoming interests stay limited.
      expect((await inj("GET", "/v1/discover", stranger.token)).profiles.map((p: { id: string }) => p.id)).not.toContain(reviewer.id);
      expect((await inj("POST", `/v1/interests/${reviewer.id}`, stranger.token)).status).toBe("sent");
      expect((await inj("GET", "/v1/interests", reviewer.token)).interests).toHaveLength(0);
      await db.query("INSERT INTO interests (from_user, to_user, status) VALUES ($1, $2, 'pending') ON CONFLICT DO NOTHING", [stranger.id, reviewer.id]);
      const acc = await limited.inject({ method: "POST", url: `/v1/interests/${stranger.id}/accept`, remoteAddress: "10.7.1.3", headers: { authorization: `Bearer ${reviewer.token}` } });
      expect(acc.statusCode).toBe(404);
      const no = await limited.inject({ method: "POST", url: `/v1/interests/${stranger.id}/decline`, remoteAddress: "10.7.1.4", headers: { authorization: `Bearer ${reviewer.token}` } });
      expect(no.statusCode).toBe(404);
      // On a break she's out of its reach like anyone's, and a block of its own leaves nothing of her behind.
      await db.query("DELETE FROM interests WHERE from_user = $1", [stranger.id]);
      await inj("PUT", "/v1/me/break", stranger.token, { paused: true });
      expect((await inj("POST", `/v1/interests/${stranger.id}`, reviewer.token)).error).toBe("not_found");
      await inj("PUT", "/v1/me/break", stranger.token, { paused: false });
      await inj("POST", `/v1/blocks/${stranger.id}`, reviewer.token);
      expect((await inj("DELETE", "/v1/me", stranger.token)).deleted).toBe(true);
      expect(await db.query("SELECT 1 FROM left_blocks WHERE blocker = $1", [reviewer.id])).toHaveLength(0);
      // Real users still see each other as usual.
      expect((await inj("GET", "/v1/discover", helper.token)).profiles.length).toBeGreaterThan(0);
      expect((await inj("POST", `/v1/interests/${helper.id}`, reviewer.token)).status).toBe("sent");
      expect((await inj("POST", `/v1/interests/${reviewer.id}`, helper.token)).status).toBe("matched");
    } finally {
      await limited.close();
    }
  });
});

describe("blocking", () => {
  it("answers the same for an account that doesn't exist", async () => {
    const p = await person("Shaira", "female");
    expect((await call("POST", "/v1/blocks/00000000-0000-4000-8000-000000000000", p.token)).status).toBe(200);
  });
});

describe("account deletion", () => {
  it("keeps the account (and says so) when the chat account can't be erased", async () => {
    const p = await person("Raniya", "female");
    const real = matrix.deactivateUser;
    matrix.deactivateUser = async () => { throw new Error("down"); };
    try {
      expect((await call("DELETE", "/v1/me", p.token)).status).toBe(503);
      expect(await db.query("SELECT 1 FROM users WHERE id = $1", [p.id])).toHaveLength(1);
    } finally {
      matrix.deactivateUser = real;
    }
    expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
    expect(await db.query("SELECT 1 FROM users WHERE id = $1", [p.id])).toHaveLength(0);
  });
});

describe("account deletion and chats", () => {
  it("deletes the chats too, but only once the account is really going", async () => {
    const a = await person("Leavera", "female");
    const b = await person("Leaverb", "male");
    const mx = (p: { id: string }) => matrixUserId(p.id, config.matrix.serverName);
    const id = await match(a, b);
    await db.query("UPDATE matches SET room_id = '!leftpair:x' WHERE id = $1", [id]);
    joined.set(mx(a), ["!leftpair:x", "!leftextra:x"]);
    joined.set(mx(b), ["!leftpair:x", "!leftextra:x", "!leftother:x"]);
    const real = { off: matrix.deactivateUser, del: matrix.deleteRoom };
    matrix.deactivateUser = async () => { throw new Error("down"); };
    try {
      expect((await call("DELETE", "/v1/me", a.token)).status).toBe(503);
      expect(deleted).not.toContain("!leftpair:x");
      expect(await db.query("SELECT 1 FROM room_deletions WHERE room_id = '!leftpair:x'")).toHaveLength(0);
      matrix.deactivateUser = async (mxid) => void joined.delete(mxid); // As on Synapse: it leaves its rooms.
      expect((await call("DELETE", "/v1/me", a.token)).status).toBe(200);
      expect(deleted).toEqual(expect.arrayContaining(["!leftpair:x", "!leftextra:x"]));
      expect(deleted).not.toContain("!leftother:x");
      expect(await db.query("SELECT 1 FROM room_deletions WHERE room_id IN ('!leftpair:x', '!leftextra:x')")).toHaveLength(2);

      // The room delete fails: the account still goes, and the room stays queued.
      const c = await person("Leaverc", "female");
      joined.set(mx(c), ["!leftstuck:x"]);
      matrix.deleteRoom = async () => { throw new Error("down"); };
      expect((await call("DELETE", "/v1/me", c.token)).status).toBe(200);
      expect(await db.query("SELECT 1 FROM room_deletions WHERE room_id = '!leftstuck:x'")).toHaveLength(1);
    } finally {
      matrix.deactivateUser = real.off;
      matrix.deleteRoom = real.del;
      joined.clear();
    }
  });
});

describe("one Proton inbox", () => {
  it("is one account in every spelling, and older accounts get the new key", async () => {
    const signIn = async (email: string) => {
      const req = await call("POST", "/v1/auth/email/request", undefined, { email });
      return call("POST", "/v1/auth/email/verify", undefined, { email, code: req.body.devCode });
    };
    const [old] = await db.query<{ id: string }>(
      "INSERT INTO users (email, email_key) VALUES ('old.name@proton.me', 'old.name@proton.me') RETURNING id",
    );
    await db.query("INSERT INTO users (email, email_key) VALUES ('dot.ted@outlook.com', 'dot.ted@outlook.com')");
    await migrate(db);
    expect((await signIn("old-name@proton.me")).body.userId).toBe(old.id);
    expect((await signIn("oldname+x@proton.me")).body.userId).toBe(old.id);
    expect(await db.query("SELECT 1 FROM users WHERE email_key = 'dot.ted@outlook.com'")).toHaveLength(1);
    // A ban holds for every spelling; the same name at another Proton domain is its own account.
    await db.query("UPDATE users SET banned = true WHERE id = $1", [old.id]);
    expect((await signIn("o.l.d_name@proton.me")).status).toBe(403);
    expect((await signIn("oldname@pm.me")).body.userId).not.toBe(old.id);
  });
});

describe("sign-in codes", () => {
  it("sends one code when two requests for an address arrive at once", async () => {
    const sent: string[] = [];
    const strict = await buildApp({ db, config: { ...config, devOtp: false }, matrix, mailer: { async send(to) { sent.push(to); } } });
    try {
      const ask = () => strict.inject({ method: "POST", url: "/v1/auth/email/request", remoteAddress: `10.6.0.${++n % 250}`, payload: { email: "twice@hardening.test" } });
      const codes = (await Promise.all([ask(), ask(), ask()])).map((r) => r.statusCode).sort();
      expect(codes).toEqual([200, 429, 429]);
      expect(sent).toEqual(["twice@hardening.test"]);
    } finally {
      await strict.close();
      await db.query("DELETE FROM email_code_events");
    }
  });

  it("doesn't count skipped emails against the hourly mail limit", async () => {
    const strict = await buildApp({ db, config: { ...config, devOtp: false }, matrix, mailer: { async send() {} } });
    try {
      await db.query("INSERT INTO email_code_events (email, kind) SELECT 'bot' || g || '@x.test', 'sent' FROM generate_series(1, 300) g");
      await strict.inject({ method: "POST", url: "/v1/auth/email/request", remoteAddress: "10.6.1.1", payload: { email: "nobody@hardening.test" } });
      const [k] = await db.query<{ kind: string }>("SELECT kind FROM email_code_events WHERE email = 'nobody@hardening.test'");
      expect(k.kind).toBe("suppressed");
    } finally {
      await strict.close();
      await db.query("DELETE FROM email_code_events");
    }
  });
});

describe("moving to another phone", () => {
  it("ends every earlier sign-in, and keeps the new phone's", async () => {
    const p = await person("Mizna", "female");
    const now = Math.floor(Date.now() / 1000);
    const oldPhone = app.jwt.sign({ sub: p.id, iat: now - 300 } as { sub: string });
    const newPhone = app.jwt.sign({ sub: p.id, iat: now - 5 } as { sub: string });
    expect((await call("GET", "/v1/me", oldPhone)).status).toBe(200);
    await db.query("UPDATE users SET matrix_claimed = true WHERE id = $1", [p.id]);
    const real = matrix.setPassword;
    matrix.setPassword = async () => "reset";
    try {
      expect((await call("POST", "/v1/me/matrix-credentials", newPhone, { reset: true })).status).toBe(200);
      // The old phone can't slip in before the new one has claimed the chat account, or do anything else.
      expect((await call("POST", "/v1/me/matrix-credentials", oldPhone)).status).toBe(401);
      expect((await call("GET", "/v1/me", oldPhone)).status).toBe(401);
      expect((await call("DELETE", "/v1/me", oldPhone)).status).toBe(401);
      // The new phone carries on: it claims the account, or asks again if setting up chat failed.
      expect((await call("POST", "/v1/me/matrix-credentials", newPhone)).status).toBe(200);
      expect((await call("POST", "/v1/me/matrix-claimed", newPhone)).status).toBe(200);
      expect((await call("GET", "/v1/me", newPhone)).status).toBe(200);
    } finally {
      matrix.setPassword = real;
    }
  });
});

describe("a chat setup that was never finished", () => {
  const sign = (id: string, age: number) => app.jwt.sign({ sub: id, iat: Math.floor(Date.now() / 1000) - age } as { sub: string });
  const setUp = async (token: string, reset = false) => {
    const r = await call("POST", "/v1/me/matrix-credentials", token, { reset });
    return `${r.status} ${r.body.error ?? "ok"}`;
  };

  it("can be tried again by the sign-in that started it, however long ago that was", async () => {
    const p = await person("Shaira", "female");
    const phone = sign(p.id, 86400);
    expect(await setUp(phone)).toBe("200 ok");
    expect(await setUp(phone)).toBe("200 ok");
    expect((await call("POST", "/v1/me/matrix-claimed", phone)).status).toBe(200);
    expect(await setUp(phone)).toBe("409 chat_already_set_up");
  });

  it("doesn't keep an older sign-in working after the owner moves chat to a new phone", async () => {
    const p = await person("Raufa", "female");
    const thief = sign(p.id, 3600);
    const owner = sign(p.id, 5);
    // The thief sets chat up and never says so.
    expect(await setUp(thief)).toBe("200 ok");
    expect(await setUp(owner)).toBe("409 chat_already_set_up");
    expect(await setUp(owner, true)).toBe("200 ok");
    expect((await call("GET", "/v1/me", thief)).status).toBe(401);
    expect((await call("GET", "/v1/me", owner)).status).toBe(200);
  });

  it("needs a fresh sign-in to try a move again", async () => {
    const p = await person("Sidqee", "male");
    await db.query("UPDATE users SET matrix_claimed = true WHERE id = $1", [p.id]);
    const thief = sign(p.id, 5);
    expect(await setUp(thief, true)).toBe("200 ok");
    expect(await setUp(thief)).toBe("200 ok");
    // The same sign-in an hour later.
    const later = sign(p.id, 3600);
    const { iat } = app.jwt.decode<{ iat: number }>(later)!;
    await db.query("UPDATE users SET matrix_setup_iat = $2, tokens_valid_after = NULL WHERE id = $1", [p.id, iat]);
    expect(await setUp(later)).toBe("403 fresh_sign_in_required");
    expect(await setUp(later, true)).toBe("403 fresh_sign_in_required");
  });

  it("lets two sign-ins take over chat only one after the other", async () => {
    const p = await person("Nashfa", "female");
    const [thief, owner] = [sign(p.id, 60), sign(p.id, 5)];
    const real = matrix.setPassword;
    const given: string[] = [];
    let slow = true;
    let started = () => {};
    let letGo = () => {};
    const ownerStarted = new Promise<void>((r) => (started = r));
    const hold = new Promise<void>((r) => (letGo = r));
    matrix.setPassword = async (_user: string, password: string) => {
      if (slow) {
        slow = false;
        started();
        await hold;
      }
      given.push(password);
      return "reset" as const;
    };
    try {
      const first = call("POST", "/v1/me/matrix-credentials", owner, { reset: true });
      await ownerStarted;
      // Sent while the owner's is still being worked on, so the thief's sign-in still counts.
      const second = call("POST", "/v1/me/matrix-credentials", thief, { reset: true });
      await new Promise((r) => setTimeout(r, 100));
      letGo();
      const mine = await first;
      expect(mine.status).toBe(200);
      expect((await second).status).toBe(401);
      expect(given).toEqual([mine.body.password]);
    } finally {
      matrix.setPassword = real;
    }
  });

  it("doesn't leave a chat account behind when the account is deleted meanwhile", async () => {
    const p = await person("Zeyna", "female");
    const real = { set: matrix.setPassword, off: matrix.deactivateUser };
    const accounts = new Set<string>();
    let started = () => {};
    let letGo = () => {};
    const setupStarted = new Promise<void>((r) => (started = r));
    const hold = new Promise<void>((r) => (letGo = r));
    matrix.setPassword = async (localpart: string) => {
      started();
      await hold;
      accounts.add(`@${localpart}:${config.matrix.serverName}`);
      return "created" as const;
    };
    matrix.deactivateUser = async (mxid: string) => void accounts.delete(mxid);
    try {
      const setup = call("POST", "/v1/me/matrix-credentials", p.token);
      await setupStarted;
      const removal = call("DELETE", "/v1/me", p.token);
      await new Promise((r) => setTimeout(r, 100));
      letGo();
      expect((await setup).status).toBe(200);
      expect((await removal).status).toBe(200);
      expect([...accounts]).toEqual([]);
    } finally {
      matrix.setPassword = real.set;
      matrix.deactivateUser = real.off;
    }
  });

  it("can only be finished by the sign-in that started it", async () => {
    const p = await person("Ihusana", "female");
    const phone = sign(p.id, 60);
    expect(await setUp(phone)).toBe("200 ok");
    expect((await call("POST", "/v1/me/matrix-claimed", sign(p.id, 5))).status).toBe(409);
    expect((await call("POST", "/v1/me/matrix-claimed", phone)).status).toBe(200);
  });

  it("ends older sign-ins when a newer one sets up chat first", async () => {
    const p = await person("Lamha", "female");
    const old = sign(p.id, 3600);
    const phone = sign(p.id, 5);
    expect(await setUp(phone)).toBe("200 ok");
    expect((await call("GET", "/v1/me", old)).status).toBe(401);
    expect((await call("GET", "/v1/me", phone)).status).toBe(200);
  });
});

describe("per-account limits", () => {
  it("count the account however the authorization header is written", async () => {
    const p = await person("Looth", "male");
    const spellings = [`Bearer ${p.token}`, `bearer ${p.token}`, `BEARER ${p.token}`, `bearer\tx ${p.token}`];
    // 30 interests a day per account, whatever address they come from.
    const codes: number[] = [];
    for (let i = 0; i < 40; i++) {
      codes.push((await call("POST", `/v1/interests/00000000-0000-4000-8000-0000000000${10 + i}`, undefined, undefined, { authorization: spellings[i % 4]! })).status);
    }
    expect(codes.filter((c) => c === 429)).toHaveLength(10);
  });

  it("can't be used up with a sign-in that no longer works", async () => {
    const p = await person("Shiuna", "female");
    const now = Math.floor(Date.now() / 1000);
    const lostPhone = app.jwt.sign({ sub: p.id, iat: now - 300 } as { sub: string });
    await db.query("UPDATE users SET tokens_valid_after = now() - interval '1 minute' WHERE id = $1", [p.id]);
    const url = "/v1/interests/00000000-0000-4000-8000-000000000099";
    for (let i = 0; i < 40; i++) expect((await call("POST", url, lostPhone)).status).toBe(401);
    expect((await call("POST", url, p.token)).status).not.toBe(429);
  });
});

describe("one IP address", () => {
  it("can't lock someone else out of signing in", async () => {
    const pg = pgDb(new PGlite());
    await migrate(pg);
    // Answers after a moment, like a real database, so requests sent at once do overlap.
    const mailDb: Db = { ...pg, async query(sql, params) { await new Promise((r) => setTimeout(r, 5)); return pg.query(sql, params); } };
    const codes: string[] = [];
    const mailApp = await buildApp({
      db: mailDb, config: { ...config, devOtp: false }, matrix,
      mailer: { async send(_to, subject) { codes.push(subject.match(/\d{6}/)![0]); } },
    });
    const email = "target@example.com";
    const post = async (step: string, remoteAddress: string, body: object = {}) =>
      (await mailApp.inject({ method: "POST", url: `/v1/auth/email/${step}`, payload: { email, ...body }, remoteAddress })).statusCode;
    // As if half a minute had passed, so only the hourly limits count.
    const later = async () => {
      await mailDb.query("UPDATE email_code_events SET at = at - interval '31 seconds'");
      await mailDb.query("UPDATE email_codes SET expires_at = expires_at - interval '31 seconds'");
    };
    const wrong = () => ({ code: codes.at(-1) === "000000" ? "111111" : "000000" });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(await post("request", "10.7.0.1"));
      await later();
    }
    expect(statuses).toEqual([200, 200, 200, 200, 429]);
    for (let i = 0; i < 4; i++) expect(await post("verify", "10.7.0.1", wrong())).toBe(401);
    expect(await post("verify", "10.7.0.1", wrong())).toBe(429);
    // Which leaves the owner a try with the code they have.
    expect(await mailDb.query("SELECT attempts FROM email_codes")).toEqual([{ attempts: 4 }]);
    // Nor with the last guesses sent all at once.
    await mailDb.query("DELETE FROM email_code_events");
    await later();
    expect(await post("request", "10.7.0.3")).toBe(200);
    for (let i = 0; i < 3; i++) expect(await post("verify", "10.7.0.3", wrong())).toBe(401);
    await later();
    expect(await post("request", "10.7.0.3")).toBe(200);
    await Promise.all(Array.from({ length: 5 }, () => post("verify", "10.7.0.3", wrong())));
    const [{ fails }] = await mailDb.query<{ fails: number }>("SELECT count(*)::int AS fails FROM email_code_events WHERE kind = 'failed'");
    expect(fails).toBe(4);
    await later();
    // The owner, from their own connection, still gets a code and signs in.
    expect(await post("request", "10.7.0.2")).toBe(200);
    expect(await post("verify", "10.7.0.2", { code: codes.at(-1) })).toBe(200);
    await mailApp.close();
    await mailDb.close();
  });
});

describe("trying codes nobody asked for", () => {
  it("doesn't show whether someone is signing in", async () => {
    const mailDb = pgDb(new PGlite());
    await migrate(mailDb);
    const codes: string[] = [];
    const mailApp = await buildApp({
      db: mailDb, config: { ...config, devOtp: false }, matrix,
      mailer: { async send(_to, subject) { codes.push(subject.match(/\d{6}/)![0]); } },
    });
    const post = async (step: string, email: string, remoteAddress: string, body: object = {}) => {
      const r = await mailApp.inject({ method: "POST", url: `/v1/auth/email/${step}`, payload: { email, ...body }, remoteAddress });
      return `${r.statusCode} ${r.json().error ?? "ok"}`;
    };
    const tries = async (email: string, code: string, ip: string) => {
      const out: string[] = [];
      for (let i = 0; i < 6; i++) out.push(await post("verify", email, ip, { code }));
      return out;
    };
    await post("request", "busy@example.com", "10.8.0.1");
    const wrong = codes[0] === "000000" ? "111111" : "000000";
    const busy = await tries("busy@example.com", wrong, "10.8.0.2");
    expect(busy).toEqual([...Array(4).fill("401 invalid_code"), "429 too_many_attempts", "429 too_many_attempts"]);
    expect(await tries("quiet@example.com", wrong, "10.8.0.3")).toEqual(busy);
    // Nor once the code has run out.
    await post("request", "late@example.com", "10.8.0.4");
    await mailDb.query("UPDATE email_codes SET expires_at = now() - interval '1 minute'");
    expect(await tries("late@example.com", codes[1] === "000000" ? "111111" : "000000", "10.8.0.5")).toEqual(busy);
    // Whoever has the code is told.
    expect(await post("verify", "late@example.com", "10.8.0.6", { code: codes[1] })).toBe("401 code_expired");
    await mailApp.close();
    await mailDb.close();
  });
});

describe("the ceiling for emails past the mail limit", () => {
  it("frees no places while the hour lasts", async () => {
    const mailDb = pgDb(new PGlite());
    await migrate(mailDb);
    const sent: string[] = [];
    const mailApp = await buildApp({ db: mailDb, config: { ...config, devOtp: false }, matrix, mailer: { async send(to) { sent.push(to); } } });
    await mailDb.query("INSERT INTO users (email) VALUES ('m1@example.com'), ('m2@example.com')");
    await mailDb.query("INSERT INTO email_code_events (email, kind) SELECT 'f' || g || '@example.com', 'sent' FROM generate_series(1, 300) g");
    const ask = async (email: string, ip: string) => {
      await mailApp.inject({ method: "POST", url: "/v1/auth/email/request", payload: { email }, remoteAddress: ip });
      await new Promise((r) => setTimeout(r, 20));
    };
    // Sent last hour: not counted against this hour's ceiling, however recent.
    await mailDb.query(
      "INSERT INTO email_code_events (email, kind, at) SELECT 'g' || g || '@example.com', 'sent_over_cap', date_trunc('hour', now()) - interval '1 second' FROM generate_series(1, 300) g",
    );
    await ask("m1@example.com", "10.8.0.1");
    expect(sent).toEqual(["m1@example.com"]);
    // Sent this hour: they fill it.
    await mailDb.query("INSERT INTO email_code_events (email, kind) SELECT 'h' || g || '@example.com', 'sent_over_cap' FROM generate_series(1, 300) g");
    await ask("m2@example.com", "10.8.0.2");
    expect(sent).toEqual(["m1@example.com"]);
    await mailApp.close();
    await mailDb.close();
  });
});

describe("the old chat admin account", () => {
  it("is tried again when taking its rights fails", async () => {
    let up = false;
    const changed: unknown[] = [];
    let tokens = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d)).on("end", () => {
        const send = (code: number, o: unknown) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(o));
        if (req.url!.endsWith("/register")) return req.method === "GET" ? send(200, { nonce: "n" }) : send(400, { errcode: "M_USER_IN_USE" });
        if (req.url!.endsWith("/login")) return send(200, { access_token: `t${++tokens}` });
        if (decodeURIComponent(req.url!).includes("@vindhu-admin:")) {
          if (!up) return send(503, {});
          if (req.method === "PUT") changed.push(JSON.parse(body));
          return send(200, { admin: true });
        }
        return send(200, { joined_rooms: [] });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const admin = new SynapseAdmin({ ...config.matrix, internalUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
      await admin.joinedRooms("@a:vindhu.test");
      await new Promise((r) => setTimeout(r, 50));
      up = true;
      await admin.joinedRooms("@a:vindhu.test");
      await new Promise((r) => setTimeout(r, 50));
      expect(changed).toEqual([{ admin: false }]);
      expect(tokens).toBe(1);
    } finally {
      server.close();
    }
  });
});

describe("not for me, declined and unblocked", () => {
  const discover = async (t: string) => ((await call("GET", "/v1/discover?limit=50", t)).body.profiles as { id: string }[]).map((p) => p.id);

  it("leaves hidden and declined people out of Discover for 90 days", async () => {
    const a = await person("Zeena", "female");
    const b = await person("Yoosuf", "male");
    const c = await person("Waheed", "male");
    expect(await discover(a.token)).toEqual(expect.arrayContaining([b.id, c.id]));
    expect((await call("POST", `/v1/hides/${b.id}`, a.token)).body).toEqual({ hidden: true });
    await call("POST", `/v1/interests/${a.id}`, c.token);
    expect((await call("POST", `/v1/interests/${c.id}/decline`, a.token)).status).toBe(200);
    const now = await discover(a.token);
    expect(now).not.toContain(b.id);
    expect(now).not.toContain(c.id);
    // They aren't told, and still see her.
    expect(await discover(b.token)).toContain(a.id);
    expect((await call("DELETE", `/v1/hides/${b.id}`, a.token)).body).toEqual({ hidden: false });
    expect(await discover(a.token)).toContain(b.id);
    await db.query("UPDATE hides SET created_at = now() - interval '91 days' WHERE user_id = $1", [a.id]);
    expect(await discover(a.token)).toContain(c.id);
  });

  it("answers the same for an account that doesn't exist, and refuses hiding yourself", async () => {
    const a = await person("Vaheeda", "female");
    expect((await call("POST", "/v1/hides/00000000-0000-4000-8000-000000000000", a.token)).body).toEqual({ hidden: true });
    expect((await call("POST", `/v1/hides/${a.id}`, a.token)).status).toBe(400);
    expect((await call("POST", `/v1/hides/${a.id}`)).status).toBe(401);
  });

  it("lists only my own blocks and lets me take them back", async () => {
    const a = await person("Ulfa", "female");
    const b = await person("Thoha", "male", true);
    await match(a, b);
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    expect((await call("GET", "/v1/blocks", a.token)).body.blocked).toEqual([{ id: b.id, displayName: "Anonymous", art: null, artHue: null }]);
    // The blocked person can't see the block or lift it.
    expect((await call("GET", "/v1/blocks", b.token)).body.blocked).toEqual([]);
    await call("DELETE", `/v1/blocks/${a.id}`, b.token);
    expect(await discover(b.token)).not.toContain(a.id);
    expect((await call("DELETE", `/v1/blocks/${b.id}`, a.token)).body).toEqual({ blocked: false });
    expect(await discover(a.token)).toContain(b.id);
    expect(await discover(b.token)).toContain(a.id);
    // The match is gone for good.
    expect((await call("GET", "/v1/matches", a.token)).body.matches).toEqual([]);
  });

  it("keeps a shared name in the list of blocked people", async () => {
    const a = await person("Shaira", "female");
    const b = await person("Naseem", "male", true);
    await match(a, b);
    const m = (await call("GET", "/v1/matches", b.token)).body.matches[0];
    await call("POST", `/v1/matches/${m.id}/share-name`, b.token);
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    expect((await call("GET", "/v1/blocks", a.token)).body.blocked).toMatchObject([{ id: b.id, displayName: "Naseem" }]);
  });

  it("shows a blocked person as they were then, not their profile now", async () => {
    const a = await person("Zeena", "female");
    const b = await person("Waheed", "male");
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    // Blocking back must not become a way to keep looking at someone who doesn't want to be seen.
    await call("POST", `/v1/blocks/${a.id}`, b.token);
    await db.query("UPDATE profiles SET display_name = 'Newname', about = 'private' WHERE user_id = $1", [a.id]);
    expect((await call("GET", "/v1/blocks", b.token)).body).toEqual({ blocked: [] });
    expect((await call("GET", "/v1/blocks", a.token)).body).toEqual({ blocked: [{ id: b.id, displayName: "Waheed", art: null, artHue: null }] });
    // Nor blocking again, once the first block is known.
    await call("DELETE", `/v1/blocks/${a.id}`, b.token);
    await call("POST", `/v1/blocks/${a.id}`, b.token);
    expect((await call("GET", "/v1/blocks", b.token)).body).toEqual({ blocked: [] });
  });

  it("doesn't list someone whose profile was never in reach", async () => {
    const a = await person("Rauha", "female");
    const same = await person("Mizna", "female");
    await call("POST", `/v1/blocks/${same.id}`, a.token);
    expect((await call("GET", "/v1/blocks", a.token)).body).toEqual({ blocked: [] });
  });

  it("doesn't let someone who was declined ask again by blocking and unblocking", async () => {
    const a = await person("Saeeda", "female");
    const b = await person("Rasheed", "male");
    await call("POST", `/v1/interests/${a.id}`, b.token);
    await call("POST", `/v1/interests/${b.id}/decline`, a.token);
    await call("POST", `/v1/blocks/${a.id}`, b.token);
    await call("DELETE", `/v1/blocks/${a.id}`, b.token);
    expect((await call("POST", `/v1/interests/${a.id}`, b.token)).status).toBe(200);
    expect((await call("GET", "/v1/interests?box=received", a.token)).body.interests).toEqual([]);
  });
});

describe("deleting an account and signing up again", () => {
  const names = async (token: string) => (await call("GET", "/v1/discover?limit=50", token)).body.profiles.map((p: { displayName: string }) => p.displayName);

  it("doesn't get someone past a block, as often as they try", async () => {
    const a = await person("Wafa", "female");
    const other = await person("Lubna", "female");
    let b = await person("Nazim", "male");
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    for (let i = 0; i < 2; i++) {
      expect((await call("DELETE", "/v1/me", b.token)).status).toBe(200);
      expect((await call("GET", "/v1/blocks", a.token)).body).toEqual({ blocked: [] });
      // Nothing that says who they were is kept.
      const kept = await db.query<Record<string, unknown>>("SELECT * FROM left_blocks WHERE blocker = $1", [a.id]);
      expect(kept).toHaveLength(1);
      expect(Object.keys(kept[0]).sort()).toEqual(["blocker", "created_at", "given_to", "left_card", "left_hash", "listed"]);
      expect(kept[0].left_card).toBeNull(); // No ID card was checked.
      expect(kept[0].left_hash).toMatch(/^[0-9a-f]{64}$/);
      const before = b.id;
      b = await person("Nazim", "male");
      expect(b.id).not.toBe(before);
      expect(await db.query("SELECT 1 FROM left_blocks WHERE blocker = $1", [a.id])).toHaveLength(0);
      expect(await names(a.token)).not.toContain("Nazim");
      expect(await names(b.token)).not.toContain("Wafa");
      expect((await call("POST", `/v1/interests/${a.id}`, b.token)).status).toBe(404);
      expect((await call("GET", `/v1/profiles/${a.id}`, b.token)).status).toBe(404);
    }
    // Everyone else sees them as a new person.
    expect(await names(other.token)).toContain("Nazim");
    // Nor is the blocker told that they came back, or which account is theirs now.
    expect((await call("GET", "/v1/blocks", a.token)).body).toEqual({ blocked: [] });
  });

  describe("for 7 days", () => {
    const evidence = [{ sender: "them", body: "send me money", timestamp: 1 }];
    const report = (from: { token: string }, id: string) => call("POST", "/v1/reports", from.token, { userId: id, reason: "scam", evidence });
    const reports = (from: { id: string }) => db.query("SELECT reported, matched, evidence, left_hash IS NOT NULL AS waits FROM reports WHERE reporter = $1 ORDER BY created_at", [from.id]);
    const kept = () => db.query<Record<string, unknown>>("SELECT * FROM left_people");
    type Someone = { token: string; id: string };
    const opens = async (who: { token: string }, whom: { id: string }) => (await call("GET", `/v1/profiles/${whom.id}`, who.token)).status === 200;
    const sweep = () => (app as unknown as { sweepRoomDeletions: () => Promise<void> }).sweepRoomDeletions();
    beforeEach(() => db.exec("DELETE FROM left_people; DELETE FROM withdrawn_interests"));

    it("doesn't keep them from being reported or blocked, before they're back", async () => {
      const a = await person("Abida", "female");
      const stranger = await person("Shifa", "female");
      let b = await person("Runner", "male");
      await match(a, b);
      const old = b.id;
      await call("DELETE", "/v1/me", b.token);
      const [row, ...more] = await kept();
      expect(more).toEqual([]);
      expect(row).toMatchObject({ left_id: old, user_id: a.id, left_card: null, back_as: null, matched: true, declined: false, hidden_at: null });
      expect((await report(a, old)).body).toEqual({ reported: true });
      expect((await call("POST", `/v1/blocks/${old}`, a.token)).body).toEqual({ blocked: true });
      expect(await reports(a)).toEqual([{ reported: null, matched: true, evidence, waits: true }]);
      expect((await call("GET", "/v1/blocks", a.token)).body).toEqual({ blocked: [] });
      // Someone who had nothing to do with them gets the same answers, and nothing is kept.
      expect((await report(stranger, old)).body).toEqual({ reported: true });
      expect((await call("POST", `/v1/blocks/${old}`, stranger.token)).body).toEqual({ blocked: true });
      expect(await reports(stranger)).toEqual([]);
      expect(await db.query("SELECT 1 FROM left_blocks WHERE blocker = $1", [stranger.id])).toEqual([]);

      b = await person("Runner", "male");
      expect(await opens(b, a)).toBe(false);
      expect(await opens(b, stranger)).toBe(true);
      expect(await reports(a)).toEqual([{ reported: b.id, matched: true, evidence, waits: false }]);
      expect((await call("GET", "/v1/blocks", a.token)).body).toEqual({ blocked: [] });
    });

    it("isn't a way to find the new account of someone who was only hidden", async () => {
      const a = await person("Adhiya", "female");
      const b = await person("Stranger", "male");
      await call("POST", `/v1/hides/${b.id}`, a.token);
      await call("DELETE", "/v1/me", b.token);
      const back = await person("Stranger", "male");
      expect((await report(a, b.id)).body).toEqual({ reported: true });
      expect((await call("POST", `/v1/blocks/${b.id}`, a.token)).body).toEqual({ blocked: true });
      expect(await opens(a, back)).toBe(true);
      // Nor by who stays hidden: only a no to someone they had something to do with lasts.
      expect(await names(a.token)).toContain("Stranger");
      expect(await reports(a)).toEqual([]);
      expect(await db.query("SELECT 1 FROM left_blocks WHERE blocker = $1", [a.id])).toEqual([]);
    });

    it("nor once they're back, even if the two matched again", async () => {
      const a = await person("Afiya", "female");
      let b = await person("Twice", "male");
      await match(a, b);
      const old = b.id;
      await call("DELETE", "/v1/me", b.token);
      b = await person("Twice", "male");
      await match(a, b);
      await report(a, old);
      expect(await reports(a)).toEqual([{ reported: b.id, matched: true, evidence, waits: false }]);
      await call("POST", `/v1/blocks/${old}`, a.token);
      expect(await opens(b, a)).toBe(false);
      expect((await call("GET", "/v1/matches", b.token)).body.matches).toEqual([]);
      expect((await call("GET", "/v1/blocks", a.token)).body).toEqual({ blocked: [] });
      // Their own old account is nobody they can report or block.
      expect((await report(b, old)).body).toEqual({ reported: true });
      await call("POST", `/v1/blocks/${old}`, b.token);
      expect(await reports(b)).toEqual([]);
      // Gone again before the report: it waits for the next time.
      await call("DELETE", "/v1/me", b.token);
      await report(a, old);
      expect((await reports(a)).at(-1)).toEqual({ reported: null, matched: true, evidence, waits: true });
      b = await person("Twice", "male");
      expect((await reports(a)).map((r) => (r as { reported: string }).reported)).toEqual([b.id, b.id]);
      expect(await opens(b, a)).toBe(false);
    });

    it("a no still counts when they come back, until it's changed", async () => {
      const a = await person("Azeema", "female");
      const c = await person("Chaaya", "female");
      let b = await person("Asker", "male");
      const again = async () => { await call("DELETE", "/v1/me", b.token); b = await person("Asker", "male"); };
      const received = async () => (await call("GET", "/v1/interests?box=received", a.token)).body.interests.length;
      await call("POST", `/v1/interests/${a.id}`, b.token);
      await call("POST", `/v1/interests/${b.id}/decline`, a.token);
      await match(c, b);
      await call("DELETE", `/v1/matches/${(await call("GET", "/v1/matches", c.token)).body.matches[0].id}`, c.token);
      await call("POST", `/v1/hides/${b.id}`, c.token);
      await again();
      expect(await names(c.token)).not.toContain("Asker");
      for (let i = 0; i < 2; i++) {
        await again();
        expect((await call("POST", `/v1/interests/${a.id}`, b.token)).body).toEqual({ status: "sent" });
        expect(await received()).toBe(0);
        expect(await names(a.token)).not.toContain("Asker");
      }
      // She changes her mind about the new account.
      expect((await call("POST", `/v1/interests/${b.id}`, a.token)).body).toEqual({ status: "sent" });
      await call("DELETE", `/v1/interests/${b.id}`, a.token);
      await db.query("DELETE FROM interests WHERE to_user = $1", [a.id]);
      await again();
      await call("POST", `/v1/interests/${a.id}`, b.token);
      expect(await received()).toBe(1);
    });

    it.each([
      ["withdrawing it", (b: Someone, a: Someone) => call("DELETE", `/v1/interests/${a.id}`, b.token)],
      ["blocking them", (b: Someone, a: Someone) => call("POST", `/v1/blocks/${a.id}`, b.token)],
      ["being blocked", (b: Someone, a: Someone) => call("POST", `/v1/blocks/${b.id}`, a.token)],
    ])("an interest taken back by %s still counts", async (how, takeBack) => {
      const a = await person(`Asiya${how.replace(/ /g, "")}`, "female");
      const b = await person(`Hit${how.replace(/ /g, "")}`, "male");
      await call("POST", `/v1/interests/${a.id}`, b.token);
      expect((await takeBack(b, a)).status).toBe(200);
      await call("DELETE", "/v1/me", b.token);
      expect(await kept()).toMatchObject([{ left_id: b.id, user_id: a.id, matched: false, declined: false }]);
      expect(await db.query("SELECT 1 FROM withdrawn_interests")).toEqual([]);
      await report(a, b.id);
      await call("POST", `/v1/blocks/${b.id}`, a.token);
      expect(await reports(a)).toEqual([{ reported: null, matched: false, evidence: null, waits: true }]);
      const back = await person(`Hit${how.replace(/ /g, "")}`, "male");
      expect(await opens(back, a)).toBe(false);
      expect((await reports(a)).map((r) => (r as { reported: string }).reported)).toEqual([back.id]);
    });

    it("but not for longer", async () => {
      const a = await person("Asma", "female");
      const b = await person("Early", "male");
      await call("POST", `/v1/interests/${a.id}`, b.token);
      await call("DELETE", `/v1/interests/${a.id}`, b.token);
      await sweep();
      expect(await db.query("SELECT 1 FROM withdrawn_interests")).toHaveLength(1);
      await db.query("UPDATE withdrawn_interests SET withdrawn_at = now() - interval '7 days'");
      const c = await person("Later", "male");
      await call("POST", `/v1/interests/${a.id}`, c.token);
      await call("DELETE", `/v1/interests/${a.id}`, c.token);
      await sweep();
      expect(await db.query("SELECT from_user FROM withdrawn_interests")).toEqual([{ from_user: c.id }]);
      await call("DELETE", "/v1/me", b.token);
      expect(await kept()).toEqual([]);
      await call("DELETE", "/v1/me", a.token);
      expect(await db.query("SELECT 1 FROM withdrawn_interests")).toEqual([]);
    });

    it("and is forgotten after that, or with the other person's account", async () => {
      const a = await person("Aasima", "female");
      const c = await person("Chandhee", "female");
      let b = await person("Brief", "male");
      await match(a, b);
      await match(c, b);
      const old = b.id;
      await call("DELETE", "/v1/me", b.token);
      expect(await kept()).toHaveLength(2);
      await call("DELETE", "/v1/me", c.token);
      expect((await kept()).map((k) => k.user_id)).toEqual([a.id]);
      await sweep();
      expect(await kept()).toHaveLength(1);
      await db.query("UPDATE left_people SET left_at = now() - interval '7 days'");
      await report(a, old);
      await call("POST", `/v1/blocks/${old}`, a.token);
      expect(await reports(a)).toEqual([]);
      b = await person("Brief", "male");
      expect(await opens(b, a)).toBe(true);
      await sweep();
      expect(await kept()).toEqual([]);
    });
  });

  it("has one limit for everything without its own, for each account", async () => {
    const [busy, other] = [await person("Busy", "male"), await person("Calm", "male")];
    const ask = async (url: string, p = busy) => (await call("GET", url, p.token)).status;
    const spent = async () => { let n = 0; while (await ask("/v1/blocks") === 200) n++; return n; };
    const statuses = await Promise.all(Array.from({ length: 150 }, (_, i) => ask(i % 2 ? "/v1/me" : "/v1/matches")));
    expect(new Set(statuses)).toEqual(new Set([200]));
    expect(await spent()).toBeLessThanOrEqual(150);
    for (const url of ["/v1/me", "/v1/interests", "/v1/favorites", "/v1/matches", "/v1/blocks"]) expect([url, await ask(url), await ask(url, other)]).toEqual([url, 429, 200]);
    expect((await call("GET", "/v1/me", busy.token)).body).toEqual({ error: "try_later" });
    // Those with a limit of their own go on, and so do the chat server's questions, however many come from its one address.
    expect(await ask("/v1/discover")).toBe(200);
    const gate = await Promise.all(Array.from({ length: 320 }, () => app.inject({ method: "GET", url: "/internal/may-invite", remoteAddress: "10.0.0.9" })));
    expect(gate.filter((r) => r.statusCode === 429)).toEqual([]);
  });

  it("doesn't ask the database about someone it's already refusing", async () => {
    const p = await person("Flooder", "male");
    const query = db.query;
    let asked = 0;
    db.query = ((sql: string, params?: unknown[]) => {
      if (sql.includes("tokens_valid_after")) asked++;
      return query.call(db, sql, params);
    }) as Db["query"];
    try {
      for (let i = 0; i < 6; i++) await Promise.all(Array.from({ length: 55 }, () => call("GET", "/v1/me", p.token)));
      asked = 0;
      const late = await Promise.all(Array.from({ length: 60 }, () => call("GET", "/v1/me", p.token)));
      expect(new Set(late.map((r) => r.status))).toEqual(new Set([429]));
      expect(asked).toBeLessThanOrEqual(1);
      // Only the counting remembers people. Whether the sign-in still works is asked every time.
      const banned = await person("Flooder2", "male");
      expect((await call("GET", "/v1/me", banned.token)).status).toBe(200);
      await query.call(db, "UPDATE users SET banned = true WHERE id = $1", [banned.id]);
      expect((await call("GET", "/v1/me", banned.token)).status).toBe(401);
    } finally {
      db.query = query;
    }
  });

  it("doesn't start the limits over", async () => {
    let b = await person("Limited", "male");
    const status = async () => (await call("POST", "/v1/reports", b.token, { userId: a.id, reason: "other", details: "x" })).status;
    const a = await person("Reported", "female");
    for (let i = 0; i < 10; i++) expect(await status()).toBe(200);
    expect(await status()).toBe(429);
    await call("DELETE", "/v1/me", b.token);
    b = await person("Limited", "male");
    expect(await status()).toBe(429);
  });

  it("isn't fooled by another spelling of the same inbox, and leaves other people alone", async () => {
    const up = async (email: string) => {
      const req = await call("POST", "/v1/auth/email/request", undefined, { email });
      const ver = await call("POST", "/v1/auth/email/verify", undefined, { email, code: req.body.devCode });
      await call("PUT", "/v1/me/profile", ver.body.token, { displayName: "Someone", gender: "male", birthDate: "1995-01-01", maritalStatus: "never_married" });
      return { token: ver.body.token as string, id: ver.body.userId as string };
    };
    const a = await person("Shaira", "female");
    const b = await up("come.back@gmail.com");
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    await call("DELETE", "/v1/me", b.token);
    const stranger = await up("comeback2@gmail.com");
    expect((await call("GET", `/v1/profiles/${a.id}`, stranger.token)).status).toBe(200);
    const again = await up("comeback+new@gmail.com");
    expect((await call("GET", `/v1/profiles/${a.id}`, again.token)).status).toBe(404);
  });

  it("forgets the block when the blocker's own account goes", async () => {
    const a = await person("Zeena", "female");
    const b = await person("Hassan", "male");
    await call("POST", `/v1/blocks/${b.id}`, a.token);
    await call("DELETE", "/v1/me", b.token);
    await call("DELETE", "/v1/me", a.token);
    expect(await db.query("SELECT 1 FROM left_blocks WHERE blocker = $1", [a.id])).toHaveLength(0);
    expect((await person("Hassan", "male")).id).not.toBe(b.id);
  });
});

describe("Discover's paging cursor", () => {
  it("shows nothing about when someone was active, and can't be made up", async () => {
    const man = await person("Pageman", "male");
    await person("Pageone", "female");
    await person("Pagetwo", "female");
    const { nextCursor } = (await call("GET", "/v1/discover?limit=1", man.token)).body;
    expect(nextCursor).toMatch(/^[\w-]+$/);
    expect(Buffer.from(nextCursor, "base64url").toString("latin1")).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect((await call("GET", `/v1/discover?limit=1&cursor=${nextCursor}`, man.token)).status).toBe(200);
    const changed = Buffer.from(nextCursor, "base64url");
    changed[20] ^= 1;
    const plain = encodeURIComponent(`2026-12-24T10:00:00.000000|${man.id}`);
    for (const bad of [changed.toString("base64url"), plain, "", "A".repeat(500)]) {
      expect((await call("GET", `/v1/discover?limit=1&cursor=${bad}`, man.token)).status, bad).toBe(400);
    }
  });
});

describe("our own test accounts", () => {
  it("show up in Discover only for each other and the store reviewers", async () => {
    const d = pgDb(new PGlite());
    await migrate(d);
    const own = await buildApp({ db: d, matrix, config: { ...config, reviewEmail: "reviewer@hidden.test", hiddenEmails: ["one@hidden.test", "two@hidden.test"] } });
    const inj = async (method: string, url: string, token?: string, payload?: object) =>
      (await own.inject({ method: method as "GET", url, remoteAddress: `10.8.0.${++n % 250}`,
        headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload ? { payload } : {}) })).json();
    const signUp = async (local: string, gender: string) => {
      const email = `${local}@hidden.test`;
      const { devCode } = await inj("POST", "/v1/auth/email/request", undefined, { email });
      const { token } = await inj("POST", "/v1/auth/email/verify", undefined, { email, code: devCode });
      await inj("PUT", "/v1/me/profile", token, { displayName: local, gender, birthDate: "1990-01-01", maritalStatus: "never_married" });
      return token as string;
    };
    const idOf = async (token: string) => (await inj("GET", "/v1/me", token)).userId as string;
    const status = async (method: string, url: string, token: string) =>
      (await own.inject({ method: method as "GET", url, remoteAddress: `10.8.0.${++n % 250}`, headers: { authorization: `Bearer ${token}` } })).statusCode;
    const sees = async (token: string) => (await inj("GET", "/v1/discover", token)).profiles.map((p: { displayName: string }) => p.displayName).sort();
    try {
      const one = await signUp("one", "male");
      const two = await signUp("two", "female");
      const reviewer = await signUp("reviewer", "male");
      const man = await signUp("man", "male");
      const woman = await signUp("woman", "female");
      expect(await sees(woman)).toEqual(["man"]);
      expect(await sees(man)).toEqual(["woman"]);
      expect(await sees(one)).toEqual(["two", "woman"]);
      expect(await sees(two)).toEqual(["man", "one"]);
      expect(await sees(reviewer)).toEqual(["two", "woman"]);

      // Nor by id, until one of them contacts the person.
      const [oneId, reviewerId, womanId] = [await idOf(one), await idOf(reviewer), await idOf(woman)];
      for (const id of [oneId, reviewerId]) {
        expect(await status("GET", `/v1/profiles/${id}`, woman)).toBe(404);
        expect(await status("PUT", `/v1/favorites/${id}`, woman)).toBe(404);
        expect(await status("POST", `/v1/interests/${id}`, woman)).toBe(404);
        expect(await status("GET", `/v1/profiles/${id}`, two)).toBe(200);
        await inj("POST", `/v1/blocks/${id}`, woman);
      }
      expect((await inj("GET", "/v1/blocks", woman)).blocked).toEqual([]);
      // The apps can't take back a block that isn't listed.
      await d.query("DELETE FROM blocks WHERE blocker = $1", [womanId]);
      for (const [token, id] of [[one, oneId], [reviewer, reviewerId]]) {
        expect(await status("GET", `/v1/profiles/${womanId}`, token)).toBe(200);
        expect(await inj("POST", `/v1/interests/${womanId}`, token)).toEqual({ status: "sent" });
        expect(await status("GET", `/v1/profiles/${id}`, woman)).toBe(200);
        expect(await inj("POST", `/v1/interests/${id}`, woman)).toMatchObject({ status: "matched" });
        expect(await status("GET", `/v1/profiles/${id}`, woman)).toBe(200);
      }
    } finally {
      await own.close();
      await d.close();
    }
  });
});

describe("the old waitlist", () => {
  const tables = async (d: Db) =>
    (await d.query<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE tablename LIKE 'waitlist%' ORDER BY 1")).map((r) => r.t);
  const old = "CREATE TABLE waitlist (id int, email text); CREATE TABLE waitlist_uses (at timestamptz);";

  it("goes once it's empty, and stays while someone is on it", async () => {
    const d = pgDb(new PGlite());
    await migrate(d);
    expect(await tables(d)).toEqual([]);
    await d.exec(`${old} INSERT INTO waitlist VALUES (1, 'waiting@example.com')`);
    await migrate(d);
    expect(await tables(d)).toEqual(["waitlist", "waitlist_uses"]);
    expect(await d.query("SELECT email FROM waitlist")).toEqual([{ email: "waiting@example.com" }]);
    await d.query("DELETE FROM waitlist");
    await migrate(d);
    expect(await tables(d)).toEqual([]);
    await d.close();
  });

  it("has no pages any more", async () => {
    for (const [method, url] of [["POST", "/notify"], ["GET", "/notify/confirm"], ["GET", "/notify/unsubscribe"]] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(404);
    }
    expect((await app.inject({ method: "GET", url: "/privacy" })).body).not.toMatch(/Turnstile|when the app opens/);
  });
});

describe("two people who change their minds", () => {
  const ask = (a: { token: string }, b: { id: string }) => call("POST", `/v1/interests/${b.id}`, a.token);
  const decline = (a: { token: string }, b: { id: string }) => call("POST", `/v1/interests/${b.id}/decline`, a.token);
  const undo = (a: { token: string }, b: { id: string }) => call("DELETE", `/v1/interests/${b.id}/decline`, a.token);
  const accept = (a: { token: string }, b: { id: string }) => call("POST", `/v1/interests/${b.id}/accept`, a.token);
  const received = async (u: { token: string }) => (await call("GET", "/v1/interests", u.token)).body.interests.length;

  it("can't undo a no once they've asked instead", async () => {
    const [a, b] = [await person("Mindsa", "male"), await person("Mindsb", "female")];
    await ask(a, b);
    await decline(b, a);
    expect((await ask(b, a)).body.status).toBe("sent");
    expect((await undo(b, a)).status).toBe(404);
    expect(await received(b)).toBe(0);
    expect((await accept(a, b)).body).toMatchObject({ status: "matched" });
    expect((await undo(b, a)).status).toBe(404);
    expect(await received(a) + await received(b)).toBe(0);
    expect(await db.query("SELECT DISTINCT status FROM interests WHERE from_user IN ($1, $2)", [a.id, b.id])).toEqual([{ status: "accepted" }]);
  });

  it("keeps no earlier no or Not for me of whoever said yes, also after an account is deleted", async () => {
    const [a, b] = [await person("Laterc", "male"), await person("Laterd", "female")];
    await ask(a, b);
    await decline(b, a);
    await ask(b, a);
    await call("POST", `/v1/hides/${b.id}`, a.token);
    await accept(a, b);
    expect(await db.query("SELECT 1 FROM hides WHERE user_id = $1", [a.id])).toEqual([]);
    expect((await call("DELETE", "/v1/me", a.token)).status).toBe(200);
    expect(await db.query("SELECT matched, declined FROM left_people WHERE left_id = $1", [a.id])).toEqual([{ matched: true, declined: false }]);
    const again = await person("Laterc", "male");
    await ask(again, b);
    expect(await received(b)).toBe(1);
  });

  it("stays hidden from someone who pressed Not for me, however often they sign up again", async () => {
    const [a, b] = [await person("Oftene", "male"), await person("Oftenf", "female")];
    await ask(a, b);
    await call("DELETE", `/v1/interests/${b.id}`, a.token);
    await call("POST", `/v1/hides/${a.id}`, b.token);
    let now = a;
    for (let i = 0; i < 3; i++) {
      expect((await call("DELETE", "/v1/me", now.token)).status).toBe(200);
      now = await person("Oftene", "male");
      expect(await db.query("SELECT user_id FROM hides WHERE target_id = $1", [now.id])).toEqual([{ user_id: b.id }]);
    }
  });
});

describe("a report closed while the account was gone", () => {
  it("opens again when they come back, unless it was dismissed", async () => {
    const her = await person("Closedg", "female");
    const [one, two] = [await person("Closedh", "male"), await person("Closedi", "male")];
    for (const p of [one, two]) {
      await call("POST", "/v1/reports", her.token, { userId: p.id, reason: "scam" });
      await call("DELETE", "/v1/me", p.token);
    }
    await db.query("UPDATE reports SET status = 'resolved', closed_at = now(), closed_by = 'm', closed_gone = true WHERE reported IS NULL AND created_at = (SELECT min(created_at) FROM reports WHERE reporter = $1)", [her.id]);
    await db.query("UPDATE reports SET status = 'dismissed', closed_at = now(), closed_by = 'm' WHERE reporter = $1 AND status = 'open'", [her.id]);
    const back = [await person("Closedh", "male"), await person("Closedi", "male")];
    const now = async (p: { id: string }) => (await db.query("SELECT status, closed_by, closed_gone FROM reports WHERE reported = $1", [p.id]))[0];
    expect(await now(back[0])).toEqual({ status: "open", closed_by: null, closed_gone: false });
    expect(await now(back[1])).toEqual({ status: "dismissed", closed_by: "m", closed_gone: false });
  });
});

describe("odd input", () => {
  it("is refused as the sender's mistake, not a server error", async () => {
    const [a, b] = [await person("Oddj", "male"), await person("Oddk", "female")];
    expect((await call("PUT", "/v1/me/profile", a.token, { ...a.profile, birthDate: "1995-02-30" })).status).toBe(400);
    expect((await call("GET", "/v1/discover?atoll=%00", a.token)).status).toBe(200);
    expect((await call("POST", "/v1/reports", a.token, { userId: b.id, reason: "other", evidence: [{ sender: "th\u0000em", body: "x", timestamp: 1 }] })).status).toBe(200);
  });

  it("an account that goes while someone acts on it isn't a server error", async () => {
    const [a, b] = [await person("Gonel", "male"), await person("Gonem", "female")];
    const real = db.query;
    db.query = (async (sql: string, params?: unknown[]) => {
      if (/^\s*INSERT INTO favorites/.test(sql)) throw Object.assign(new Error("violates foreign key constraint"), { code: "23503" });
      return real(sql, params);
    }) as typeof db.query;
    try {
      expect(await call("PUT", `/v1/favorites/${b.id}`, a.token)).toMatchObject({ status: 404, body: { error: "not_found" } });
    } finally {
      db.query = real;
    }
  });
});

describe("health", () => {
  it("is only ok while the database answers", async () => {
    let answer: () => Promise<never[]> = async () => [];
    let asked = 0;
    const own = await buildApp({ db: { ...db, query: async (sql: string, params?: unknown[]) => (sql === "SELECT 1" ? (asked++, await answer()) : await db.query(sql, params)) as never }, config, matrix });
    const health = async () => { const r = await own.inject({ url: "/health" }); return [r.statusCode, r.json()]; };
    expect(await health()).toEqual([200, { ok: true }]);
    // One question for everyone who asks within some seconds.
    await Promise.all([health(), health()]);
    expect(asked).toBe(1);
    await own.close();

    answer = async () => { throw new Error("connect ECONNREFUSED 172.29.0.2:5432"); };
    const broken = await buildApp({ db: { ...db, query: async (sql: string, params?: unknown[]) => (sql === "SELECT 1" ? await answer() : await db.query(sql, params)) as never }, config, matrix });
    const r = await broken.inject({ url: "/health" });
    expect([r.statusCode, r.json()]).toEqual([503, { ok: false }]);
    await broken.close();
  });
});
