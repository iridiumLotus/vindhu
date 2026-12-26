import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, type Db } from "../src/db.js";
import { cardHash, HashKeyError, readHashKey, useHashKey } from "../src/hashKey.js";

const key = randomBytes(32);
/** As it was made before there was a key. */
const older = (number: string) => createHmac("sha256", "pepper").update(`id-card:UTO:${number}`).digest("hex");
const newer = (number: string, k = key) => cardHash(k, "pepper", "UTO", number);

describe("the key file", () => {
  const dir = mkdtempSync(join(tmpdir(), "vindhu-key-"));
  const file = (text: string) => { const path = join(dir, "key"); writeFileSync(path, text); return path; };
  afterEach(() => vi.restoreAllMocks());

  it("is 64 hex digits, or there is none", () => {
    expect(readHashKey(undefined)).toBeNull();
    expect(readHashKey("  ")).toBeNull();
    expect(readHashKey(file(`${key.toString("hex")}\n`))).toEqual(key);
  });

  it("stops everything when it's set but wrong, without showing what's in it", () => {
    // Docker makes a folder of a file that isn't there.
    expect(() => readHashKey(dir)).toThrow("HASH_KEY_FILE can't be read");
    expect(() => readHashKey(join(dir, "none"))).toThrow("HASH_KEY_FILE can't be read (ENOENT)");
    for (const text of ["", key.toString("hex").slice(1), `${key.toString("hex")}0`, "secret".repeat(11)]) {
      let said = "";
      try { readHashKey(file(text)); } catch (e) { said = (e as Error).message; }
      expect(said).toBe("HASH_KEY_FILE has to hold 64 hex digits (openssl rand -hex 32)");
    }
    rmSync(dir, { recursive: true });
  });
});

