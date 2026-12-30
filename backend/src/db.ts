import pg from "pg";
import { inboxKey, PROTON_DOMAINS } from "./emailProviders.js";

/** Minimal database surface so tests can run on PGlite and production on node-postgres. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

// Postgres `date` values stay "YYYY-MM-DD" strings. node-postgres would otherwise turn them into
// local-midnight Dates, which shift by a day when converted back on a server east of UTC.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

export function pgDb(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // A connection can break while nobody uses it, for example when the database restarts. Without a
  // listener Node ends the whole server then; the pool opens a new connection for the next query anyway.
  pool.on("error", (e) => console.error(`database connection lost (${e.message})`));
  return {
    async query(sql, params = []) {
      const r = await pool.query(sql, params as unknown[]);
      return r.rows;
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

/**
 * Whether two profiles, `a` and `b` in the query, can meet: people looking for friends with their own
 * gender, everyone else with the opposite one. The one rule for Discover and everything after it.
 */
export const canMeet = (a: string, b: string) => `(${a}.friends = ${b}.friends AND (${a}.gender = ${b}.gender) = ${a}.friends)`;

export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text UNIQUE,
  banned      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name    text NOT NULL,
  gender          text NOT NULL CHECK (gender IN ('male', 'female')),
  birth_date      date NOT NULL,
  atoll           text NOT NULL,
  island          text NOT NULL,
  job             text NOT NULL DEFAULT '',
  education       text NOT NULL DEFAULT '',
  height_cm       int,
  marital_status  text NOT NULL CHECK (marital_status IN ('never_married', 'divorced', 'widowed')),
  about           text NOT NULL DEFAULT '',
  looking_for     text NOT NULL DEFAULT 'marriage',
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS interests (
  from_user   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_user, to_user)
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, target_id)
);

-- user_a < user_b so each pair has exactly one row.
CREATE TABLE IF NOT EXISTS matches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_a, user_b),
  CHECK (user_a < user_b)
);

CREATE TABLE IF NOT EXISTS blocks (
  blocker     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker, blocked)
);

-- Sign-in is by email. Older databases also had phone sign-in; remove it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email text UNIQUE;
ALTER TABLE users DROP COLUMN IF EXISTS phone;
DROP TABLE IF EXISTS otp_codes;
-- The inbox behind the address (see inboxKey), so "a.b+c@gmail.com" can't be a second account. Not
-- unique: accounts made before this may share one.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_key text;
CREATE INDEX IF NOT EXISTS users_email_key ON users (email_key);

CREATE TABLE IF NOT EXISTS email_codes (
  email       text PRIMARY KEY,
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0
);

-- Optional anonymity, more marital statuses, and what someone is looking for.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS name_hidden boolean NOT NULL DEFAULT false;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_marital_status_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_marital_status_check
  CHECK (marital_status IN ('never_married', 'divorced', 'widowed', 'married'));
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_looking_for_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_looking_for_check
  CHECK (looking_for IN ('marriage', 'second_wife', 'third_wife', 'fourth_wife', 'not_sure', 'friendship'));

-- The flower art someone picked for their card (0-14); null means the art generated from their id.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS art smallint CHECK (art BETWEEN 0 AND 14);
-- Sea scenes added as 15-24 (the column's own check above only applies when the column is first created).
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_art_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_art_check CHECK (art BETWEEN 0 AND 24);
-- Colour shift for that art, as a hue rotation in degrees; null keeps the original colours.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS art_hue smallint CHECK (art_hue BETWEEN 0 AND 359);

-- Taking a break: not in Discover, and nobody new can reach them. Matches and chats go on as before.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false;

-- user_id has shared their real name with to_user (only meaningful between matches).
CREATE TABLE IF NOT EXISTS name_shares (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, to_user)
);

