import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { changeBan, makeSession } from "../src/admin.js";
import { buildApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { DiditChecker, nameFits, openIdChecker, parseIdCheck, type IdChecker, type Seen } from "../src/idCheck.js";
import type { MatrixAdmin } from "../src/matrix.js";
import { Relay } from "../src/relay.js";
// @ts-expect-error plain JavaScript, as Cloudflare runs it
import worker from "../../deploy/relay/worker.js";

const config: Config = {
  port: 0, databaseUrl: "", jwtSecret: "test-secret", devOtp: true, otpPepper: "pepper", hashKey: Buffer.alloc(32, 7),
  matrix: { internalUrl: "http://synapse", publicUrl: "https://api.vindhu.test", serverName: "vindhu.test", registrationSharedSecret: "s", passwordPepper: "p" },
  internalToken: "internal", contactEmail: "privacy@vindhu.test", siteUrl: "https://vindhu.test", smtpUrl: null,
  mailFrom: "Vindhu <privacy@vindhu.test>", reviewEmail: null, reviewCode: null, testEmails: [], adminEmails: ["mod@test.vindhu"],
  idCheck: { apiKey: "k", workflowId: "w", country: "UTO", cardName: "Utopian ID card", monthly: 6, daily: 6 },
};

describe("the badge", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: Db;
  let people = 0;
  const locked: string[] = [];
  const logs: string[] = [];
  /** What the company knows: the check's state by token, and whom it was asked to forget. */
  const company = { seen: new Map<string, Seen>(), started: [] as string[], forgotten: [] as string[], down: false, keeps: false };
  const checker: IdChecker = {
    by: "Checker", about: "About it.", notice: "https://checker.test/notice/",
    async start(token, returnTo) {
      expect(returnTo).toBe("https://api.vindhu.test/id-check-done");
      company.started.push(token);
      if (company.down) throw new Error("down");
      company.seen.set(token, { state: "open" });
      return { sessionId: `s-${token}`, url: `https://check.test/${token}` };
    },
    async look(sessionId, token) {
      expect(sessionId).toBe(`s-${token}`);
      if (company.down) throw new Error("down");
      return company.seen.get(token)!;
    },
    async forget(token) {
      if (company.down || company.keeps) throw new Error("down");
      company.forgotten.push(token);
    },
  };
  const matrix: MatrixAdmin = {
    async setPassword() { return "created"; }, async deactivateUser() {}, async setLocked(id, on) { if (on) locked.push(id); },
    async roomState() { return null; }, async deleteRoom() {}, async joinedRooms() { return []; },
  };
  const sweep = () => (app as unknown as { sweepIdChecks(): Promise<void> }).sweepIdChecks();

  async function call(method: string, url: string, token?: string, body?: unknown) {
    const res = await app.inject({
      method: method as "GET", url, remoteAddress: `10.9.${people % 250}.${(people * 7) % 250}`,
      headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  }
  const born = "1990-05-12";
  async function person(gender: "male" | "female", birthDate = born) {
    const email = `p${++people}@test.vindhu`;
    const { body: { devCode: code } } = await call("POST", "/v1/auth/email/request", undefined, { email });
    const { body } = await call("POST", "/v1/auth/email/verify", undefined, { email, code });
    const me = { token: body.token as string, id: body.userId as string, email, profile: { displayName: "Test", gender, birthDate, maritalStatus: "never_married" } };
    expect((await call("PUT", "/v1/me/profile", me.token, me.profile)).status).toBe(200);
    return me;
  }
  type Person = Awaited<ReturnType<typeof person>>;
  const start = (p: Person, fullName?: string) => call("POST", "/v1/me/id-check", p.token, { agreed: true, fullName });
  const mine = async (p: Person) => (await call("GET", "/v1/me", p.token)).body.profile;
  const fullNames = async () => (await db.query<{ full_name: string | null }>("SELECT full_name FROM profiles")).map((r) => r.full_name);
  const state = async (p: Person) => (await call("GET", "/v1/me/id-check", p.token)).body;
  /** As if all of it was a day ago: someone can only start a few a day. */
  const nextDay = () => db.query("UPDATE id_checks SET started_at = started_at - interval '1 day'");
  const says = (seen: Seen) => company.seen.set(company.started.at(-1)!, seen);
  const card = (number: string, gender: "male" | "female", birthDate = born, name = "TEST PERSON"): Seen => ({ state: "yes", card: { number, name, gender, birthDate } });
  async function checked(p: Person, number = `N${people}`) {
    expect((await start(p)).status).toBe(200);
    says(card(number, p.profile.gender));
    expect(await state(p)).toEqual({ state: "checked" });
    return p;
  }

  beforeEach(async () => {
    Object.assign(company, { started: [], forgotten: [], down: false, keeps: false });
    company.seen.clear();
    locked.length = logs.length = 0;
    const pg = new PGlite();
    db = {
      query: async (sql, params = []) => (await pg.query(sql, params as unknown[])).rows as never,
      exec: async (sql) => void (await pg.exec(sql)), close: () => pg.close(),
    };
    await migrate(db);
    app = await buildApp({ db, config, matrix, idChecker: checker });
    app.log.error = app.log.warn = ((...a: unknown[]) => void logs.push(a.map((x) => JSON.stringify(x, (_k, v) => (v instanceof Error ? { ...v, m: v.message } : v))).join())) as never;
  });
  afterEach(async () => { await app.close(); await db.close(); });

  it("comes with a card that fits the profile, keeps nothing of it, and has the check deleted", async () => {
    const p = await person("female");
    expect((await call("GET", "/v1/me", p.token)).body).toMatchObject({ idCheck: { by: "Checker", about: "About it." }, profile: { idChecked: false, checkedOnly: false } });
    expect(await state(p)).toEqual({ state: "none" });
    expect((await call("POST", "/v1/me/id-check", p.token, {})).status).toBe(400);
    const first = await start(p);
    expect(first.body).toEqual({ state: "open", url: `https://check.test/${company.started[0]}`, fullName: "Test" });
    expect(company.started[0]).toMatch(/^[0-9a-f]{32}$/);
    // Again while it's open: the same one.
    expect((await start(p)).body).toEqual(first.body);
    expect(company.started).toHaveLength(1);

    says(card("A123456", "female"));
    expect(await state(p)).toEqual({ state: "checked" });
    await vi.waitFor(() => expect(company.forgotten).toEqual(company.started));
    const profile = (await call("GET", "/v1/me", p.token)).body.profile;
    expect(profile).toMatchObject({ idChecked: true, birthDate: born });
    const kept = JSON.stringify([await db.query("SELECT * FROM id_checks"), await db.query("SELECT card_hash FROM users")]);
    expect(kept).not.toContain("A123456");
    expect(kept).not.toContain("check.test");
    expect((await start(p)).body).toEqual({ error: "already_checked" });
    expect(kept).not.toMatch(/PERSON/);
    // The birth date is the card's from now on; the rest of the profile isn't.
    const saved = await call("PUT", "/v1/me/profile", p.token, { ...p.profile, birthDate: "1995-01-01", job: "Diver" });
    expect(saved.body).toMatchObject({ displayName: p.profile.displayName, birthDate: born, job: "Diver", idChecked: true });
  });

  it("keeps the full name they typed for their eyes only, and lets others see any part of it", async () => {
    const p = await person("female");
    expect(await start(p, "Test Middle 7")).toMatchObject({ status: 400, body: { error: "full_name_invalid" } });
    expect(await start(p, " ")).toMatchObject({ status: 400, body: { error: "full_name_invalid" } });
    expect(await start(p, "Someone Else")).toMatchObject({ status: 400, body: { error: "name_not_in_full_name" } });
    expect((await start(p, "x".repeat(101))).status).toBe(400);
    expect([company.started, await db.query("SELECT 1 FROM id_checks")]).toEqual([[], []]);

    // Corrected while the check is open: the same check, with the new name.
    expect((await start(p, "Test Midle Person")).body.fullName).toBe("Test Midle Person");
    expect((await start(p, " Test  Middle Person ")).body).toMatchObject({ state: "open", fullName: "Test Middle Person" });
    expect(company.started).toHaveLength(1);
    expect((await state(p)).fullName).toBe("Test Middle Person");
    expect((await mine(p)).fullName).toBeNull();
    says(card("A1", "female", born, "TEST MIDDLE PERSON OTHER"));
    expect(await state(p)).toEqual({ state: "checked" });
    // As typed, not as on the card.
    expect(await mine(p)).toMatchObject({ displayName: "Test", fullName: "Test Middle Person" });

    const rename = (displayName: string) => call("PUT", "/v1/me/profile", p.token, { ...p.profile, displayName });
    for (const name of ["Person", "Test Middle", "Middle Person", "Test Middle Person", "Middle"]) {
      expect((await rename(name)).body).toMatchObject({ displayName: name, fullName: "Test Middle Person", idChecked: true });
    }
    for (const name of ["Other", "Middle Other", "Mid", "M", "Middle Middle", "Middle 7", "\u{1F338}"]) {
      expect(await rename(name)).toMatchObject({ status: 400, body: { error: "name_not_in_full_name" } });
    }

    // Nobody else is told, wherever they come across the profile, nor the chat server or the moderators' page.
    const him = await person("male");
    const seen: unknown[] = [];
    const look = async (method: string, url: string, body?: unknown) => { const a = await call(method, url, him.token, body); expect(a.status).toBe(200); seen.push(a.body); };
    await look("GET", "/v1/discover");
    await look("GET", `/v1/profiles/${p.id}`);
    await look("PUT", `/v1/favorites/${p.id}`);
    await look("GET", "/v1/favorites");
    await call("POST", `/v1/interests/${him.id}`, p.token);
    await look("GET", "/v1/interests");
    await look("POST", `/v1/interests/${p.id}/accept`);
    await look("GET", "/v1/matches");
    await look("POST", `/v1/blocks/${p.id}`);
    await look("GET", "/v1/blocks");
    expect(JSON.stringify(seen)).toContain("Middle");
    expect(JSON.stringify(seen)).not.toMatch(/fullName|full_name|Test Middle Person/);
    expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
    expect(JSON.stringify([await db.query("SELECT * FROM profiles"), await db.query("SELECT * FROM id_checks"), await db.query("SELECT * FROM users"), logs])).not.toContain("Middle");
  });

  it("forgets the full name when a check doesn't come to a yes", async () => {
    const p = await person("male");
    const young = new Date(Date.now() - 17 * 366 * 86_400_000).toISOString().slice(0, 10);
    for (const seen of [{ state: "no" }, { state: "over" }, card("A1", "male", born, "TEST OTHER"), card("A1", "male", young, "TEST PERSON")] as Seen[]) {
      expect((await start(p, "Test Person")).status).toBe(200);
      expect(await fullNames()).toEqual(["Test Person"]);
      says(seen);
      await state(p);
      expect(await fullNames()).toEqual([null]);
      await nextDay();
    }
  });

  it("forgets the full name of a check that never started, or that they never came back to", async () => {
    const p = await person("male");
    company.down = true;
    expect((await start(p, "Test Person")).status).toBe(503);
    expect(await fullNames()).toEqual([null]);
    company.down = false;
    expect((await start(p, "Test Person")).status).toBe(200);
    await db.query("UPDATE id_checks SET started_at = started_at - interval '1 day', expires_at = now() - interval '1 minute'");
    expect(await fullNames()).toEqual(["Test Person"]);
    await sweep();
    expect(await fullNames()).toEqual([null]);
  });

  it("doesn't let the name change to something else while the check is open", async () => {
    const p = await person("male");
    await start(p, "Test Person");
    await call("PUT", "/v1/me/profile", p.token, { ...p.profile, displayName: "Doctor" });
    says(card("A1", "male"));
    expect(await state(p)).toEqual({ state: "mismatch", wrong: ["name"] });
    expect((await mine(p)).idChecked).toBe(false);
  });

  it("gives people who had the badge before their name as the full name", async () => {
    const p = await checked(await person("male"));
    await db.query("UPDATE profiles SET full_name = NULL");
    await migrate(db);
    expect(await mine(p)).toMatchObject({ displayName: "Test", fullName: "Test" });
  });

  it("is asked to be deleted again once nobody can add to the check any more, and until it works", async () => {
    const p = await checked(await person("male"));
    const token = company.started[0]!;
    const row = async () => (await db.query<{ delete_at: Date | null; expires_at: Date }>("SELECT delete_at, expires_at FROM id_checks WHERE token = $1", [token]))[0]!;
    await vi.waitFor(async () => expect((await row()).delete_at).toEqual((await row()).expires_at));
    await sweep();
    expect(company.forgotten).toEqual([token]);
    await db.query("UPDATE id_checks SET expires_at = now() - interval '1 minute', delete_at = now() - interval '1 minute'");
    company.down = true;
    await sweep();
    expect((await row()).delete_at).not.toBeNull();
    company.down = false;
    await sweep();
    expect(company.forgotten).toEqual([token]); // it waits longer after a failure
    await db.query("UPDATE id_checks SET delete_at = now()");
    await sweep();
    expect(company.forgotten).toEqual([token, token]);
    expect((await row()).delete_at).toBeNull();
    await db.query("UPDATE id_checks SET started_at = now() - interval '41 days'");
    await sweep();
    expect(await db.query("SELECT 1 FROM id_checks")).toEqual([]);
    expect(await state(p)).toEqual({ state: "checked" });
  });

  it("says no to a no, tells a mismatch apart, and stops after three", async () => {
    const p = await person("female");
    await start(p);
    says({ state: "no" });
    expect(await state(p)).toEqual({ state: "failed" });
    await start(p);
    says(card("A1", "female", "1990-05-13"));
    expect(await state(p)).toEqual({ state: "mismatch", wrong: ["birth_date"] });
    // Left halfway: not a no.
    await start(p);
    says({ state: "over" });
    expect(await state(p)).toEqual({ state: "none" });
    await nextDay();
    await start(p);
    says(card("A1", "male", "1990-05-13", "SOMEONE ELSE"));
    expect(await state(p)).toEqual({ state: "mismatch", wrong: ["name", "birth_date", "sex"] });
    // Which ones, but not what the card says.
    expect(JSON.stringify(await db.query("SELECT * FROM id_checks"))).not.toMatch(/SOMEONE|1990-05-13/);
    expect(await start(p)).toMatchObject({ status: 429, body: { error: "too_many_tries" } });
    expect((await call("GET", "/v1/me", p.token)).body.profile.idChecked).toBe(false);
    await vi.waitFor(() => expect(company.forgotten).toEqual(company.started));
  });

  it("stops after five starts, however they ended", async () => {
    const p = await person("female");
    for (let i = 0; i < 5; i++) {
      expect((await start(p)).status).toBe(200);
      says({ state: "over" });
      expect(await state(p)).toEqual({ state: "none" });
      await nextDay();
    }
    expect(await start(p)).toMatchObject({ status: 429, body: { error: "too_many_tries" } });
  });

  it("starts no more while the ones before can't be deleted", async () => {
    await checked(await person("female"));
    await vi.waitFor(() => expect(company.forgotten).toHaveLength(1));
    company.keeps = true;
    const p = await person("male");
    for (let i = 0; i < 3; i++) {
      expect(logs.join()).not.toContain("can't be deleted");
      await db.query("UPDATE id_checks SET delete_at = now()");
      await sweep();
    }
    expect(logs.join()).toContain("can't be deleted");
    expect(await start(p)).toMatchObject({ status: 503, body: { error: "try_later" } });
    company.keeps = false;
    await db.query("UPDATE id_checks SET delete_at = now()");
    await sweep();
    expect((await start(p)).status).toBe(200);
  });

  it("is for one account per card, without telling the second one why", async () => {
    const p = await checked(await person("female"), "A777");
    const q = await person("female");
    await start(q);
    says(card("A777", "female"));
    expect(await state(q)).toEqual({ state: "failed" });
    expect(logs.join()).not.toMatch(/card_hash|A777/);
    // Gone with the account it belonged to.
    expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
    await start(q);
    says(card("A777", "female"));
    expect(await state(q)).toEqual({ state: "checked" });
  });

  it("closes the account of someone under 18, so that a moderator can open it again", async () => {
    const p = await person("male");
    await start(p);
    const young = new Date(Date.now() - 17 * 366 * 86_400_000).toISOString().slice(0, 10);
    says(card("A1", "male", young));
    expect(await state(p)).toEqual({ state: "failed" });
    expect((await call("GET", "/v1/me", p.token)).status).toBe(401);
    expect(locked).toHaveLength(1);
    const [report] = await db.query<{ reported: string; reporter: null; reason: string; details: string; status: string }>("SELECT * FROM reports");
    expect(report).toMatchObject({ reported: p.id, reporter: null, reason: "underage", status: "open", from_id_check: true });
    expect(report!.details).not.toContain(young);
    expect(await db.query("SELECT 1 FROM users WHERE id = $1", [p.id])).toHaveLength(1);

    // Asking for another check, before anyone looked at that one, closes it as well and starts nothing.
    const q = await person("male");
    await start(q);
    says(card("A2", "male", young));
    const before = company.started.length;
    expect((await start(q)).status).toBe(401);
    expect(company.started).toHaveLength(before);
    expect(await db.query("SELECT 1 FROM profiles WHERE user_id = $1 AND full_name IS NOT NULL", [q.id])).toHaveLength(0);
    expect(await db.query("SELECT 1 FROM reports WHERE reported = $1", [q.id])).toHaveLength(1);
  });

  it("doesn't give the badge to an account that was banned meanwhile", async () => {
    const p = await person("male");
    await start(p);
    await db.query("UPDATE users SET banned = true WHERE id = $1", [p.id]);
    await db.query("UPDATE id_checks SET started_at = now() - interval '3 minutes'");
    says(card("A3", "male"));
    await sweep();
    expect(await db.query("SELECT id_checked_at, full_name FROM profiles WHERE user_id = $1", [p.id])).toEqual([{ id_checked_at: null, full_name: null }]);
    expect(await db.query("SELECT result FROM id_checks")).toEqual([{ result: "dropped" }]);
    expect(await db.query("SELECT card_hash FROM users WHERE id = $1", [p.id])).toEqual([{ card_hash: null }]);
  });

  it("never takes trouble at the company for a no", async () => {
    const p = await person("male");
    company.down = true;
    expect(await start(p)).toMatchObject({ status: 503, body: { error: "try_later" } });
    // It may have started one all the same, so that is deleted too.
    company.down = false;
    await sweep();
    expect(company.forgotten).toEqual(company.started);
    const { body } = await start(p);
    company.down = true;
    expect(await state(p)).toEqual(body);
    expect((await start(p)).body).toEqual(body);
    company.down = false;
    says(card("A1", "male"));
    expect(await state(p)).toEqual({ state: "checked" });
  });

  it("notices results of people who didn't come back, and lets go of checks that ran out", async () => {
    const [p, q] = [await person("male"), await person("male")];
    await start(p);
    says(card("A1", "male"));
    await sweep(); // too soon
    expect((await call("GET", "/v1/me", p.token)).body.profile.idChecked).toBe(false);
    await start(q);
    await db.query("UPDATE id_checks SET started_at = now() - interval '3 minutes'");
    await db.query("UPDATE id_checks SET expires_at = now() - interval '1 minute', delete_at = now() - interval '1 minute' WHERE user_id = $1", [q.id]);
    await sweep();
    expect((await call("GET", "/v1/me", p.token)).body.profile.idChecked).toBe(true);
    expect(await state(q)).toEqual({ state: "none" });
    await vi.waitFor(() => expect(new Set(company.forgotten)).toEqual(new Set(company.started)));
  });

  it("has an open check deleted along with the account", async () => {
    const p = await person("male");
    await start(p);
    expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
    expect(await db.query("SELECT user_id, session_id, url, result FROM id_checks")).toEqual([{ user_id: null, session_id: `s-${company.started[0]}`, url: null, result: "dropped" }]);
    await sweep();
    expect(company.forgotten).toEqual(company.started);
    // Once more when it has run out, and then its number goes too.
    await db.query("UPDATE id_checks SET expires_at = now(), delete_at = now()");
    await sweep();
    expect(company.forgotten).toHaveLength(2);
    expect(await db.query("SELECT session_id, delete_at FROM id_checks")).toEqual([{ session_id: null, delete_at: null }]);
  });

  it("stops at the month's limit, and says so before anyone starts", async () => {
    const offer = async (p: Person) => (await call("GET", "/v1/me", p.token)).body.idCheck;
    for (let i = 0; i < 5; i++) expect((await start(await person("male"))).status).toBe(200);
    const p = await person("male");
    expect(await offer(p)).toEqual({ by: "Checker", about: "About it.", card: "Utopian ID card", left: true });
    expect((await start(await person("male"))).status).toBe(200);
    expect(await offer(p)).toMatchObject({ left: false });
    expect(await start(p)).toMatchObject({ status: 503, body: { error: "none_left" } });
    await db.query("UPDATE id_checks SET started_at = started_at - interval '32 days'");
    expect(await offer(p)).toMatchObject({ left: true });
    await db.query("UPDATE id_checks SET delete_at = now(), delete_tries = 3");
    expect(await offer(p)).toMatchObject({ left: false });
    await db.query("UPDATE id_checks SET delete_tries = 0");
    expect((await start(p)).status).toBe(200);
  });

  describe("a check that ended before anything was checked", () => {
    const unused = async () => (await db.query<{ unused: boolean }>("SELECT unused FROM id_checks ORDER BY started_at")).map((r) => r.unused);
    const later = () => db.query("UPDATE id_checks SET started_at = started_at - interval '3 minutes'");
    const full = async () => {
      const six: Person[] = [];
      for (let i = 0; i < 6; i++) { six.push(await person("male")); await start(six[i]!); }
      expect((await start(await person("male"))).status).toBe(503);
      return six;
    };

    it("isn't one of the month's once it ran out, but still one of the person's", async () => {
      const [p] = await full();
      for (const token of company.started) company.seen.set(token, { state: "over", unused: true });
      await later();
      await sweep();
      await vi.waitFor(async () => expect(await unused()).toEqual(Array(6).fill(true)));
      for (let i = 0; i < 4; i++) {
        expect((await start(p!)).status).toBe(200);
        says({ state: "over", unused: true });
        expect(await state(p!)).toEqual({ state: "none" });
        await nextDay();
      }
      expect((await start(p!)).status).toBe(429);
    });

    it("nor when the account was deleted, or moved to another phone, before it ran out", async () => {
      const six = await full();
      for (const token of company.started) company.seen.set(token, { state: "open", unused: true });
      // This one was on the page already.
      company.seen.set(company.started[2]!, { state: "open" });
      for (const p of six.slice(0, 3)) expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
      await db.query("UPDATE users SET tokens_valid_after = now() + interval '1 minute' WHERE id = $1", [six[3]!.id]);
      await later();
      await sweep();
      await sweep();
      await vi.waitFor(async () => expect(await unused()).toEqual([true, true, false, true, false, false]));
      expect(company.forgotten.slice().sort()).toEqual(company.started.slice(0, 4).sort());
      // Their pages may still be open, so they keep their places until those have run out.
      expect((await start(await person("male"))).status).toBe(503);
      await db.query("UPDATE id_checks SET expires_at = now(), delete_at = now() WHERE delete_at IS NOT NULL AND result IS NOT NULL");
      await sweep();
      await vi.waitFor(async () => expect((await start(await person("male"))).status).toBe(200));
    });

    it("is deleted once when the sweep comes along while that's under way", async () => {
      const p = await person("male");
      await start(p);
      says({ state: "over", unused: true });
      const slow = vi.spyOn(checker, "forget").mockImplementation(async () => { await new Promise((r) => setTimeout(r, 300)); throw new Error("down"); });
      await state(p);
      await vi.waitFor(() => expect(slow).toHaveBeenCalled());
      await sweep();
      await new Promise((r) => setTimeout(r, 400));
      expect(slow).toHaveBeenCalledTimes(1);
      expect(await db.query("SELECT delete_tries FROM id_checks")).toEqual([{ delete_tries: 1 }]);
      slow.mockRestore();
    });

    it("is asked about once: a second no answer doesn't make it count", async () => {
      const p = await person("male");
      await start(p);
      says({ state: "over", unused: true });
      const look = vi.spyOn(checker, "look");
      expect(await state(p)).toEqual({ state: "none" });
      await sweep();
      expect(look).toHaveBeenCalledTimes(1);
      look.mockRestore();
      expect(await unused()).toEqual([true]);
    });

    it("nor when the account was banned with it open", async () => {
      const p = await person("male");
      await start(p);
      says({ state: "open", unused: true });
      await db.query("UPDATE users SET banned = true WHERE id = $1", [p.id]);
      await later();
      company.keeps = true;
      await sweep();
      expect(await db.query("SELECT result, session_id, unused, delete_tries FROM id_checks")).toEqual([{ result: "dropped", session_id: `s-${company.started[0]}`, unused: false, delete_tries: 1 }]);
      company.keeps = false;
      await db.query("UPDATE id_checks SET delete_at = now()");
      await sweep();
      expect(company.forgotten).toEqual(company.started);
      expect(await unused()).toEqual([true]);
    });

    it("counts when the page was used after all before it could be deleted", async () => {
      const p = await person("male");
      await start(p);
      says({ state: "open", unused: true });
      company.keeps = true;
      expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
      await sweep();
      expect(company.forgotten).toEqual([]);
      company.seen.set(company.started[0]!, card("U1", "male"));
      company.keeps = false;
      await db.query("UPDATE id_checks SET delete_at = now()");
      await sweep();
      expect(company.forgotten).toEqual(company.started);
      expect(await unused()).toEqual([false]);
    });

    it("counts when the page was used after the first deletion", async () => {
      const [p, q] = [await person("male"), await person("male")];
      for (const x of [p, q]) {
        await start(x);
        says({ state: "open", unused: true });
        expect((await call("DELETE", "/v1/me", x.token)).status).toBe(200);
      }
      await sweep();
      expect(await unused()).toEqual([true, true]);
      // The first went on, the second is gone at the company.
      company.seen.set(company.started[0]!, { state: "over", unused: false });
      company.seen.set(company.started[1]!, { state: "over" });
      await db.query("UPDATE id_checks SET expires_at = now(), delete_at = now()");
      await sweep();
      expect(await unused()).toEqual([false, true]);
      expect(company.forgotten).toHaveLength(4);
    });

    it("counts when the company doesn't say", async () => {
      const p = await person("male");
      await start(p);
      company.seen.delete(company.started[0]!);
      const look = vi.spyOn(checker, "look").mockRejectedValue(new Error("down"));
      expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
      await sweep();
      look.mockRestore();
      expect(company.forgotten).toEqual(company.started);
      expect(await unused()).toEqual([false]);
    });

    it("tells a moderator when the last one is taken, once a day", async () => {
      const notices = () => db.query("SELECT name FROM notices");
      for (let i = 0; i < 5; i++) await start(await person("male"));
      await new Promise((r) => setTimeout(r, 50));
      expect(await notices()).toEqual([]);
      expect((await start(await person("male"))).status).toBe(200);
      await vi.waitFor(async () => expect(await notices()).toEqual([{ name: "id-checks-used-up-month" }]));
      const sent = () => db.query("SELECT sent_at FROM notices");
      const first = await sent();
      expect((await start(await person("male"))).status).toBe(503);
      await new Promise((r) => setTimeout(r, 50));
      expect(await sent()).toEqual(first);
    });
  });

  it("gives no badge for a card that ran out, but still acts on whose it is", async () => {
    const ran = (number: string, birthDate = born) => { const c = card(number, "male", birthDate); return { ...c, card: { ...(c as { card: object }).card, expired: true } } as Seen; };
    const banned = await checked(await person("male"), "E1");
    await changeBan({ db, config, matrix, log: () => {} }, banned.id, true);
    const [same, young] = [await person("male"), await person("male")];
    await start(same); says(ran("E1"));
    expect(await state(same)).toEqual({ state: "failed" });
    expect((await mine(same)).idChecked).toBe(false);
    expect(await db.query("SELECT reported FROM reports WHERE from_id_check")).toEqual([{ reported: same.id }]);
    await start(young); says(ran("E2", `${new Date().getFullYear() - 16}-01-01`));
    await state(young);
    expect(await db.query("SELECT banned FROM users WHERE id = $1", [young.id])).toEqual([{ banned: true }]);
  });

  describe("a day's limit", () => {
    const left = async (p: Person) => (await call("GET", "/v1/me", p.token)).body.idCheck.left;
    const notices = () => db.query<{ name: string; sent_at: Date }>("SELECT name, sent_at FROM notices");
    const cookie = `vindhu_admin=${makeSession(config.jwtSecret, "mod@test.vindhu")}`;
    const admin = (method: "GET" | "POST", body?: string, headers: Record<string, string> = {}) => app.inject({
      method, url: "/admin/id-checks", remoteAddress: "192.168.1.5",
      headers: { cookie, host: "api.vindhu.test", ...(body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded" }), ...headers }, ...(body === undefined ? {} : { payload: body }),
    });
    const until = async (period: string) => (await admin("GET")).body.match(new RegExp(`value="${period}"><input type="hidden" name="until" value="([^"]+)"`))![1]!;
    const set = async (period: string, max: number) => admin("POST", `period=${period}&max=${max}&until=${encodeURIComponent(await until(period))}`);
    const usual = config.idCheck!.daily;
    beforeEach(() => { config.idCheck!.daily = 2; });
    afterEach(() => { config.idCheck!.daily = usual; });
    /** The app reads the limits when it starts. */
    const restart = async () => { await app.close(); app = await buildApp({ db, config, matrix, idChecker: checker }); };

    it("stops at it, doesn't talk of next month, and starts over the next day", async () => {
      await restart();
      const p = await person("male");
      await start(await person("male"));
      expect(await left(p)).toBe(true);
      await start(await person("male"));
      expect(await left(p)).toBe(false);
      expect(await start(p)).toMatchObject({ status: 503, body: { error: "try_later" } });
      await vi.waitFor(async () => expect((await notices()).map((n) => n.name)).toEqual(["id-checks-used-up-day"]));
      // One nobody used is free again when it runs out, so a few accounts can't take the whole day for nothing.
      company.seen.set(company.started[0]!, { state: "over", unused: true });
      await db.query("UPDATE id_checks SET expires_at = now(), delete_at = now()");
      await sweep(); await db.query("UPDATE id_checks SET started_at = started_at - interval '3 minutes', looked_at = NULL"); await sweep();
      if ((await db.query("SELECT 1 FROM id_checks WHERE started_at < date_trunc('day', now())")).length === 0) expect(await left(p)).toBe(true);
      await db.query("UPDATE id_checks SET unused = false, started_at = date_trunc('day', now()) - interval '1 second'");
      expect(await left(p)).toBe(true);
      // Yesterday's notice doesn't hold back today's.
      await db.query("UPDATE notices SET sent_at = date_trunc('day', now()) - interval '1 second'");
      await start(await person("male")); await start(await person("male"));
      await vi.waitFor(async () => expect((await notices())[0]!.sent_at.getTime()).toBeGreaterThan(Date.now() - 60_000));
    });

    it("can be raised by a moderator for the day, and is said again when that's used up too", async () => {
      await restart();
      const p = await person("male");
      await start(await person("male")); await start(await person("male"));
      await vi.waitFor(async () => expect(await notices()).toHaveLength(1));
      const before = await admin("GET");
      expect(before.body).toContain("2 of 2 used or still open");
      expect((await set("day", 3)).statusCode).toBe(303);
      expect(await notices()).toEqual([]);
      const after = await admin("GET");
      expect(after.body).toContain("2 of 3 used or still open");
      expect(after.body).toContain("Set by mod@test.vindhu. The usual limit of 2 is back: ");
      expect(await left(p)).toBe(true);
      expect((await start(p)).status).toBe(200);
      await vi.waitFor(async () => expect((await notices()).map((n) => n.name)).toEqual(["id-checks-used-up-day"]));
      // Only for that day.
      await db.query("UPDATE id_check_limits SET since = since - interval '1 day'");
      expect((await admin("GET")).body).toContain("3 of 2 used or still open");
    });

    it("isn't used up by one person", async () => {
      const p = await person("male");
      for (let i = 0; i < 3; i++) {
        expect((await start(p)).status).toBe(200);
        await db.query("UPDATE id_checks SET result = 'dropped', url = NULL WHERE result IS NULL");
      }
      expect(await start(p)).toMatchObject({ status: 503, body: { error: "try_later" } });
      expect((await start(await person("male"))).status).toBe(200);
      await db.query("UPDATE id_checks SET started_at = started_at - interval '1 day'");
      expect((await start(p)).status).toBe(200);
    });

    it("doesn't get past the month's, which can be raised as well", async () => {
      await restart();
      await set("day", 50);
      for (let i = 0; i < 6; i++) expect((await start(await person("male"))).status).toBe(200);
      const p = await person("male");
      expect((await start(p)).body).toEqual({ error: "none_left" });
      expect((await admin("GET")).body).toContain("This month's checks are used up");
      await set("month", 7);
      expect((await admin("GET")).body).toContain("Only 1 left this month");
      expect((await start(p)).status).toBe(200);
      await db.query("UPDATE id_check_limits SET since = since - interval '1 month' WHERE period = 'month'");
      expect(await left(p)).toBe(false);
    });

    it("only takes a sensible number, from a moderator", async () => {
      for (const bad of ["period=day&max=-1", "period=day&max=1.5", "period=day&max=501", "period=day&max=", "period=year&max=5", "max=5", "period=day&max=1e2"]) {
        const res = await admin("POST", `${bad}&until=${encodeURIComponent(await until("day"))}`);
        expect([bad, res.statusCode, res.body.includes("Not saved")]).toEqual([bad, 200, true]);
      }
      expect((await admin("POST", "period=day&max=5", { cookie: "" })).statusCode).toBe(401);
      expect((await admin("POST", "period=day&max=5", { origin: "https://evil.test" })).statusCode).toBe(403);
      expect((await admin("POST", "period=day&max=5", { "cf-connecting-ip": "203.0.113.7" })).statusCode).toBe(404);
      expect(await db.query("SELECT 1 FROM id_check_limits")).toEqual([]);
      const old = await admin("POST", `period=day&max=5&until=${new Date(Date.parse(await until("day")) - 86_400_000).toISOString()}`);
      expect([old.statusCode, old.body.includes("a new day has started")]).toEqual([200, true]);
      expect(await db.query("SELECT 1 FROM id_check_limits")).toEqual([]);
      expect((await set("day", 0)).statusCode).toBe(303);
      expect(await start(await person("male"))).toMatchObject({ status: 503, body: { error: "try_later" } });
    });
  });

  it("tells a moderator when a banned account's card turns up on another one", async () => {
    const reports = () => db.query("SELECT reported, reporter, reason, status, from_id_check, details FROM reports ORDER BY created_at");
    const one = await checked(await person("male"), "B1");
    const two = await person("male");
    // Not banned: nobody is told, as before.
    await start(two);
    says(card("B1", "male"));
    expect(await state(two)).toEqual({ state: "failed" });
    expect(await reports()).toEqual([]);

    expect(await changeBan({ db, config, matrix, log: () => {} }, one.id, true)).toBeNull();
    await start(two);
    says(card("B1", "male"));
    expect(await state(two)).toEqual({ state: "failed" });
    expect(await reports()).toEqual([{ reported: two.id, reporter: null, reason: "other", status: "open", from_id_check: true, details: expect.stringContaining(`/admin/users/${one.id}`) }]);
    await vi.waitFor(async () => expect(await db.query("SELECT name FROM notices")).toEqual([{ name: "report" }]));
    expect(await db.query("SELECT banned, card_hash FROM users WHERE id = $1", [two.id])).toEqual([{ banned: false, card_hash: null }]);

    // Also when the profile says something else than the card, and only once while that report is open.
    // One about their age is about something else.
    const three = await person("female");
    await db.query("INSERT INTO reports (reported, reason, details, from_id_check, created_at) VALUES ($1, 'underage', 'x', true, now() - interval '1 day')", [three.id]);
    for (let i = 0; i < 2; i++) {
      await start(three);
      says(card("B1", "male"));
      expect(await state(three)).toEqual({ state: "mismatch", wrong: ["sex"] });
    }
    expect((await reports()).map((r) => (r as { reported: string }).reported)).toEqual([three.id, two.id, three.id]);
    expect(JSON.stringify(await reports()) + logs.join()).not.toMatch(/B1|card_hash/);
  });

  it("starts none without the key for hashes, and still has the ones there were deleted", async () => {
    const [p, open] = [await person("female"), await person("female")];
    await start(p);
    says(card("K1", "female"));
    company.keeps = true;
    expect(await state(p)).toEqual({ state: "checked" });
    await start(open);
    company.keeps = false;
    await app.close();
    app = await buildApp({ db, config: { ...config, hashKey: null }, matrix, idChecker: checker });
    expect((await call("GET", "/v1/me", p.token)).body.idCheck).toBeNull();
    expect((await start(open)).status).toBe(404);
    await db.query("UPDATE id_checks SET expires_at = now() - interval '1 minute', delete_at = now() - interval '1 minute', started_at = now() - interval '2 hours'");
    company.forgotten = [];
    await sweep();
    await vi.waitFor(() => expect([...company.forgotten].sort()).toEqual([...company.started].sort()));
    expect(await db.query("SELECT 1 FROM id_checks WHERE delete_at IS NOT NULL")).toEqual([]);
  });

  it("isn't offered without a company", async () => {
    const without = await buildApp({ db, config, matrix });
    const p = await person("male");
    const ask = (method: "GET" | "POST", url: string) => without.inject({ method, url, headers: { authorization: `Bearer ${p.token}` }, ...(method === "POST" ? { payload: { agreed: true } } : {}) });
    expect((await ask("GET", "/v1/me")).json().idCheck).toBeNull();
    expect((await ask("POST", "/v1/me/id-check")).json()).toEqual({ error: "not_offered" });
    expect((await ask("GET", "/v1/me/id-check")).json()).toEqual({ state: "none" });
    await without.close();
  });

  it("needs the name on the card", async () => {
    const p = await person("female");
    await start(p);
    says(card("A555", "female", born, "SOMEONE ELSE"));
    expect(await state(p)).toMatchObject({ state: "mismatch" });
    await call("PUT", "/v1/me/profile", p.token, { ...p.profile, displayName: "Else" });
    await start(p);
    says(card("A555", "female", born, "SOMEONE ELSE"));
    expect(await state(p)).toEqual({ state: "checked" });
  });

  it("lets someone be reported and blocked after they deleted their account, and meets them by the card", async () => {
    const [her, before] = [await person("female"), await checked(await person("male"), "B7")];
    await call("POST", `/v1/interests/${her.id}`, before.token);
    expect((await call("DELETE", "/v1/me", before.token)).status).toBe(200);
    const other = await checked(await person("male"), "B7");
    expect((await call("GET", `/v1/profiles/${her.id}`, other.token)).status).toBe(200);
    await call("POST", "/v1/reports", her.token, { userId: before.id, reason: "scam" });
    await call("POST", `/v1/blocks/${before.id}`, her.token);
    expect(await db.query("SELECT reported, left_card FROM reports")).toEqual([{ reported: other.id, left_card: null }]);
    expect((await call("GET", `/v1/profiles/${her.id}`, other.token)).status).toBe(404);
    expect((await call("GET", "/v1/blocks", her.token)).body).toEqual({ blocked: [] });
  });

  it("brings back blocks and reports with the card, whatever the address", async () => {
    const [her, other] = [await person("female"), await person("female")];
    const again = async (p: Person) => {
      const { body: { devCode: code } } = await call("POST", "/v1/auth/email/request", undefined, { email: p.email });
      const { body } = await call("POST", "/v1/auth/email/verify", undefined, { email: p.email, code });
      expect((await call("PUT", "/v1/me/profile", body.token, p.profile)).status).toBe(200);
      return { ...p, token: body.token as string, id: body.userId as string };
    };
    const leave = async (p: Person) => expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
    const sees = async (p: Person) => (await call("GET", `/v1/profiles/${her.id}`, p.token)).status === 200;
    const left = () => db.query("SELECT left_card FROM left_blocks UNION ALL SELECT left_card FROM reports WHERE left_card IS NOT NULL");
    const one = await checked(await person("male"), "B1");
    await call("POST", "/v1/reports", her.token, { userId: one.id, reason: "scam" });
    await call("POST", `/v1/blocks/${one.id}`, her.token);
    // Nobody blocked or reported this one, so nothing of the card is left.
    const fine = await checked(await person("male"), "B9");
    await leave(fine);
    expect(await left()).toEqual([]);
    await leave(one);
    expect(await left()).toHaveLength(2);

    // By address, without a check: and leaving like that doesn't lose the card.
    const two = await again(one);
    expect(await sees(two)).toBe(false);
    // Meanwhile the card is that account's, so it's no way around it either.
    const side = await person("male");
    await start(side);
    says(card("B1", "male"));
    expect(await state(side)).toEqual({ state: "failed" });
    await leave(side);
    await leave(two);

    // Another address: a stranger, until the card says who it is. What came between them ends.
    const three = await person("male");
    expect(await sees(three)).toBe(true);
    await call("POST", `/v1/interests/${her.id}`, three.token);
    expect((await call("POST", `/v1/interests/${three.id}/accept`, her.token)).body.status).toBe("matched");
    await call("POST", `/v1/interests/${other.id}`, three.token);
    await checked(three, "B1");
    expect(await sees(three)).toBe(false);
    expect((await call("GET", "/v1/matches", her.token)).body.matches).toEqual([]);
    expect((await call("GET", "/v1/interests", other.token)).body.interests).toHaveLength(1);
    expect(await db.query("SELECT reported, returned_at IS NOT NULL AS back FROM reports")).toEqual([{ reported: three.id, back: true }]);
    // The old address is still blocked too. Taking the block back is for good, for both.
    const four = await again(one);
    expect(await sees(four)).toBe(false);
    await leave(four);
    await sweep();
    expect(await left()).toHaveLength(1);
    // She isn't told who came back, so trying to take the block back doesn't tell her either.
    expect((await call("DELETE", `/v1/blocks/${three.id}`, her.token)).body).toEqual({ blocked: false });
    expect(await left()).toHaveLength(1);
    await sweep();
    expect(await sees(three)).toBe(false);
    expect((await call("GET", `/v1/profiles/${three.id}`, her.token)).status).toBe(404);
  });

  const back = async (p: Person) => {
    const { body: { devCode: code } } = await call("POST", "/v1/auth/email/request", undefined, { email: p.email });
    const { body } = await call("POST", "/v1/auth/email/verify", undefined, { email: p.email, code });
    expect((await call("PUT", "/v1/me/profile", body.token, p.profile)).status).toBe(200);
    return { ...p, token: body.token as string, id: body.userId as string };
  };
  const leave = async (p: Person) => expect((await call("DELETE", "/v1/me", p.token)).status).toBe(200);
  const blockedBy = async (p: Person) => (await db.query<{ blocked: string }>("SELECT blocked FROM blocks WHERE blocker = $1", [p.id])).map((b) => b.blocked);

  it("holds an account that came back to the card it had", async () => {
    const her = await person("female");
    const one = await checked(await person("male"), "C1");
    await call("POST", `/v1/blocks/${one.id}`, her.token);
    await leave(one);
    const two = await back(one);
    // Someone else's card would leave the first one free, with nothing against it.
    await start(two);
    says(card("C2", "male"));
    expect(await state(two)).toEqual({ state: "failed" });
    await leave(two);
    const three = await checked(await person("male"), "C1");
    expect(await blockedBy(her)).toEqual([three.id]);
    // The old address comes back while the card is with the new one: blocked as well, without the card.
    const four = await back(one);
    expect(await db.query("SELECT card_hash FROM users WHERE id = $1", [four.id])).toEqual([{ card_hash: null }]);
    expect((await blockedBy(her)).sort()).toEqual([three.id, four.id].sort());
  });

  it("finds the card for a ban by the old address, also when only a block had it", async () => {
    const her = await person("female");
    const one = await checked(await person("male"), "F1");
    await call("POST", `/v1/blocks/${one.id}`, her.token);
    await leave(one);
    const other = await checked(await person("male"), "F1");
    const two = await back(one);
    await leave(other);
    expect(await db.query("SELECT card_hash FROM users WHERE id = $1", [two.id])).toEqual([{ card_hash: null }]);
    const cookie = `vindhu_admin=${makeSession(config.jwtSecret, "mod@test.vindhu")}`;
    const res = await app.inject({ method: "POST", url: `/admin/users/${two.id}/ban`, headers: { cookie, host: "api.vindhu.test", origin: "https://api.vindhu.test" } });
    expect(res.statusCode).toBe(303);
    const four = await person("male");
    await start(four);
    says(card("F1", "male"));
    expect(await state(four)).toEqual({ state: "failed" });
  });

  it("a report keeps the card it had when the account leaves with another", async () => {
    const her = await person("female");
    const one = await checked(await person("male"), "G1");
    await call("POST", "/v1/reports", her.token, { userId: one.id, reason: "scam" });
    await db.query("UPDATE reports SET left_card = 'the first card'");
    await leave(one);
    expect(await db.query("SELECT left_card FROM reports")).toEqual([{ left_card: "the first card" }]);
  });

  it("blocks both when the old address and the card come back at once", async () => {
    const her = await person("female");
    const one = await checked(await person("male"), "D1");
    await call("POST", `/v1/blocks/${one.id}`, her.token);
    await call("POST", "/v1/reports", her.token, { userId: one.id, reason: "scam" });
    await leave(one);
    const other = await person("male");
    // As if the card had been taken just before the blocks were looked for.
    await db.query("UPDATE users SET card_hash = (SELECT left_card FROM left_blocks) WHERE id = $1", [other.id]);
    const two = await back(one);
    expect(await blockedBy(her)).toEqual([two.id]);
    await sweep();
    expect((await blockedBy(her)).sort()).toEqual([two.id, other.id].sort());
    expect(await db.query("SELECT reported FROM reports")).toEqual([{ reported: other.id }]);
  });

  describe("deleting the account before being reported or blocked", () => {
    const met = async (n: string) => {
      const her = await person("female");
      const old = await checked(await person("male"), n);
      await call("POST", `/v1/interests/${her.id}`, old.token);
      await leave(old);
      const act = async () => {
        await call("POST", "/v1/reports", her.token, { userId: old.id, reason: "scam" });
        await call("POST", `/v1/blocks/${old.id}`, her.token);
      };
      const reported = async () => (await db.query<{ reported: string | null }>("SELECT reported FROM reports WHERE reporter = $1", [her.id])).map((r) => r.reported);
      return { her, old, act, reported };
    };

    it("a ban takes the card along, also when another account had it when they came back", async () => {
      const { old, act, reported } = await met("F7");
      const side = await checked(await person("male"), "F7");
      const two = await back(old);
      await leave(side);
      await act();
      expect(await reported()).toEqual([two.id]);
      expect(await db.query("SELECT card_hash FROM users WHERE id = $1", [two.id])).toEqual([{ card_hash: null }]);
      expect(await changeBan({ db, config, matrix, log: () => {} }, two.id, true)).toBeNull();
      const three = await person("male");
      await start(three);
      says(card("F7", "male"));
      expect(await state(three)).toEqual({ state: "failed" });
    });

    it("and leaves it to an account that has it", async () => {
      const { old, act } = await met("F8");
      const side = await checked(await person("male"), "F8");
      const two = await back(old);
      await act();
      expect(await changeBan({ db, config, matrix, log: () => {} }, two.id, true)).toBeNull();
      expect(await db.query("SELECT card_hash FROM users WHERE id = $1", [two.id])).toEqual([{ card_hash: null }]);
      expect(await state(side)).toEqual({ state: "checked" });
      // A moderator hears of that one, once, and again when the card is on yet another account.
      const about = async () => (await db.query<{ reported: string; status: string }>("SELECT reported, status FROM reports WHERE from_id_check AND details LIKE $1", [`%/admin/users/${two.id}.%`]));
      expect(await about()).toEqual([{ reported: side.id, status: "open" }]);
      expect(await changeBan({ db, config, matrix, log: () => {} }, two.id, true)).toBeNull();
      expect(await about()).toHaveLength(1);
      expect(await db.query("SELECT banned FROM users WHERE id = $1", [side.id])).toEqual([{ banned: false }]);
      await leave(side);
      const three = await checked(await person("male"), "F8");
      await vi.waitFor(async () => expect(await about()).toEqual([{ reported: three.id, status: "open" }]));
    });

    it("also tells of the account without the card when the one that has it is banned", async () => {
      const { old } = await met("F8b");
      const side = await checked(await person("male"), "F8b");
      const two = await back(old);
      expect(await changeBan({ db, config, matrix, log: () => {} }, side.id, true)).toBeNull();
      expect(await db.query("SELECT reported, status FROM reports WHERE from_id_check AND details LIKE $1", [`%/admin/users/${side.id}.%`])).toEqual([{ reported: two.id, status: "open" }]);
      expect(await db.query("SELECT banned FROM users WHERE id = $1", [two.id])).toEqual([{ banned: false }]);
    });

    it("also when nothing but a stranger's block on the first account is left", async () => {
      const her = await person("female");
      const old = await checked(await person("male"), "F9b");
      await call("POST", `/v1/blocks/${old.id}`, her.token);
      await leave(old);
      const side = await checked(await person("male"), "F9b");
      const two = await back(old);
      await db.query("DELETE FROM left_people");
      const res = await app.inject({ method: "POST", url: `/admin/users/${side.id}/ban`, remoteAddress: "127.0.0.1", headers: { cookie: `vindhu_admin=${makeSession("test-secret", "mod@test.vindhu")}`, "sec-fetch-site": "same-origin" } });
      expect(res.statusCode).toBeLessThan(400);
      expect(await db.query("SELECT reported FROM reports WHERE from_id_check AND details LIKE $1", [`%/admin/users/${side.id}.%`])).toEqual([{ reported: two.id }]);
    });

    it("keeps someone who comes back with their card apart from whoever blocked it on another account, at once", async () => {
      const { old } = await met("F7b");
      const first = await person("female");
      await call("POST", `/v1/reports`, first.token, { userId: old.id, reason: "scam" });
      const her = await person("female");
      const side = await checked(await person("male"), "F7b");
      await call("POST", `/v1/interests/${her.id}`, side.token);
      await call("POST", `/v1/blocks/${side.id}`, her.token);
      await leave(side);
      const two = await back(old);
      expect(await blockedBy(her)).toContain(two.id);
    });

    it("keeps a card that was checked on a later account with the people met on the first one", async () => {
      const her = await person("female");
      const one = await person("male");
      await call("POST", `/v1/interests/${her.id}`, one.token);
      await leave(one);
      const two = await checked(await back(one), "F9b");
      await leave(two);
      await call("POST", `/v1/blocks/${one.id}`, her.token);
      const three = await checked(await person("male"), "F9b");
      expect(await blockedBy(her)).toContain(three.id);
    });

    it("opens a report again that was closed with a ban, once the card turns up elsewhere", async () => {
      const { old, act } = await met("G8");
      const side = await checked(await person("male"), "G8");
      const two = await back(old);
      await leave(side);
      await act();
      // Banned without taking the card along, as before that was done.
      await db.query("UPDATE users SET banned = true WHERE id = $1", [two.id]);
      await db.query("UPDATE reports SET status = 'resolved', closed_at = now(), closed_by = 'moderator' WHERE reported = $1", [two.id]);
      const three = await checked(await person("male"), "G8");
      expect(await db.query("SELECT status, closed_at, closed_by FROM reports WHERE reported = $1", [three.id])).toEqual([{ status: "open", closed_at: null, closed_by: null }]);
    });

    it.each([["first", 0], ["last", 1]])("keeps the card on a block when the account without one is blocked %s", async (_when, at) => {
      const her = await person("female");
      const one = await person("male");
      await call("POST", `/v1/interests/${her.id}`, one.token);
      await leave(one);
      const two = await checked(await back(one), "F9");
      await call("POST", `/v1/interests/${her.id}`, two.token);
      await leave(two);
      const order = [one.id, two.id];
      for (const id of at === 0 ? order : order.reverse()) await call("POST", `/v1/blocks/${id}`, her.token);
      expect(await db.query("SELECT left_card IS NOT NULL AS card FROM left_blocks WHERE blocker = $1", [her.id])).toEqual([{ card: true }]);
      const three = await checked(await person("male"), "F9");
      expect(await blockedBy(her)).toContain(three.id);
    });

    it("doesn't lose the card by signing up again with the old address first", async () => {
      const { her, old, act, reported } = await met("F1");
      const two = await back(old);
      await act();
      expect(await reported()).toEqual([two.id]);
      await leave(two);
      const three = await checked(await person("male"), "F1");
      expect(await blockedBy(her)).toEqual([three.id]);
      expect(await reported()).toEqual([three.id]);
    });

    it("doesn't hide the account with the card behind the one with the address", async () => {
      const { her, old, act, reported } = await met("F2");
      const other = await checked(await person("male"), "F2");
      const two = await back(old);
      await act();
      expect((await blockedBy(her)).sort()).toEqual([other.id, two.id].sort());
      expect(await reported()).toEqual([other.id]);
    });

    it("doesn't let the old address in when the card came back first", async () => {
      const { her, old, act } = await met("F3");
      const other = await checked(await person("male"), "F3");
      await act();
      expect(await blockedBy(her)).toEqual([other.id]);
      const two = await back(old);
      expect((await blockedBy(her)).sort()).toEqual([other.id, two.id].sort());
    });

    it("doesn't lose the card when the account that had it is gone too", async () => {
      const { her, old, act, reported } = await met("F4");
      const other = await checked(await person("male"), "F4");
      const two = await back(old);
      await leave(other);
      await act();
      expect(await reported()).toEqual([two.id]);
      const three = await checked(await person("male"), "F4");
      expect((await blockedBy(her)).sort()).toEqual([two.id, three.id].sort());
      expect(await reported()).toEqual([three.id]);
      await sweep();
      expect(await reported()).toEqual([three.id]);
    });
  });

  it("doesn't tell a wrong guess that the card has an account", async () => {
    await checked(await person("female"), "E1");
    const p = await person("female");
    await start(p);
    says(card("E1", "female", "1991-01-01"));
    expect(await state(p)).toMatchObject({ state: "mismatch" });
  });

  it("goes on with the other blocks when one fails", async () => {
    const [her, other] = [await person("female"), await person("female")];
    const one = await checked(await person("male"), "F1");
    for (const p of [her, other]) await call("POST", `/v1/blocks/${one.id}`, p.token);
    await leave(one);
    const real = db.query;
    db.query = (async (sql: string, params: unknown[] = []) => {
      if (sql.includes("INSERT INTO blocks") && params[0] === her.id) throw new Error("gone");
      return real(sql, params);
    }) as never;
    const two = await checked(await person("male"), "F1");
    expect([await blockedBy(her), await blockedBy(other)]).toEqual([[], [two.id]]);
    db.query = real;
    await sweep();
    expect(await blockedBy(her)).toEqual([two.id]);
  });

  it("gives no new tries for deleting the account, and forgets that after 40 days", async () => {
    let p = await person("male");
    for (let i = 0; i < 5; i++) {
      await start(p);
      says({ state: "over" });
      await state(p);
      await nextDay();
      if (i === 2) { await leave(p); p = await back(p); }
    }
    expect((await start(p)).body).toEqual({ error: "too_many_tries" });
    expect(JSON.stringify(await db.query("SELECT * FROM id_checks"))).not.toContain(p.email);
    await db.query("UPDATE id_checks SET started_at = now() - interval '41 days', delete_at = NULL");
    await sweep();
    expect(await db.query("SELECT 1 FROM id_checks")).toEqual([]);
  });

  it("keeps to the month's limit when many start at once", async () => {
    const many = [];
    for (let i = 0; i < 9; i++) many.push(await person("male"));
    const got = (await Promise.all(many.map((p) => start(p)))).map((r) => r.status).sort();
    expect(got).toEqual([200, 200, 200, 200, 200, 200, 503, 503, 503]);
  });

  it("ends an open check when the account moves to another phone", async () => {
    const p = await person("male");
    await start(p);
    says(card("G1", "male"));
    await db.query("UPDATE users SET tokens_valid_after = now() + interval '1 second' WHERE id = $1", [p.id]);
    await db.query("UPDATE id_checks SET started_at = now() - interval '3 minutes'");
    await sweep();
    expect(await db.query("SELECT result FROM id_checks")).toEqual([{ result: "dropped" }]);
    expect(await db.query("SELECT 1 FROM profiles WHERE id_checked_at IS NOT NULL")).toEqual([]);
  });

  it("keeps at most five phones for each account", async () => {
    const p = await person("male");
    const jwt = (app as unknown as { jwt: { sign(x: object): string } }).jwt;
    const now = Math.floor(Date.now() / 1000);
    await Promise.all(Array.from({ length: 9 }, (_, i) =>
      call("PUT", "/v1/me/notifications", jwt.sign({ sub: p.id, iat: now - i }), { platform: "android", address: `address-of-phone-${i}` })));
    expect(await db.query("SELECT 1 FROM push_devices")).toHaveLength(5);
  });

  it("is on the public pages only where it's offered", async () => {
    const without = await buildApp({ db, config, matrix });
    for (const url of ["/privacy", "/terms", "/delete-account"]) {
      const text = async (from: typeof app) => (await from.inject({ method: "GET", url })).body;
      expect(await text(app)).toMatch(/"Verified" badge/);
      expect(await text(app)).not.toMatch(/undefined|We don't check who people are/);
      expect(await text(without)).not.toMatch(/ID check|Checker|ID number|undefined/);
    }
    expect((await app.inject({ method: "GET", url: "/privacy" })).body).toContain('How Checker handles your ID and selfie is explained in its <a href="https://checker.test/notice/">privacy notice');
    expect((await without.inject({ method: "GET", url: "/terms" })).body).toContain("We don't check who people are, their background");
    await without.close();
  });

  it("Verified people only: neither sees the other, anywhere, unless there's something between them", async () => {
    const [her, him, stranger, admirer, match] = [await person("female"), await person("male"), await person("male"), await person("male"), await person("male")];
    const only = (p: Person, on: boolean) => call("PUT", "/v1/me/checked-only", p.token, { on });
    expect(await only(her, true)).toMatchObject({ status: 409, body: { error: "id_check_required" } });
    await checked(her, "A1");
    await checked(him, "A2");
    const ids = (r: { body: { profiles: { id: string }[] } }) => r.body.profiles.map((p) => p.id).sort();
    const discover = async (p: Person) => ids(await call("GET", "/v1/discover", p.token));
    for (const m of [stranger, admirer]) await call("PUT", `/v1/favorites/${her.id}`, m.token);
    await call("PUT", `/v1/favorites/${stranger.id}`, her.token);
    await call("POST", `/v1/interests/${her.id}`, admirer.token);
    await call("POST", `/v1/interests/${her.id}`, match.token);
    await call("POST", `/v1/interests/${match.id}/accept`, her.token);
    expect(await discover(her)).toEqual([him.id, stranger.id].sort());
    const seen = await call("GET", `/v1/profiles/${her.id}`, stranger.token);
    expect(seen.body).toMatchObject({ idChecked: true });
    expect(JSON.stringify(seen.body)).not.toMatch(/checkedOnly|checked_only|birthDate/);

    expect((await only(her, true)).body).toEqual({ on: true });
    expect((await call("GET", "/v1/me", her.token)).body.profile.checkedOnly).toBe(true);
    expect(await discover(her)).toEqual([him.id]);
    expect(await discover(him)).toEqual([her.id]);
    expect(await discover(stranger)).toEqual([]);
    for (const [from, to] of [[stranger, her], [her, stranger]] as const) {
      expect((await call("GET", `/v1/profiles/${to.id}`, from.token)).status).toBe(404);
      expect((await call("POST", `/v1/interests/${to.id}`, from.token)).status).toBe(404);
      expect((await call("PUT", `/v1/favorites/${to.id}`, from.token)).status).toBe(404);
      expect(ids(await call("GET", "/v1/favorites", from.token))).toEqual([]);
    }
    await call("POST", `/v1/blocks/${her.id}`, stranger.token);
    expect((await call("GET", "/v1/blocks", stranger.token)).body.blocked).toEqual([]);
    // The apps can't take back a block that isn't listed.
    await db.query("DELETE FROM blocks WHERE blocker = $1", [stranger.id]);

    for (const m of [admirer, match]) expect((await call("GET", `/v1/profiles/${her.id}`, m.token)).status).toBe(200);
    expect(ids(await call("GET", "/v1/favorites", admirer.token))).toEqual([her.id]);
    expect((await call("GET", "/v1/interests", her.token)).body.interests).toHaveLength(1);
    expect((await call("POST", `/v1/interests/${admirer.id}/accept`, her.token)).body.status).toBe("matched");
    expect((await call("GET", "/v1/matches", match.token)).body.matches[0].profile.id).toBe(her.id);

    await only(her, false);
    expect(await discover(stranger)).toEqual([her.id]);
    expect(ids(await call("GET", "/v1/favorites", stranger.token))).toEqual([her.id]);
  });
});

describe("a name on a profile and on a card", () => {
  it("fits when each part of it is on the card", () => {
    const fits = ["Test", "test person", "Person", "Test M. Person", "Mid-Name Person", "Midname", "Tést", "Test P", "Te'st", "Person Test"];
    const doesnt = ["Tess", "Test Other", "T", "T P", "Tes", "Person (single)", "🌸", "Test 🌸", "Test Øm", "", "Test 7771234", "Test Test", "Test T", "Test M M", "Test\nPerson",
      // Letters nobody sees apart, or that only look like some.
      "T\u200be\u200bs\u200bt Name", "P\u2060E\u2060T Name", "\u202etseT", "🅹🅾 Test", "🄿 Test", "Ｔｅｓｔ", "ᵀest", "Теst"];
    for (const name of fits) expect([name, nameFits(name, "TEST MID NAME PERSON")]).toEqual([name, true]);
    for (const name of doesnt) expect([name, nameFits(name, "TEST MID NAME PERSON")]).toEqual([name, false]);
    for (const [name, card, fit] of [
      ["Abdul Rahman Hassan", "ABDULRAHMAN MOHAMED HASSAN", true], ["Abdulrahman", "ABDUL RAHMAN MOHAMED", true], ["Hassan Abdul Rahman", "ABDULRAHMAN MOHAMED HASSAN", true],
      // An initial counts once, and a name can't be cut up into something else.
      ["A\u200bm\u200bi\u200bn Ali", "MOHAMED ALI NASIR IBRAHIM", false], ["A.M.I.N Ali", "MOHAMED ALI NASIR IBRAHIM", false], ["M. N. Ali", "MOHAMED ALI NASIR IBRAHIM", true],
      ["Fat Him Ath", "FATHIMATH ALI", false], ["Mid Name", "TEST MIDNAME", false], ["Fathi Math", "FATHIMATH ALI", false], ["Fath M. Imath", "FATHIMATH MOHAMED", false],
      ["Abdul Hai", "ABDULHAI", true], ["Abu Bakr Ali", "ABUBAKR ALI", true], ["Al Hassan", "ALHASSAN", true], ["Nur Aisha", "NURAISHA", true], ["Aminath Ali Didi", "AMINATH ALIDIDI", true],
      ["Bin", "AHMED BIN HASSAN", false], ["Ahmed bin Hassan", "AHMED BIN HASSAN", true], ["ſara", "SARA", false], ["Aliŉasir", "ALI NASIR", false],
      ["....Ali", "ALI", false], ["Ali ---", "ALI", false], ["Mohamed\u00a0 Ali ", "MOHAMED ALI", true], ["Saʼid Ma`sood", "SAID MASOOD", true], ["Miħael Groß", "MIHAEL GROẞ", true],
      // The name in two scripts, and letters without a plain form of their own.
      ["Mohamed Ali", "MOHAMED ALI މުހައްމަދު ޢަލީ", true], ["Soren", "SØREN", true], ["Søren", "SOREN", true],
    ] as const) expect([name, card, nameFits(name, card)]).toEqual([name, card, fit]);
    expect(nameFits("Test", "")).toBe(false);
  });
});

describe("Didit, through the relay", () => {
  const secret = "a-secret-of-the-right-length-0123456789";
  const env = { SECRET_SHA256: createHash("sha256").update(secret).digest("hex") };
  const id = "4c5c7f3a-1f82-4f3b-8d8e-1a8d2d2f9b7a";
  const token = "0123456789abcdef0123456789abcdef";
  const warnings: string[] = [];
  const relay = () => new Relay("https://relay.vindhu.test", secret, (m) => warnings.push(m));
  const didit = () => new DiditChecker({ apiKey: "key-1", workflowId: "w-1", country: "UTO", cardName: "Utopian ID card", relay: relay() });
  let out: { url: string; init: RequestInit & { headers: Headers } }[] = [];
  let answer: () => Response = () => Response.json({});
  let instead: Response | null = null;

  beforeAll(() => {
    // The server's requests go to the relay, and the relay's own to `answer`.
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
      if (String(url).startsWith("https://relay.vindhu.test/")) return instead ?? worker.fetch(new Request(url, init), env);
      out.push({ url: String(url), init: init as never });
      return answer();
    });
  });
  afterEach(() => { out = []; instead = null; warnings.length = 0; });
  afterAll(() => vi.unstubAllGlobals());

  const card = { status: "Approved", document_type: "Identity Card", document_number: "a-123 456", issuing_state: "UTO", date_of_birth: "1990-05-12", gender: "F", full_name: "TEST PERSON", warnings: [{ risk: "ADDRESS_NOT_PROCESSED" }] };
  const decision = (over: object = {}) => ({
    session_id: id, vendor_data: token, workflow_id: "in another form", status: "Approved",
    id_verifications: [card], liveness_checks: [{ status: "Approved" }], face_matches: [{ status: "Approved" }], ...over,
  });
  const look = (json: object, status = 200) => { answer = () => Response.json(json, { status }); return didit().look(id, token); };

  it("starts a check without telling Didit anything about the person", async () => {
    answer = () => Response.json({ session_id: id, url: "https://verify.didit.me/session/abc" }, { status: 201 });
    expect(await didit().start(token, "https://api.vindhu.test/id-check-done")).toEqual({ sessionId: id, url: "https://verify.didit.me/session/abc" });
    expect(out[0]!.url).toBe("https://verification.didit.me/v3/session/");
    expect(Object.fromEntries(out[0]!.init.headers)).toEqual({ "content-type": "application/json", "x-api-key": "key-1", "user-agent": "vindhu" });
    expect(JSON.parse(new TextDecoder().decode(out[0]!.init.body as ArrayBuffer))).toEqual({
      workflow_id: "w-1", vendor_data: token, callback: "https://api.vindhu.test/id-check-done", session_expiration_time: 3600,
    });
    for (const url of ["http://verify.didit.me/x", "https://didit.me.evil.test/x", "https://evildidit.me/x", "https://a@verify.didit.me/x", "https://:b@verify.didit.me/x", "https://evil.test\\@verify.didit.me/x", "javascript:alert(1)", 5]) {
      answer = () => Response.json({ session_id: id, url }, { status: 201 });
      await expect(didit().start(token, "x")).rejects.toThrow("isn't what it should be");
    }
  });

  it("only takes a clear yes for a yes", async () => {
    const yes = { state: "yes", card: { number: "A123456", name: "TEST PERSON", birthDate: "1990-05-12", gender: "female" } };
    expect(await look(decision())).toEqual(yes);
    expect(out[0]!.init).toMatchObject({ method: "GET", body: undefined });
    expect(await look(decision({ status: "APPROVED", id_verifications: [{ status: "Declined" }, card, card] }))).toEqual(yes);
    // Whatever doesn't come back in the form we expect must be findable in the log: only the name of the part.
    const cards = (c: object) => ({ id_verifications: [{ ...card, ...c }] });
    for (const [why, no] of [
      ["declined", { status: "Declined" }], ["in review", { status: "In Review" }], ["id", { id_verifications: null }], ["id", { id_verifications: [] }],
      ["liveness", { liveness_checks: null }], ["face", { face_matches: [{ status: "Declined" }] }], ["id", cards({ status: "In Review" })],
      ["document_type", cards({ document_type: "Passport" })], ["issuing_state", cards({ issuing_state: "ESP" })], ["document_number", cards({ document_number: null })],
      ["date_of_birth", cards({ date_of_birth: null })], ["date_of_birth", cards({ date_of_birth: "12/05/1990" })], ["date_of_birth", cards({ date_of_birth: "1990-13-40" })], ["date_of_birth", cards({ date_of_birth: "1990-02-30" })],
      ["gender", cards({ gender: "U" })], ["name", cards({ full_name: null })], ["cards differ", { id_verifications: [card, { ...card, document_number: "B999999" }] }],
    ] as const) expect([no, await look(decision(no))]).toEqual([no, { state: "no", why }]);
    // One that runs out today is still good, and without a date we can read Didit's own check has to do.
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    for (const until of [day(0), day(400), null, "", "31/01/2020", "2020-02-31"]) expect([until, await look(decision(cards({ expiration_date: until })))]).toEqual([until, yes]);
    expect(await look(decision(cards({ expiration_date: day(-3) })))).toEqual({ ...yes, card: { ...yes.card, expired: true } });
    expect(await look(decision({ id_verifications: [card, { ...card, expiration_date: "2020-01-31" }] }))).toEqual({ ...yes, card: { ...yes.card, expired: true } });
    // Without the full name the two halves do, and the same card may be read a letter apart.
    expect(await look(decision({ id_verifications: [{ ...card, full_name: null, first_name: "TEST", last_name: "PERSON" }, { ...card, full_name: "TEST PERSOM" }] }))).toEqual(yes);
    expect(await look(decision({ status: "Not Started" }))).toEqual({ state: "open", unused: true });
    for (const none of [null, undefined, []]) expect(await look(decision({ status: "Expired", id_verifications: none, liveness_checks: none, face_matches: none }))).toEqual({ state: "over", unused: true });
    expect(await look(decision({ status: "Expired" }))).toEqual({ state: "over", unused: false });
    expect(await look(decision({ status: "Expired", id_verifications: [{ status: "Approved" }] }))).toEqual({ state: "over", unused: false });
    expect(await look(decision({ status: "Expired", id_verifications: [{ status: "Not Finished" }], liveness_checks: null, face_matches: [] }))).toEqual({ state: "over", unused: true });
    // Opened, but no part of it finished. Without the parts it counts as used.
    const parts = (id: object[], live: object[] = [], face: object[] = []) => ({ id_verifications: id, liveness_checks: live, face_matches: face });
    for (const [status, state] of [["In Progress", "open"], ["Abandoned", "over"]] as const) {
      for (const none of [parts([{ status: "Not Finished" }]), parts([{ status: "Not Finished" }], [{ status: "NOT FINISHED" }], [{ status: "Not Started" }])]) expect(await look(decision({ status, ...none }))).toEqual({ state, unused: true });
      for (const some of [parts([{ status: "Declined" }]), parts([{ status: "Approved" }], [{ status: "Not Finished" }]), parts(["?"] as never), parts([]), parts([{}]), { id_verifications: null, liveness_checks: [], face_matches: [] }]) {
        expect(await look(decision({ status, ...some }))).toEqual({ state, unused: false });
      }
    }
    for (const status of ["In Progress", "Awaiting User", "Resubmitted"]) expect(await look(decision({ status }))).toEqual({ state: "open", unused: false });
    for (const status of ["Abandoned", "Kyc Expired"]) expect(await look(decision({ status }))).toEqual({ state: "over", unused: false });
    expect(await look({ detail: "Not found." }, 404)).toEqual({ state: "over" });
  });

  it("throws at anything else, without a word of the answer", async () => {
    for (const other of [{ vendor_data: "f".repeat(32) }, { session_id: "x" }, { status: "New Status" }]) {
      await expect(look(decision(other))).rejects.toThrow(/^Didit (showed a different check|gave a status we don't know)$/);
    }
    for (const status of [400, 401, 403, 429, 500]) await expect(look(decision(), status)).rejects.toThrow(`Didit didn't show a check: ${status}`);
    // From the relay or Cloudflare rather than Didit: even a 404 or a 200 means nothing.
    for (const status of [200, 404, 502]) {
      instead = Response.json({ deleted: 1 }, { status });
      await expect(didit().look(id, token)).rejects.toThrow(`relay ${status}`);
      instead = Response.json({ deleted: 1 }, { status });
      await expect(didit().forget(token)).rejects.toThrow(`relay ${status}`);
    }
  });

  it("deletes the person, not only the check", async () => {
    answer = () => Response.json({ deleted: 1, deleted_verifications: 1 });
    await didit().forget(token);
    expect([out[0]!.url, new TextDecoder().decode(out[0]!.init.body as ArrayBuffer)]).toEqual(["https://verification.didit.me/v3/users/delete/", `{"vendor_data_list":["${token}"]}`]);
    answer = () => Response.json({ deleted: 0 }); // already gone
    await didit().forget(token);
    for (const [body, status] of [[{ detail: "x" }, 409], [{}, 503], [{}, 200]] as const) {
      answer = () => Response.json(body, { status });
      await expect(didit().forget(token)).rejects.toThrow("Didit didn't delete a check");
    }
  });

  it("the relay lets through those three and nothing else", async () => {
    const ask = async (method: string, path: string, body?: string) =>
      (await worker.fetch(new Request(`https://relay.vindhu.test/didit${path}`, { method, body, headers: { "x-relay-secret": secret } }), env)).status;
    answer = () => Response.json({});
    for (const [method, path, body] of [
      ["GET", "/v3/session/"], ["GET", "/v3/sessions/"], ["GET", "/v3/users/"], ["POST", `/v3/session/${id}/decision/`, "{}"], ["DELETE", `/v3/session/${id}/delete/`], ["GET", `/v3/session/${id}/decision/?a=b`],
      ["GET", "/v3/session/../users/"], ["PATCH", "/v3/session/", "{}"], ["GET", "/v3/users/delete/"],
      ["POST", "/v3/users/delete/", '{"delete_all":true}'], ["POST", "/v3/users/delete/", "{}"], ["POST", "/v3/users/delete/", `{"vendor_data_list":["${token}"],"delete_all":true}`],
      ["POST", "/v3/users/delete/", `{"vendor_data_list":["${token}","${token}"]}`], ["POST", "/v3/users/delete/", '{"vendor_data_list":["x"]}'],
    ] as const) expect([method, path, body, await ask(method, path, body)]).toEqual([method, path, body, 404]);
    expect(out).toEqual([]);
    // The others still only take what they did.
    expect((await worker.fetch(new Request("https://relay.vindhu.test/google-auth/token", { headers: { "x-relay-secret": secret } }), env)).status).toBe(404);
  });

  it("is off without the relay or with half its settings, and says so without showing them", () => {
    const env = { DIDIT_API_KEY: "sk_very_secret", DIDIT_WORKFLOW_ID: "w-1", ID_CHECK_COUNTRY: "UTO" };
    const warn = (m: string) => warnings.push(m);
    const settings = parseIdCheck(env, warn);
    expect(settings).toMatchObject({ country: "UTO", monthly: 30, daily: 10, cardName: "national ID card" });
    expect(openIdChecker(settings, relay(), warn)?.by).toBe("Didit");
    expect(warnings).toEqual([]);
    expect(parseIdCheck({}, warn)).toBeNull();
    expect(warnings).toEqual([]);
    for (const none of [null, "unusable"] as const) expect(openIdChecker(settings, none, warn)).toBeUndefined();
    for (const wrong of [{ DIDIT_WORKFLOW_ID: "" }, { ID_CHECK_COUNTRY: "Utopia" }, { ID_CHECK_MONTHLY_LIMIT: "many" }, { ID_CHECK_DAILY_LIMIT: "-1" }, { DIDIT_API_KEY: "a b" }]) expect(parseIdCheck({ ...env, ...wrong }, warn)).toBeNull();
    expect(warnings).toHaveLength(7);
    expect(warnings.join()).not.toContain("secret");
  });
});