describe("hashes with the key", () => {
  let db: Db;
  let people = 0;
  beforeEach(async () => {
    const pg = new PGlite();
    db = {
      query: async (sql, params = []) => (await pg.query(sql, params as unknown[])).rows as never,
      exec: async (sql) => void (await pg.exec(sql)), close: () => pg.close(),
    };
    await migrate(db);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(async () => { vi.restoreAllMocks(); await db.close(); });

  async function person(card: string | null, badge = card !== null) {
    const [{ id }] = await db.query<{ id: string }>("INSERT INTO users (email, card_hash) VALUES ($1, $2) RETURNING id", [`p${++people}@test`, card]);
    await db.query(
      `INSERT INTO profiles (user_id, display_name, gender, birth_date, atoll, island, marital_status, id_checked_at, full_name, checked_only)
       VALUES ($1, 'Test', 'male', '1990-01-01', 'a', 'i', 'divorced', CASE WHEN $2 THEN now() END, CASE WHEN $2 THEN 'Test Person' END, $2)`, [id, badge]);
    return id;
  }
  const card = async (id: string) => (await db.query<{ card_hash: string | null }>("SELECT card_hash FROM users WHERE id = $1", [id]))[0].card_hash;
  const badge = async (id: string) => (await db.query("SELECT id_checked_at IS NOT NULL AS badge, full_name, checked_only FROM profiles WHERE user_id = $1", [id]))[0];

  it("needs both secrets, the country and the number", () => {
    const one = newer("A1");
    expect(one).toMatch(/^k1:[0-9a-f]{64}$/);
    expect(newer("A1")).toBe(one);
    expect(new Set([one, newer("A2"), newer("A1", randomBytes(32)), cardHash(key, "other", "UTO", "A1"), cardHash(key, "pepper", "XXX", "A1")]).size).toBe(5);
    expect(one).not.toContain(older("A1"));
  });

  it("brings every older hash along, once, and leaves nothing of them", async () => {
    const [her, him, nobody] = [await person(older("A1")), await person(older("A2")), await person(null)];
    await db.query("INSERT INTO left_blocks (blocker, left_hash, left_card, listed, created_at) VALUES ($1, 'h', $2, true, now()), ($1, 'i', NULL, true, now())", [her, older("A3")]);
    await db.query("INSERT INTO reports (reporter, reason, left_hash, left_card) VALUES ($1, 'scam', 'h', $2), ($1, 'scam', NULL, NULL)", [her, older("A3")]);
    await db.query("INSERT INTO left_people (left_id, user_id, left_hash, left_card, matched, declined) VALUES (gen_random_uuid(), $1, 'h', $2, true, false)", [her, older("A3")]);
    await useHashKey(db, key);
    const all = async () => [
      await card(her), await card(him), await card(nobody),
      ...(await db.query<{ c: string }>("SELECT left_card AS c FROM left_blocks ORDER BY left_hash")).map((r) => r.c),
      ...(await db.query<{ c: string }>("SELECT left_card AS c FROM reports ORDER BY left_card")).map((r) => r.c),
      ...(await db.query<{ c: string }>("SELECT left_card AS c FROM left_people")).map((r) => r.c),
    ];
    const after = [newer("A1"), newer("A2"), null, newer("A3"), null, newer("A3"), null, newer("A3")];
    expect(await all()).toEqual(after);
    expect(await badge(her)).toEqual({ badge: true, full_name: "Test Person", checked_only: true });
    await useHashKey(db, key);
    expect(await all()).toEqual(after);
  });

  it("clears the older ones out of PostgreSQL's notes, and tries that again until it worked", async () => {
    for (let n = 0; n < 60; n++) await person(older(`S${n}`));
    // Notes about rows that are gone by now stay too.
    const [her] = await db.query<{ id: string }>("SELECT id FROM users LIMIT 1");
    await db.query("INSERT INTO left_blocks (blocker, left_hash, left_card, listed, created_at) SELECT $1, n, md5(n::text), true, now() FROM generate_series(1, 60) n", [her.id]);
    await db.exec("ANALYZE users; ANALYZE left_blocks; DELETE FROM left_blocks");
    const notes = () => db.query("SELECT 1 FROM pg_stats WHERE tablename IN ('users', 'left_blocks') AND attname IN ('card_hash', 'left_card')");
    const dirty = async () => (await db.query<{ dirty: boolean }>("SELECT dirty FROM hash_key_check"))[0].dirty;
    expect(await notes()).toHaveLength(2);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = db.query;
    db.query = (async (sql: string, params?: unknown[]) => {
      if (sql.startsWith("VACUUM")) throw new Error("stopped");
      return real(sql, params);
    }) as Db["query"];
    await useHashKey(db, key);
    expect([await dirty(), warned.mock.calls.length]).toEqual([true, 1]);
    db.query = real;
    await useHashKey(db, key);
    expect([await dirty(), warned.mock.calls.length, await notes()]).toEqual([false, 1, []]);
    // The one card to one account rule came through it.
    await expect(person(newer("S1"))).rejects.toThrow();
  });

  it("keeps one card to one account when an older server ran in between", async () => {
    const first = await person(older("B1"));
    await useHashKey(db, key);
    // The older server doesn't recognise the first one's hash, so the second gets the badge as well.
    const [second, third] = [await person(older("B1")), await person(older("B2"))];
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    await useHashKey(db, key);
    expect([await card(first), await card(second), await card(third)]).toEqual([newer("B1"), null, newer("B2")]);
    expect(await badge(first)).toMatchObject({ badge: true });
    expect(await badge(second)).toEqual({ badge: false, full_name: null, checked_only: false });
    expect(await badge(third)).toMatchObject({ badge: true });
    expect(warned.mock.calls.join()).toContain("1 account(s)");
    expect(warned.mock.calls.join()).not.toMatch(/[0-9a-f]{16}/);
  });

  it("refuses another key, or none, and changes nothing then", async () => {
    await useHashKey(db, null); // A server that never had one.
    const her = await person(older("C1"));
    await useHashKey(db, key);
    const later = await person(older("C2"));
    await expect(useHashKey(db, randomBytes(32))).rejects.toThrow(HashKeyError);
    await expect(useHashKey(db, null)).rejects.toThrow(HashKeyError);
    expect([await card(her), await card(later)]).toEqual([newer("C1"), older("C2")]);
    const [kept] = await db.query<{ value: string }>("SELECT value FROM hash_key_check");
    expect(kept.value).not.toContain(key.toString("hex"));
  });
});