-- matrix_claimed: the app has replaced its one-time Matrix password with its own.
ALTER TABLE users ADD COLUMN IF NOT EXISTS matrix_claimed boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS matrix_reset_at timestamptz;
-- The sign-in (its token's iat) that last set up chat. Only that one may try again if it didn't finish.
ALTER TABLE users ADD COLUMN IF NOT EXISTS matrix_setup_iat double precision;

-- Sign-ins from before this moment no longer work (set when a newer one sets up or moves chat).
ALTER TABLE users ADD COLUMN IF NOT EXISTS tokens_valid_after timestamptz;

-- Which version of the terms of use someone agreed to, and when (see TERMS_VERSION).
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;

-- evidence holds messages the reporter's own app decrypted and chose to share.
CREATE TABLE IF NOT EXISTS reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter    uuid REFERENCES users(id) ON DELETE SET NULL,
  reported    uuid REFERENCES users(id) ON DELETE SET NULL,
  reason      text NOT NULL,
  details     text NOT NULL DEFAULT '',
  evidence    jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Sign-in codes sent and wrong codes entered, per email, for rate limits that survive new
-- code requests. Rows older than a day are deleted.
CREATE TABLE IF NOT EXISTS email_code_events (
  email  text NOT NULL,
  kind   text NOT NULL,
  at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_code_events_email_at ON email_code_events (email, at);
CREATE INDEX IF NOT EXISTS email_code_events_at ON email_code_events (at);
-- 'refused': a sign-in step turned away by a limit (to tell people from scripts). Past the global
-- mail limit: 'suppressed' (no email) and 'sent_over_cap' (an email to an existing account).
ALTER TABLE email_code_events DROP CONSTRAINT IF EXISTS email_code_events_kind_check;
ALTER TABLE email_code_events ADD CONSTRAINT email_code_events_kind_check CHECK (kind IN ('sent', 'failed', 'refused', 'suppressed', 'sent_over_cap'));

-- Moderation: a report stays open until a moderator resolves or dismisses it in /admin.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'open';
ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_status_check;
ALTER TABLE reports ADD CONSTRAINT reports_status_check CHECK (status IN ('open', 'resolved', 'dismissed'));
ALTER TABLE reports ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS closed_by text;
CREATE INDEX IF NOT EXISTS reports_status_created ON reports (status, created_at);
ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at timestamptz;

-- Moderation sign-in: wrong emails and codes per address, and addresses banned for too many.
CREATE TABLE IF NOT EXISTS admin_strikes (
  ip  text NOT NULL,
  at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_strikes_ip_at ON admin_strikes (ip, at);
-- When a moderator email last went out, per kind ('report'), so they go out at most every so often.
CREATE TABLE IF NOT EXISTS notices (
  name     text PRIMARY KEY,
  sent_at  timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_bans (
  ip     text PRIMARY KEY,
  until  timestamptz NOT NULL
);

-- Optional "more about you" answers (smoking, children, ...) and up to five interests.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS interests text[] NOT NULL DEFAULT '{}';

-- One chat room per match: a room can't be recorded for two matches (the older one keeps it).
UPDATE matches m SET room_id = NULL
WHERE m.room_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM matches o WHERE o.room_id = m.room_id AND (o.created_at, o.id) < (m.created_at, m.id));
CREATE UNIQUE INDEX IF NOT EXISTS matches_room_id_unique ON matches (room_id) WHERE room_id IS NOT NULL;

-- Chat rooms still to delete after an unmatch, a block or a deleted account (retried until the homeserver confirms).
CREATE TABLE IF NOT EXISTS room_deletions (
  room_id   text PRIMARY KEY,
  tries     int NOT NULL DEFAULT 0,
  next_at   timestamptz NOT NULL DEFAULT now(),
  added_at  timestamptz NOT NULL DEFAULT now()
);

-- Whether reporter and reported were matched when the report was sent, or had been until shortly
-- before (see ended_matches). Evidence is only kept then.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS matched boolean;
-- Pairs whose shared chat rooms still have to be ended (unmatch or block), retried until done.
CREATE TABLE IF NOT EXISTS pair_cleanups (
  user_a uuid NOT NULL,
  user_b uuid NOT NULL,
  tries int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b)
);

-- People someone doesn't want to see in Discover for a while ("Not for me", or an interest they declined).
CREATE TABLE IF NOT EXISTS hides (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, target_id)
);

-- How the person looked in the app when they were blocked, for the list of blocked people: their
-- profile itself stays out of reach, since they may have blocked the blocker too.
ALTER TABLE blocks ADD COLUMN IF NOT EXISTS shown_name text;
ALTER TABLE blocks ADD COLUMN IF NOT EXISTS shown_art smallint;
ALTER TABLE blocks ADD COLUMN IF NOT EXISTS shown_art_hue smallint;
-- False when the blocker couldn't see the person's profile any more: listing them would tell why.
ALTER TABLE blocks ADD COLUMN IF NOT EXISTS listed boolean NOT NULL DEFAULT true;

-- When an interest was declined, for the few minutes it can be undone.
ALTER TABLE interests ADD COLUMN IF NOT EXISTS declined_at timestamptz;

-- Blocks against people who deleted their account, so signing up again doesn't get them past a
-- block. Kept under a keyed hash of their email address and nothing else about them; the block
-- comes back when that address signs up again, and goes when the blocker's own account does.
CREATE TABLE IF NOT EXISTS left_blocks (
  blocker     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  left_hash   text NOT NULL,
  listed      boolean NOT NULL,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (blocker, left_hash)
);
CREATE INDEX IF NOT EXISTS left_blocks_hash ON left_blocks (left_hash);
-- The same for reports about them: the hash while the account is gone, and when it came back.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS left_hash text;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS returned_at timestamptz;
CREATE INDEX IF NOT EXISTS reports_left_hash ON reports (left_hash) WHERE left_hash IS NOT NULL;

-- Phones that asked for notifications: where Apple or Google can reach the app on them. Tied to the
-- sign-in on that phone, so it stops with it. Gone when notifications are turned off, on signing
-- out, when the sign-in runs out, and with the account.
CREATE TABLE IF NOT EXISTS push_devices (
  platform      text NOT NULL CHECK (platform IN ('ios', 'android')),
  address       text NOT NULL,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signed_in_at  timestamptz NOT NULL,
  told_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, address)
);
CREATE INDEX IF NOT EXISTS push_devices_user ON push_devices (user_id);

