import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Db } from "./db.js";

/**
 * There are few enough ID card numbers to try them all, so a hash of one is only as safe as the secret
 * in it. OTP_PEPPER is one of the settings, and those tend to be backed up right beside the database. This
 * key is a file of its own (HASH_KEY_FILE) that is kept out of the backups: without it, nothing can be tried.
 */

/** The key: 32 random bytes, written as 64 hex digits. Null when none is set. The messages never hold what's in the file. */
export function readHashKey(path: string | undefined): Buffer | null {
  const file = path?.trim();
  if (!file) return null;
  let text: string;
  try {
    text = readFileSync(file, "utf8").trim();
  } catch (e) {
    throw new Error(`HASH_KEY_FILE can't be read (${(e as { code?: string }).code ?? "unknown"})`);
  }
  if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error("HASH_KEY_FILE has to hold 64 hex digits (openssl rand -hex 32)");
  return Buffer.from(text, "hex");
}

/** A key of its own for each use, so that a hash made for one says nothing about another. */
const keyFor = (key: Buffer, use: string) => Buffer.from(hkdfSync("sha256", key, "", `vindhu ${use}`, 32));

/** How the hashes with the key begin; the ones from before it are plain hex. */
const WITH_KEY = "k1:";

/** What's kept of an ID card's number. Made from the older hash, so that those could be brought along without the number. */
export function cardHash(key: Buffer, pepper: string, country: string, number: string): string {
  return withKey(key, createHmac("sha256", pepper).update(`id-card:${country}:${number}`).digest("hex"));
}

const withKey = (key: Buffer, older: string) => WITH_KEY + createHmac("sha256", keyFor(key, "id card")).update(older).digest("hex");

/** Starting any further would do harm that can't be undone, and trying again wouldn't help. */
export class HashKeyError extends Error {}

/**
 * Before anything else uses the database: makes sure this is the key its hashes were made with, and
 * brings older ones along. With another key nobody's card would be recognised, and one card could have
 * several accounts.
 */
export async function useHashKey(db: Db, key: Buffer | null): Promise<void> {
  const [kept] = await db.query<{ value: string }>("SELECT value FROM hash_key_check");
  if (!key) {
    if (kept) throw new HashKeyError("This database needs its HASH_KEY_FILE, and none is set.");
    return;
  }
  const value = createHmac("sha256", keyFor(key, "check")).update("check").digest("hex");
  if (kept && !(kept.value.length === value.length && timingSafeEqual(Buffer.from(kept.value), Buffer.from(value)))) {
    throw new HashKeyError("HASH_KEY_FILE isn't the key this database was used with. Put the right one back.");
  }
  if (!kept) await db.query("INSERT INTO hash_key_check (value) VALUES ($1)", [value]);
  await bringAlong(db, key);
  await cleanUp(db);
}

async function bringAlong(db: Db, key: Buffer): Promise<void> {
  const older = (await db.query<{ hash: string }>(
    `SELECT card_hash AS hash FROM users WHERE card_hash NOT LIKE '${WITH_KEY}%'
     UNION SELECT left_card FROM left_blocks WHERE left_card NOT LIKE '${WITH_KEY}%'
     UNION SELECT left_card FROM reports WHERE left_card NOT LIKE '${WITH_KEY}%'
     UNION SELECT left_card FROM left_people WHERE left_card NOT LIKE '${WITH_KEY}%'`,
  )).map((r) => r.hash);
  if (older.length === 0) return;
  // All in one statement, so never half of them. While an older version of this server was running
  // again, it didn't recognise the cards of accounts that have a hash with the key. If one of those cards
  // got a second account a badge meanwhile, that account loses it: one card is one account.
  const [{ twice }] = await db.query<{ twice: number }>(
    `WITH hashes AS (
       SELECT * FROM unnest($1::text[], $2::text[]) AS h(old, new)
     ), cards AS (
       SELECT u.id, h.new, EXISTS (SELECT 1 FROM users o WHERE o.card_hash = h.new) AS taken FROM users u JOIN hashes h ON h.old = u.card_hash
     ), held AS (
       UPDATE users u SET card_hash = CASE WHEN NOT c.taken THEN c.new END FROM cards c WHERE u.id = c.id
     ), badges AS (
       UPDATE profiles p SET id_checked_at = NULL, checked_only = false, full_name = NULL FROM cards c WHERE p.user_id = c.id AND c.taken
     ), blocks AS (
       UPDATE left_blocks l SET left_card = h.new FROM hashes h WHERE l.left_card = h.old
     ), reported AS (
       UPDATE reports r SET left_card = h.new FROM hashes h WHERE r.left_card = h.old
     ), people AS (
       UPDATE left_people l SET left_card = h.new FROM hashes h WHERE l.left_card = h.old
     ), noted AS (
       UPDATE hash_key_check SET dirty = true
     )
     SELECT count(*)::int AS twice FROM cards WHERE taken`,
    [older, older.map((h) => withKey(key, h))],
  );
  console.log(`HASH_KEY_FILE: ${older.length} older ID card hash(es) now need the key.`);
  if (twice > 0) console.warn(`${twice} account(s) had a card that another account already has, and lost the badge.`);
}

/**
 * The old hashes stay in the tables' files until those are written anew, and backups may copy the
 * files. PostgreSQL's notes on what's in each column (pg_statistic) have some of them as well: setting
 * a column's type drops those, even to the type it has. Tried again at every start until it has worked.
 */
async function cleanUp(db: Db): Promise<void> {
  const [{ dirty }] = await db.query<{ dirty: boolean }>("SELECT dirty FROM hash_key_check");
  if (!dirty) return;
  try {
    // Anyone else's VACUUM of pg_statistic is skipped with no more than a notice.
    const [{ may }] = await db.query<{ may: boolean }>("SELECT pg_has_role(datdba, 'USAGE') AS may FROM pg_database WHERE datname = current_database()");
    if (!may) throw new Error("the API's login doesn't own the database");
    for (const [table, column] of [["users", "card_hash"], ["left_blocks", "left_card"], ["reports", "left_card"], ["left_people", "left_card"]]) {
      await db.query(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE text`);
      await db.query(`VACUUM (FULL) ${table}`);
    }
    await db.query("VACUUM (FULL) pg_catalog.pg_statistic");
    await db.query("UPDATE hash_key_check SET dirty = false");
  } catch (e) {
    const { code, message } = e as { code?: string; message: string };
    console.warn(`Older ID card hashes may still be in the database's files: cleaning up failed (${code ?? message}). It's tried again at the next start.`);
  }
}