-- Pairs whose match ended in the last few days (ENDED_MATCH_DAYS in app.ts), so ending it first doesn't
-- keep messages out of a report about it. Only read for that. Doesn't say who ended it; goes after
-- those days, or with either account. user_a < user_b, as in matches.
CREATE TABLE IF NOT EXISTS ended_matches (
  user_a    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ended_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);

-- The "Verified" badge (see idCheck.ts): when, and a keyed hash of the card's number, so one card is
-- one account. The number itself, and anything else on the card, is never written down. An account
-- can have the hash without the badge: when it's recognised by its address as the one that had it.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS id_checked_at timestamptz;
-- The full name as they typed it for the check, never as it was read from the card. Only its owner is
-- shown it; display_name has to be part of it. Without the badge it's only here while a check is open.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS full_name text;
UPDATE profiles SET full_name = display_name WHERE id_checked_at IS NOT NULL AND full_name IS NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS card_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS users_card_hash ON users (card_hash) WHERE card_hash IS NOT NULL;
-- "Verified people only": sees and can be reached by nobody without the badge. Needs the badge.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS checked_only boolean NOT NULL DEFAULT false;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_checked_only_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_checked_only_check CHECK (NOT checked_only OR id_checked_at IS NOT NULL);

-- Someone who had a card checked is also recognised by it when they come back with another address.
-- The card's hash is only kept along with a block or a report that is. On a report that has an account
-- too, it's waiting for the card: only the old address has come back.
ALTER TABLE left_blocks ADD COLUMN IF NOT EXISTS left_card text;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS left_card text;
-- The account that got the block back by its card. The row stays, for when the old address comes back too.
ALTER TABLE left_blocks ADD COLUMN IF NOT EXISTS given_to uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS left_blocks_card ON left_blocks (left_card) WHERE left_card IS NOT NULL;
CREATE INDEX IF NOT EXISTS reports_left_card ON reports (left_card) WHERE left_card IS NOT NULL;

-- Interests that were taken back before an answer, by withdrawing them or by a block, for ENDED_MATCH_DAYS.
-- The other person has seen it, so it still counts when the account is deleted (see left_people).
-- No foreign keys, as in left_people.
CREATE TABLE IF NOT EXISTS withdrawn_interests (
  from_user     uuid NOT NULL,
  to_user       uuid NOT NULL,
  withdrawn_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_user, to_user)
);

-- For LEFT_DAYS (in app.ts) after someone deleted their account, one row for each person who had
-- something to do with them: a match, or their interest (also one they withdrew). Otherwise deleting
-- the account right after hurting someone would keep it from being reported or blocked, and signing up
-- again would take back a no. left_id is the deleted account, which that person's app still knows;
-- back_as the one they have now, if they came back with the same address. A "Not for me" alone isn't
-- enough: anyone could press it on a stranger, and find their new account by who stays hidden.
-- No foreign keys: two people may be deleting their accounts at the same moment.
CREATE TABLE IF NOT EXISTS left_people (
  left_id    uuid NOT NULL,
  user_id    uuid NOT NULL,
  left_hash  text NOT NULL,
  left_card  text,
  back_as    uuid,
  matched    boolean NOT NULL,
  declined   boolean NOT NULL,
  hidden_at  timestamptz,
  left_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (left_id, user_id)
);
CREATE INDEX IF NOT EXISTS left_people_hash ON left_people (left_hash);
CREATE INDEX IF NOT EXISTS left_people_card ON left_people (left_card) WHERE left_card IS NOT NULL;
-- Resolved while the account was gone, so there was nothing more to do: opens again if they come back.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS closed_gone boolean NOT NULL DEFAULT false;

-- What people write to us in the app, with the phone it was sent from, and an address for a reply if they
-- gave one. Goes with the account, or FEEDBACK_DAYS (in app.ts) after a moderator marked it as done.
CREATE TABLE IF NOT EXISTS feedback (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message     text NOT NULL,
  email       text,
  platform    text NOT NULL CHECK (platform IN ('ios', 'android')),
  app_version text NOT NULL,
  device      text NOT NULL,
  system      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  done_by     text
);
CREATE INDEX IF NOT EXISTS feedback_user ON feedback (user_id);
CREATE INDEX IF NOT EXISTS feedback_created ON feedback (created_at);

-- Everything about someone is also looked up from the other side, and when their account is deleted.
CREATE INDEX IF NOT EXISTS interests_to ON interests (to_user);
CREATE INDEX IF NOT EXISTS matches_b ON matches (user_b);
CREATE INDEX IF NOT EXISTS blocks_blocked ON blocks (blocked);
CREATE INDEX IF NOT EXISTS favorites_target ON favorites (target_id);
CREATE INDEX IF NOT EXISTS hides_target ON hides (target_id);
CREATE INDEX IF NOT EXISTS name_shares_to ON name_shares (to_user);
CREATE INDEX IF NOT EXISTS reports_reported ON reports (reported);
CREATE INDEX IF NOT EXISTS reports_reporter ON reports (reporter);

-- The automatic report about someone under 18. Only the ID check sets this: anyone can write the same words.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS from_id_check boolean NOT NULL DEFAULT false;

-- ID checks under way, and ones the company still has to delete (delete_at, null once it has). The
-- token is a random name, all the company knows someone by. Without its owner when they delete their
-- account, but with a keyed hash of the address, so that signing up again doesn't give new tries.
CREATE TABLE IF NOT EXISTS id_checks (
  token         text PRIMARY KEY,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  inbox         text,
  signed_in_at  timestamptz,
  session_id    text,
  url           text,
  result        text CHECK (result IN ('checked', 'failed', 'mismatch', 'dropped', 'not_started')),
  started_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  looked_at     timestamptz,
  delete_at     timestamptz,
  delete_tries  int NOT NULL DEFAULT 0,
  CHECK (result IS NOT NULL OR delete_at IS NOT NULL)
);
-- With a mismatch: which of name, birth_date and sex weren't the same, with commas. Never what they were.
ALTER TABLE id_checks ADD COLUMN IF NOT EXISTS wrong text;
-- Ended before the company had checked anything. That costs nothing, so it's not one of the month's.
ALTER TABLE id_checks ADD COLUMN IF NOT EXISTS unused boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS id_checks_one_open ON id_checks (user_id) WHERE result IS NULL;
CREATE INDEX IF NOT EXISTS id_checks_user ON id_checks (user_id);
CREATE INDEX IF NOT EXISTS id_checks_inbox ON id_checks (inbox);
-- What a moderator set instead of the usual limit, for the one day or month that starts at "since".
CREATE TABLE IF NOT EXISTS id_check_limits (
  period  text PRIMARY KEY CHECK (period IN ('day', 'month')),
  since   timestamptz NOT NULL,
  max     int NOT NULL CHECK (max >= 0),
  set_by  text NOT NULL
);

-- Whether someone is among those looking for friends: they only meet others there of their own
-- gender, and everyone else only meets the opposite one. True with 'friendship' in looking_for, except
-- for those who chose it when it still meant the opposite gender: they stay where they are until
-- they're asked in the app. Married women can only be here.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS friends boolean NOT NULL DEFAULT false;
UPDATE profiles SET looking_for = 'friendship', friends = true
WHERE gender = 'female' AND marital_status = 'married' AND NOT (friends AND looking_for = 'friendship');
-- A server from before this, put back for a while, changes looking_for without knowing about friends.
UPDATE profiles SET friends = false WHERE friends AND looking_for <> 'friendship';

-- The day the app was last used, never the time, to leave people out of Discover who stopped using it (see
-- AWAY_DAYS in app.ts). Whoever was here before this counts from the day it was added.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS last_used date NOT NULL DEFAULT CURRENT_DATE;

-- Which ready-made question came with an interest, if any (QUESTIONS in app.ts). It stays with the match.
ALTER TABLE interests ADD COLUMN IF NOT EXISTS question text;
-- Up to three short answers on a profile, in their own order: [{"question": ..., "answer": ...}].
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS answers jsonb NOT NULL DEFAULT '[]';

-- Which HASH_KEY_FILE this database was used with (see hashKey.ts): something made with the key, never the key. One row.
CREATE TABLE IF NOT EXISTS hash_key_check (
  one    boolean PRIMARY KEY DEFAULT true CHECK (one),
  value  text NOT NULL,
  -- Hashes from before the key were replaced, and may still be in the tables' files.
  dirty  boolean NOT NULL DEFAULT false
);
`;

/**
 * The website once had a "tell me when it's out" list. Its tables go once nobody is left on it;
 * with someone still waiting they stay, so no address is lost before its email is sent.
 */
async function dropWaitlist(db: Db): Promise<void> {
  const [found] = await db.query<{ list: string | null }>("SELECT to_regclass('waitlist')::text AS list");
  if (found?.list) {
    const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM waitlist");
    if (n > 0) {
      console.warn(`The old waitlist table still has ${n} sign-up(s), so it was kept.`);
      return;
    }
  }
  await db.exec("DROP TABLE IF EXISTS waitlist, waitlist_uses");
}

export async function migrate(db: Db): Promise<void> {
  await db.exec(SCHEMA);
  // Proton addresses are looked at again: their keys once kept dots, hyphens and underscores.
  const keys = await db.query<{ id: string; email: string; email_key: string | null }>(
    "SELECT id, email, email_key FROM users WHERE email IS NOT NULL AND (email_key IS NULL OR split_part(email, '@', 2) = ANY($1))",
    [PROTON_DOMAINS],
  );
  for (const u of keys) {
    const key = inboxKey(u.email);
    if (key !== u.email_key) await db.query("UPDATE users SET email_key = $2 WHERE id = $1", [u.id, key]);
  }
  await dropWaitlist(db);
}
