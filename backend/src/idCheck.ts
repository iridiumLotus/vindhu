import { randomBytes } from "node:crypto";
import { changeBan, noticeAgain, notifyModerators, notifyNoChecksLeft } from "./admin.js";
import { ageOn } from "./app.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { cardHash } from "./hashKey.js";
import type { Mailer } from "./mail.js";
import type { MatrixAdmin } from "./matrix.js";
import { RELAY_MARK, type Relay } from "./relay.js";

/**
 * The optional "Verified" badge: another company looks at someone's ID card and a selfie, and tells
 * us whether they belong together. People send both to that company, never to this server. What stays
 * here is that they were checked and when, the full name they typed for it (which only they see), and
 * a keyed hash of the card's number, so that one card can't be used for several accounts. The company
 * is asked to delete everything right away.
 */

/** What the card says. Only ever held in memory. */
export interface IdCard {
  number: string;
  name: string;
  /** YYYY-MM-DD */
  birthDate: string;
  gender: "male" | "female";
  /** It has run out. No badge, but whose it is still counts: someone too young, or banned before. */
  expired?: true;
}

/**
 * "over": it ended without a result (left, or ran out of time). "unused": nothing has been checked (yet, or
 * before it ended). `why` is for the log: a fixed word, never anything from the card.
 */
export type Seen = { state: "open" | "over"; unused?: boolean } | { state: "no"; why?: string } | { state: "yes"; card: IdCard };

/** A company that checks IDs. All three throw when there's no clear answer: that's "try later", never a no. */
export interface IdChecker {
  /** Its name, and what someone agrees to before starting, both shown in the apps. */
  readonly by: string;
  readonly about: string;
  /** Its own privacy notice for the people it checks, linked from ours. */
  readonly notice: string;
  /** `token` is all it's told about whose check this is. */
  start(token: string, returnTo: string): Promise<{ sessionId: string; url: string }>;
  look(sessionId: string, token: string): Promise<Seen>;
  /** Has it delete everything it holds under this token. */
  forget(token: string): Promise<void>;
}

// ---- Didit --------------------------------------------------------------------

export interface DiditSettings {
  apiKey: string;
  workflowId: string;
  /** Whose cards count, as on a passport ("UTO"), and what the apps call them. */
  country: string;
  cardName: string;
  relay: Relay;
}

const TIMEOUT_MS = 15_000;
/** How long someone has to finish, the shortest Didit allows. */
const DIDIT_SECONDS = 3600;
const DIDIT_CARD = "Identity Card";

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => typeof x === "object" && x !== null) : []);
/** Their documentation writes it both as "Approved" and "APPROVED". */
const status = (v: Json) => String(v.status ?? "").toLowerCase();

/** Only through the relay: there's no other way in here, so Didit never sees this server's address. */
export class DiditChecker implements IdChecker {
  readonly by = "Didit";
  readonly notice = "https://didit.me/terms/verification-privacy-notice/";
  readonly about: string;

  constructor(private readonly settings: DiditSettings) {
    this.about =
      `Didit, a company that checks IDs, looks at your ${settings.cardName} and a selfie. You send them to Didit, not to us. ` +
      "We get the result and compare the card with the full name you type here, and with the birth date and sex on your profile. Then we ask Didit to delete everything.";
  }

  /** Errors only ever hold the status: an answer can have someone's card in it, and errors end up in the log. */
  private async ask(method: "GET" | "POST", path: string, body?: object): Promise<{ status: number; json: Json }> {
    const { relay, apiKey } = this.settings;
    let answer: { status: number; mark: string | null; text: string };
    try {
      const res = await fetch(`${relay.url}/didit${path}`, {
        method,
        headers: { ...(body ? { "content-type": "application/json" } : {}), "x-api-key": apiKey, ...relay.headers },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      answer = { status: res.status, mark: res.headers.get(RELAY_MARK), text: await res.text() };
    } catch (e) {
      relay.failed("didit", e);
      throw new Error("no answer from Didit");
    }
    relay.check("didit", answer.mark, answer.status);
    try {
      const json: unknown = JSON.parse(answer.text);
      return { status: answer.status, json: typeof json === "object" && json !== null ? (json as Json) : {} };
    } catch {
      return { status: answer.status, json: {} };
    }
  }

  async start(token: string, returnTo: string) {
    const { status: code, json } = await this.ask("POST", "/v3/session/", {
      workflow_id: this.settings.workflowId,
      vendor_data: token,
      callback: returnTo,
      session_expiration_time: DIDIT_SECONDS,
    });
    if (code !== 201 && code !== 200) throw new Error(`Didit didn't start a check: ${code}`);
    const sessionId = json.session_id;
    // The apps open this address, so it has to be one of Didit's.
    const url = diditsOwn(json.url);
    if (typeof sessionId !== "string" || !/^[0-9a-f-]{36}$/.test(sessionId) || !url) {
      throw new Error("Didit's answer to a new check isn't what it should be");
    }
    return { sessionId, url };
  }

  async look(sessionId: string, token: string): Promise<Seen> {
    const { status: code, json } = await this.ask("GET", `/v3/session/${sessionId}/decision/`);
    if (code === 404) return { state: "over" };
    if (code !== 200) throw new Error(`Didit didn't show a check: ${code}`);
    if (json.session_id !== sessionId || json.vendor_data !== token) {
      throw new Error("Didit showed a different check");
    }
    switch (status(json)) {
      // Nobody has opened the page, or did before it ran out.
      case "not started":
        return { state: "open", unused: true };
      case "expired":
        return { state: "over", unused: this.unused(json, true) };
      case "in progress": case "awaiting user": case "resubmitted":
        return { state: "open", unused: this.unused(json) };
      case "abandoned": case "kyc expired":
        return { state: "over", unused: this.unused(json) };
      // Someone at Didit would have to look at it by hand. Unclear counts as a no.
      case "declined": case "in review":
        return { state: "no", why: status(json) };
      case "approved": {
        const card = this.card(json);
        return typeof card === "string" ? { state: "no", why: card } : { state: "yes", card };
      }
      default:
        throw new Error("Didit gave a status we don't know");
    }
  }

  /** The card, if each part passed on its own as well, or which part didn't. A second try can leave more than one of each. */
  private card(json: Json): IdCard | string {
    const passed = (part: unknown) => list(part).filter((p) => status(p) === "approved");
    if (passed(json.liveness_checks).length === 0) return "liveness";
    if (passed(json.face_matches).length === 0) return "face";
    const cards = passed(json.id_verifications).map((c): IdCard | string => {
      const number = String(c.document_number ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const birthDate = String(c.date_of_birth ?? "");
      const name = String(c.full_name || [c.first_name, c.last_name].filter(Boolean).join(" "));
      const gender = c.gender === "M" ? "male" : c.gender === "F" ? "female" : null;
      if (c.document_type !== DIDIT_CARD) return "document_type";
      if (c.issuing_state !== this.settings.country) return "issuing_state";
      if (number.length < 4) return "document_number";
      if (!isDate(birthDate)) return "date_of_birth";
      if (!gender) return "gender";
      if (cardWords(name).length === 0) return "name";
      // Their workflow refuses these too, unless someone sets it otherwise. Only if they send the date, and that day is over everywhere.
      const until = String(c.expiration_date ?? "");
      const expired = isDate(until) && Date.parse(until) + 36 * 3600_000 < Date.now();
      return { number, name, birthDate, gender, ...(expired ? { expired } : {}) };
    });
    const [first] = cards;
    if (!first) return "id";
    // Not the name: two pictures of one card can be read a letter apart.
    const same = (c: IdCard | string) => typeof c === "string" || typeof first === "string" ? c === first
      : c.number === first.number && c.birthDate === first.birthDate && c.gender === first.gender;
    if (!cards.every(same)) return "cards differ";
    // The date may only be readable on one of them.
    return typeof first !== "string" && cards.some((c) => typeof c !== "string" && c.expired) ? { ...first, expired: true } : first;
  }

  /**
   * Whether the page was opened, but no part of the check was finished: only those are charged for. It has to say so
   * for each part it lists. Anything else counts as used, no parts at all included, unless `never`: it says itself
   * that nobody began.
   */
  private unused(json: Json, never = false): boolean {
    const parts = [json.id_verifications, json.liveness_checks, json.face_matches].filter((part) => !never || (part !== undefined && part !== null));
    const listed = parts.flatMap(list);
    return parts.every((part) => Array.isArray(part) && list(part).length === part.length)
      && (never || listed.length > 0) && listed.every((part) => ["not finished", "not started"].includes(status(part)));
  }

  /** The person and all their checks: deleting only a check leaves a person behind at Didit. */
  async forget(token: string): Promise<void> {
    const { status: code, json } = await this.ask("POST", "/v3/users/delete/", { vendor_data_list: [token] });
    if (code !== 200 || typeof json.deleted !== "number") throw new Error(`Didit didn't delete a check: ${code}`);
  }
}

/** The link as we read it, so that nothing else can read another address into it. Null if it isn't one of Didit's. */
function diditsOwn(link: unknown): string | null {
  if (typeof link !== "string" || !URL.canParse(link)) return null;
  const { protocol, hostname, username, password, port, href } = new URL(link);
  const theirs = hostname === "didit.me" || hostname.endsWith(".didit.me");
  return protocol === "https:" && theirs && !username && !password && !port ? href : null;
}

/** A day that exists: the 30th of February doesn't. */
export function isDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);
}

export interface IdCheckConfig {
  apiKey: string;
  workflowId: string;
  country: string;
  cardName: string;
  /** Checks a month for everyone together, so the bill has an end. */
  monthly: number;
  /** And a day, so a few people can't use up the month's at once. */
  daily: number;
}

/** Null when it isn't set up. Never logs the settings themselves. */
export function parseIdCheck(env: Record<string, string | undefined>, warn: (m: string) => void = console.warn): IdCheckConfig | null {
  const [apiKey, workflowId, country, cardName] = [env.DIDIT_API_KEY, env.DIDIT_WORKFLOW_ID, env.ID_CHECK_COUNTRY, env.ID_CHECK_CARD_NAME].map((v) => v?.trim() ?? "");
  if (!apiKey) return null;
  const [monthly, daily] = [Number(env.ID_CHECK_MONTHLY_LIMIT?.trim() || 30), Number(env.ID_CHECK_DAILY_LIMIT?.trim() || 10)];
  const whole = (n: number) => Number.isInteger(n) && n >= 0;
  if (!/^[\x21-\x7e]+$/.test(apiKey) || !/^[\w-]+$/.test(workflowId) || !/^[A-Z]{3}$/.test(country) || !whole(monthly) || !whole(daily)) {
    warn("ID checks need DIDIT_API_KEY, DIDIT_WORKFLOW_ID and ID_CHECK_COUNTRY (three letters), and whole numbers if ID_CHECK_MONTHLY_LIMIT or ID_CHECK_DAILY_LIMIT are set. They are off.");
    return null;
  }
  return { apiKey, workflowId, country, cardName: cardName || "national ID card", monthly, daily };
}

export function openIdChecker(config: IdCheckConfig | null, relay: Relay | "unusable" | null, warn: (m: string) => void = console.warn): IdChecker | undefined {
  if (!config) return undefined;
  if (!relay || relay === "unusable") {
    warn("ID checks only go through the relay, so they are off until RELAY_URL and RELAY_SECRET are right.");
    return undefined;
  }
  return new DiditChecker({ ...config, relay });
}

// ---- Names ----------------------------------------------------------------------

/**
 * English letters, with or without accents, and single signs between them: nothing invisible, and
 * nothing that only looks like a letter (the long s does, and an n with its own apostrophe).
 */
const LETTER = "(?![\\u017F\\u0149\\u1E9B-\\u1E9D])[A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u1E00-\\u1EFF]";
const NAME = new RegExp(`^(?:${LETTER})+(?:(?:['’‘\`´ʼ -]|\\. ?)(?:${LETTER})+)*\\.?$`);
const PLAIN: Record<string, string> = { Ø: "O", Æ: "AE", Œ: "OE", Đ: "D", Ð: "D", Ħ: "H", Ł: "L", Þ: "TH", ẞ: "SS" };

/** The words of a name in plain capitals. Other scripts count as gaps: a card can have the name in two. */
const wordsOf = (name: string) => name.replace(/['’‘`´ʼ]/g, "").toUpperCase().normalize("NFKD")
  .replace(/\p{M}/gu, "").replace(/[ØÆŒĐÐĦŁÞẞ]/g, (c) => PLAIN[c]!)
  .split(/[^\p{Script=Latin}]+/u).filter(Boolean);
const isPlain = (word: string) => /^[A-Z]+$/.test(word);
const cardWords = (name: string) => wordsOf(name).filter(isPlain);

/** Not a name by themselves. */
const BETWEEN = new Set(["AL", "EL", "BIN", "BINT", "BINTI", "IBN", "ABU", "UM", "UMM"]);
/** Names often written as one word with the next or the one before. Anything else cut in two could read as another name. */
const JOINS = new Set([...BETWEEN, "ABD", "ABDUL", "ABDU", "NUR", "NOOR", "ALI", "AHMED", "MOHAMED", "MOHAMMED", "MUHAMMAD"]);

/**
 * Whether each part of a name is on the card (or in someone's full name), each part of the card counting once. A
 * part of the card's name is enough, an initial is fine next to it, and so is writing ABDUL RAHMAN as
 * one word or the other way round.
 */
export function nameFits(name: string, card: string): boolean {
  if (!NAME.test(name.normalize("NFC").replace(/[ \u00A0]+/g, " ").trim())) return false;
  const words = wordsOf(name);
  if (!words.every(isPlain) || !words.some((w) => w.length > 1 && !BETWEEN.has(w))) return false;
  const left: (string | null)[] = cardWords(card);
  /** Takes words next to each other on the card that read `text` together. */
  const take = (text: string) => {
    for (let from = 0; from < left.length; from++) {
      let read = "";
      for (let to = from; to < left.length && left[to] !== null && read.length < text.length; to++) {
        read += left[to];
        if (read !== text) continue;
        left.fill(null, from, to + 1);
        return true;
      }
    }
    return false;
  };
  /** The other way round: how many words from `i` on are one word on the card. */
  const joined = (i: number) => {
    for (let n = 2; i + n <= words.length && words[i + n - 1]!.length > 1; n++) {
      const parts = words.slice(i, i + n);
      const at = left.indexOf(parts.join(""));
      if (at < 0 || !parts.some((w) => JOINS.has(w))) continue;
      left[at] = null;
      return n;
    }
    return 0;
  };
  for (let i = 0; i < words.length; i++) {
    if (words[i]!.length === 1 || take(words[i]!)) continue;
    const n = joined(i);
    if (n === 0) return false;
    i += n - 1;
  }
  return words.filter((w) => w.length === 1).every((w) => {
    const at = left.findIndex((c) => c?.startsWith(w));
    if (at >= 0) left[at] = null;
    return at >= 0;
  });
}

// ---- Someone's check ------------------------------------------------------------

/** In 30 days: how many checks someone can start, and how many of them can come to a no. They cost money, half ones too. */
const STARTS = 5;
const NOES = 3;
/** And how many in one day, so it takes more than a couple of people to use up everyone's. */
const STARTS_A_DAY = 3;
/** After this many failures in a row to have one deleted, no new ones are started until it works. */
const STUCK_AFTER = 3;
export type Period = "day" | "month";
interface Use { day: number; month: number; day_max: number | null; month_max: number | null; stuck: boolean }
/** One that wasn't used is free again once its page can't be used any more, and until then it keeps its session. */
const counted = (p: Period) => `count(*) FILTER (WHERE result IS DISTINCT FROM 'not_started' AND (NOT unused OR session_id IS NOT NULL)
  AND started_at >= date_trunc('${p}', now()))::int AS ${p},
  (SELECT max FROM id_check_limits WHERE period = '${p}' AND since = date_trunc('${p}', now())) AS ${p}_max`;
/** Of all checks: how many count for today and this month, what a moderator allowed instead of the usual, and whether deleting them is stuck. */
const USE = `${counted("day")}, ${counted("month")},
  COALESCE(bool_or(delete_at IS NOT NULL AND delete_tries >= ${STUCK_AFTER}), false) AS stuck`;
/** When a check has surely run out at the company too, so nothing can be added to it any more. */
const OVER_AFTER = "2 hours";
/** Rows only count towards the limits after that. */
const KEEP_DAYS = 40;

export type IdCheckState =
  /** "failed": no clear yes. "mismatch": the card is fine, but they gave another name, birth date or sex: `wrong` says which. */
  { state: "none" | "failed" | "checked" } | { state: "mismatch"; wrong: Detail[] } | { state: "open"; url: string; fullName: string | null };
type Detail = "name" | "birth_date" | "sex";

interface Row { token: string; session_id: string | null; url: string | null; result: string | null; wrong: string | null; over: boolean }

/** Who starts a check: once the account has moved to another phone, one from before it ends. */
export interface SignIn { at: number; works: () => Promise<boolean> }

export interface IdChecks {
  /** `card` is what someone needs for it. */
  offer: { by: string; about: string; card: string } | null;
  /** Whether a check can be started now: not when today's or this month's are used up. */
  left(): Promise<boolean>;
  /** For the moderators: how many are used or open, of how many. `by` set another limit than the `usual` one, until `next`. */
  limits(): Promise<Record<Period, { used: number; max: number; usual: number; by: string | null; next: Date }>>;
  /** Another limit, for today or this month only. */
  setLimit(period: Period, max: number, by: string): Promise<void>;
  status(uid: string): Promise<IdCheckState>;
  /**
   * Starts one, or goes on with the one that's open. `fullName` is what the card should say; apps from
   * before it was asked for don't send it, and the name others see stands in.
   */
  start(uid: string, by: SignIn, fullName?: string): Promise<IdCheckState | {
    error: "already_checked" | "too_many_tries" | "none_left" | "try_later" | "unauthorized" | "full_name_invalid" | "name_not_in_full_name";
  }>;
  /** Every minute: results of people who didn't come back to the app, and what still has to be deleted. */
  sweep(): Promise<void>;
}

export function createIdChecks(deps: {
  db: Db; config: Config; mailer: Mailer; matrix: MatrixAdmin; checker?: IdChecker;
  inTurn: <T>(uid: string, work: () => Promise<T>) => Promise<T>;
  warn: (e: unknown, message: string) => void;
  /** A keyed hash of their address, the same when they delete the account and come back. */
  inbox: (uid: string) => Promise<string | null>;
  /** The hash that blocks and reports about a deleted account are kept under. */
  leftHash?: (email: string) => string;
  /** Someone's card is known now: blocks and reports from an account they deleted come back. */
  recognised: () => Promise<void>;
  /** Something a person has to look at. */
  alarm: (message: string) => void;
}): IdChecks {
  const { db, config, checker, inTurn, warn, alarm } = deps;
  const usual: Record<Period, number> = { day: config.idCheck?.daily ?? 10, month: config.idCheck?.monthly ?? 30 };
  const limit = (use: Use, p: Period) => use[`${p}_max`] ?? usual[p];
  /** Which limit is reached, with `more` checks on top. The month's first: another day doesn't help then. */
  const reached = (use: Use, more = 0) => (["month", "day"] as const).find((p) => use[p] + more >= limit(use, p));
  const tellNoneLeft = (use: Use, p: Period) => {
    const log = (e: unknown) => warn(e, "notice about ID checks failed");
    void notifyNoChecksLeft({ ...deps, log }, p, limit(use, p)).catch(log);
  };
  const returnTo = `${config.matrix.publicUrl.replace(/\/+$/, "")}/id-check-done`;
  // Without the key nothing can be kept of a card, so no checks: the company is only still asked to delete the ones there were.
  const { hashKey } = config;

  const latest = async (uid: string) => (await db.query<Row>(
    `SELECT c.token, c.session_id, c.url, c.result, c.wrong, u.banned OR c.expires_at <= now() OR COALESCE(c.signed_in_at < u.tokens_valid_after, false) AS over
     FROM id_checks c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1 ORDER BY c.started_at DESC LIMIT 1`, [uid]))[0];

  /**
   * Ends a check and queues its deletion in one step, so there's no result without one. The full name goes: it was only
   * for this. A dropped one nobody has looked at (`unused` isn't known) keeps its number until `forget` has.
   */
  const end = (token: string, result: string, unused: boolean | null = null) => db.query(
    `WITH ended AS (
       UPDATE id_checks SET result = $2, session_id = CASE WHEN $2 = 'dropped' AND $3::boolean IS NULL THEN session_id END, unused = COALESCE($3::boolean, false),
         url = NULL, delete_at = now()
       WHERE token = $1 AND result IS NULL RETURNING user_id
     )
     UPDATE profiles SET full_name = NULL WHERE user_id IN (SELECT user_id FROM ended) AND id_checked_at IS NULL`, [token, result, unused]);

  /** The rest is for whoever holds the person's turn. */
  async function settle(uid: string, row: Row): Promise<void> {
    if (row.result !== null) return;
    if (!row.session_id || row.over) return void (await end(row.token, "dropped"));
    if (!checker || !hashKey) return;
    const seen = await checker.look(row.session_id, row.token);
    if (seen.state === "open") return;
    if (seen.state === "no") warn(undefined, `an ID check came to a no: ${seen.why ?? "unknown"}`);
    if (seen.state === "no") await end(row.token, "failed");
    else if (seen.state !== "yes") await end(row.token, "dropped", seen.unused ?? false);
    else if (ageOn(new Date(seen.card.birthDate)) < 18) await tooYoung(uid, row.token);
    else await match(uid, row.token, seen.card);
    void forget(row.token);
  }

  /** Compared here rather than by the company, which this way isn't told anything about the profile. */
  async function match(uid: string, token: string, card: IdCard) {
    const [me] = await db.query<{ name: string; full_name: string; born: string; gender: string }>(
      "SELECT display_name AS name, COALESCE(full_name, display_name) AS full_name, birth_date::text AS born, gender FROM profiles WHERE user_id = $1", [uid]);
    // The full name has to be on the card, and the name others see in the full name: it may have been changed since the start.
    const name = me && nameFits(me.full_name, card.name) && nameFits(me.name, me.full_name) ? me.name : null;
    const hash = cardHash(hashKey!, config.otpPepper, config.idCheck?.country ?? "", card.number);
    // Told to the person, whose card it is: they passed the selfie. Only which ones, never what the card says.
    const wrong: Detail[] = [];
    if (me && !name) wrong.push("name");
    if (me && me.born !== card.birthDate) wrong.push("birth_date");
    if (me && me.gender !== card.gender) wrong.push("sex");
    await tellOfBanned(uid, hash);
    if (card.expired) {
      warn(undefined, "an ID check came to a no: expiration_date");
      return void (await end(token, "failed"));
    }
    // One card for each account, and one account for each card. An account that is back under its old
    // address has its card from the start: another card would leave the first one free to begin again.
    try {
      await db.query(
        `WITH fits AS (
           SELECT 1 FROM profiles WHERE user_id = $1 AND birth_date = $3 AND gender = $4 AND display_name = $6 AND COALESCE(full_name, display_name) = $8
         ), same AS (
           UPDATE profiles SET id_checked_at = now(), full_name = $8
           WHERE user_id = $1 AND birth_date = $3 AND gender = $4 AND display_name = $6 AND COALESCE(full_name, display_name) = $8
             AND EXISTS (SELECT 1 FROM users WHERE id = $1 AND NOT banned AND (card_hash IS NULL OR card_hash = $5))
             AND EXISTS (SELECT 1 FROM id_checks WHERE token = $2 AND result IS NULL)
           RETURNING 1
         ), held AS (
           UPDATE users SET card_hash = $5 WHERE id = $1 AND EXISTS (SELECT 1 FROM same)
         ), cleared AS (
           UPDATE profiles SET full_name = NULL WHERE user_id = $1 AND id_checked_at IS NULL AND NOT EXISTS (SELECT 1 FROM same)
         )
         UPDATE id_checks SET result = CASE WHEN EXISTS (SELECT 1 FROM same) THEN 'checked' WHEN EXISTS (SELECT 1 FROM fits) THEN 'failed' ELSE 'mismatch' END,
           wrong = CASE WHEN NOT EXISTS (SELECT 1 FROM fits) THEN $7 END, session_id = NULL, url = NULL, delete_at = now()
         WHERE token = $2 AND result IS NULL`,
        [uid, token, card.birthDate, card.gender, hash, name, wrong.join(",") || null, me?.full_name ?? null],
      );
    } catch (e) {
      // Another account has this card. That's only noticed when everything on it fits the profile, and
      // not said. The error itself isn't logged, since it holds the hash.
      if ((e as { code?: string }).code !== "23505") throw e;
      await end(token, "failed");
      return;
    }
    // If this doesn't work, the sweep does it.
    await deps.recognised().catch((e: unknown) => warn(e, "bringing back blocks failed; will retry"));
  }

  /**
   * The card of an account that was banned: the person passed the selfie, so it's them again. They get no badge and
   * aren't told why; a moderator is, also when the profile says something else than the card. Before the result is
   * written down, so that a check that breaks off here is looked at again. One open report is enough.
   */
  async function tellOfBanned(uid: string, hash: string) {
    const told = await db.query(
      `INSERT INTO reports (reported, reason, details, from_id_check)
       SELECT $1, 'other', 'Their ID card belongs to a banned account, so this is the same person: /admin/users/' || h.id || '. They got no badge. This account is still open: ban it if the first ban should count here too.', true
       FROM users h WHERE h.card_hash = $2 AND h.banned AND h.id <> $1
         AND NOT EXISTS (SELECT 1 FROM reports WHERE reported = $1 AND from_id_check AND reason = 'other' AND status = 'open')
       RETURNING 1`,
      [uid, hash],
    );
    if (told.length > 0) hearModerators();
  }

  function hearModerators() {
    const log = (e: unknown) => warn(e, "report notice failed");
    void notifyModerators({ ...deps, log }).catch(log);
  }

  /** Closed at once, but not deleted: a moderator hears of it, and can open it again if the check was wrong. */
  async function tooYoung(uid: string, token: string) {
    await db.query(
      `WITH ended AS (
         UPDATE id_checks SET result = 'failed', session_id = NULL, url = NULL, delete_at = now() WHERE token = $2 AND result IS NULL RETURNING 1
       ), banned AS (
         UPDATE users SET banned = true, banned_at = now() WHERE id = $1 AND EXISTS (SELECT 1 FROM ended)
       ), cleared AS (
         UPDATE profiles SET full_name = NULL WHERE user_id = $1 AND id_checked_at IS NULL AND EXISTS (SELECT 1 FROM ended)
       )
       INSERT INTO reports (reported, reason, details, from_id_check) SELECT $1, 'underage', $3, true FROM ended`,
      [uid, token, "The ID card says they are under 18. The account was banned. Unban it if this is wrong."],
    );
    // The rest of a ban: their chat account and phones.
    const problem = await changeBan({ ...deps, log: (e) => warn(e, "matrix lock change failed") }, uid, true);
    if (problem) {
      await db.query("UPDATE reports SET details = details || $2 WHERE reported = $1 AND from_id_check AND reason = 'underage' AND status = 'open'",
        [uid, " Their chat account couldn't be locked, though: unban them and ban them again."]);
    }
    hearModerators();
  }

  /**
   * Has the company delete a check. Until it has run out someone could still have its page open, so it
   * only counts as gone when it's deleted after that: before then it's asked once more.
   * Afterwards nobody can say any more whether anything was checked, so that's asked right before, both times. No answer
   * means it was. Only when they no longer have it, since it was deleted already, does the first answer stand.
   */
  const forget = (token: string): Promise<void> => inTurn(`forget ${token}`, async () => {
    if (!checker) return;
    try {
      // The sweep can come along while a check that just ended is being deleted: once is enough, and one outage is one try.
      const [due] = await db.query<{ result: string; session_id: string | null }>(
        "SELECT result, session_id FROM id_checks WHERE token = $1 AND result IS NOT NULL AND delete_at <= now()", [token]);
      if (!due) return;
      const dropped = due.result === "dropped" ? due : undefined;
      const seen = dropped?.session_id ? await checker.look(dropped.session_id, token).catch(() => null) : null;
      const same = !dropped?.session_id || (seen?.state === "over" && seen.unused === undefined);
      const unused = same ? null : seen !== null && "unused" in seen && seen.unused === true;
      await checker.forget(token);
      // Only now: until it's deleted the page can still be used, so a next try has to ask again.
      await db.query(
        `UPDATE id_checks SET delete_at = CASE WHEN expires_at > now() THEN expires_at END, delete_tries = 0,
           session_id = CASE WHEN expires_at > now() THEN session_id END, unused = COALESCE($2::boolean, unused)
         WHERE token = $1 AND result IS NOT NULL`, [token, unused]);
    } catch (e) {
      warn(e, "deleting an ID check failed; will retry");
      const tried = await db.query<{ n: number }>(
        `UPDATE id_checks SET delete_tries = delete_tries + 1, delete_at = now() + make_interval(mins => LEAST(1440, 2 ^ LEAST(delete_tries, 11))::int)
         WHERE token = $1 RETURNING delete_tries AS n`,
        [token],
      ).catch((err: unknown) => void warn(err, "ID check queue failed"));
      // A key that may start checks but not delete them would otherwise go unnoticed.
      if (tried?.[0]?.n === STUCK_AFTER) alarm("ID checks can't be deleted, so no new ones are started until that works. May the key delete people?");
    }
  });

  async function state(uid: string): Promise<IdCheckState> {
    const [p] = await db.query<{ checked: boolean; full_name: string | null }>("SELECT id_checked_at IS NOT NULL AS checked, full_name FROM profiles WHERE user_id = $1", [uid]);
    if (p?.checked) return { state: "checked" };
    const row = await latest(uid);
    if (row?.url && row.result === null && !row.over) return { state: "open", url: row.url, fullName: p?.full_name ?? null };
    if (row?.result === "mismatch") return { state: "mismatch", wrong: (row.wrong?.split(",") ?? []) as Detail[] };
    return { state: row?.result === "failed" ? "failed" : "none" };
  }

  /** A look that fails changes nothing: the check is still open, and the sweep looks again. */
  async function lookAgain(uid: string) {
    const row = await latest(uid);
    if (row) await settle(uid, row).catch((e: unknown) => warn(e, "looking at an ID check failed"));
  }

  return {
    offer: checker && hashKey ? { by: checker.by, about: checker.about, card: config.idCheck?.cardName ?? "" } : null,

    async left() {
      const [use] = await db.query<Use>(`SELECT ${USE} FROM id_checks`);
      return !use!.stuck && !reached(use!);
    },

    async limits() {
      const [use] = await db.query<Use>(`SELECT ${USE} FROM id_checks`);
      const rows = await db.query<{ period: Period; next: Date; by: string | null }>(
        `SELECT p.period, date_trunc(p.period, now()) + ('1 ' || p.period)::interval AS next, l.set_by AS by
         FROM (VALUES ('day'), ('month')) p (period) LEFT JOIN id_check_limits l ON l.period = p.period AND l.since = date_trunc(p.period, now())`);
      const one = (p: Period) => ({ used: use![p], max: limit(use!, p), usual: usual[p], ...rows.find((r) => r.period === p)! });
      return { day: one("day"), month: one("month") };
    },

    setLimit: (period, max, by) => inTurn("id checks", async () => {
      await db.query(
        `INSERT INTO id_check_limits (period, since, max, set_by) VALUES ($1, date_trunc($1, now()), $2, $3)
         ON CONFLICT (period) DO UPDATE SET since = EXCLUDED.since, max = EXCLUDED.max, set_by = EXCLUDED.set_by`,
        [period, max, by],
      );
      await noticeAgain(db);
    }),

    status: (uid) => inTurn(uid, async () => {
      await lookAgain(uid);
      return state(uid);
    }),

    start: (uid, by, typed) => inTurn(uid, async () => {
      if (!checker || !hashKey) return { error: "try_later" as const };
      if (!(await by.works())) return { error: "unauthorized" as const };
      await lookAgain(uid);
      // That look may just have closed the account: no new check, and no name, for someone under 18.
      if (!(await by.works())) return { error: "unauthorized" as const };
      const now = await state(uid);
      if (now.state === "checked") return { error: "already_checked" as const };
      // Said before a check is spent on it.
      const [me] = await db.query<{ name: string }>("SELECT display_name AS name FROM profiles WHERE user_id = $1", [uid]);
      const fullName = (typed ?? me?.name ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
      if (!nameFits(fullName, fullName)) return { error: "full_name_invalid" as const };
      if (!me || !nameFits(me.name, fullName)) return { error: "name_not_in_full_name" as const };
      const remember = () => db.query("UPDATE profiles SET full_name = $2 WHERE user_id = $1 AND id_checked_at IS NULL", [uid, fullName]);
      if (now.state === "open") {
        await remember();
        return { ...now, fullName };
      }
      const token = randomBytes(16).toString("hex");
      const inbox = await deps.inbox(uid);
      let use: Use | undefined;
      // Counted and written down one at a time, or many at once would all still fit under the limit.
      const no = await inTurn("id checks", async () => {
        const [used] = await db.query<Use & { noes: number; mine: number; today: number }>(
          `WITH c AS (SELECT *, (user_id = $1 OR inbox = $2) AND started_at > now() - interval '30 days' AS mine FROM id_checks)
           SELECT count(*) FILTER (WHERE mine AND result IN ('failed', 'mismatch'))::int AS noes,
             count(*) FILTER (WHERE mine AND result IS DISTINCT FROM 'not_started')::int AS mine,
             count(*) FILTER (WHERE mine AND result IS DISTINCT FROM 'not_started' AND started_at >= date_trunc('day', now()))::int AS today,
             ${USE}
           FROM c`,
          [uid, inbox],
        );
        if (used!.stuck) return "try_later" as const;
        if (used!.noes >= NOES || used!.mine >= STARTS) return "too_many_tries" as const;
        // The apps say "in about a month" for too_many_tries.
        if (used!.today >= STARTS_A_DAY) return "try_later" as const;
        const over = reached(used!);
        if (over) {
          tellNoneLeft(used!, over);
          // The apps say "try again next month" for none_left.
          return over === "month" ? "none_left" as const : "try_later" as const;
        }
        // A new one every time, so having one deleted never takes a later one with it. Written down
        // first: if the answer gets lost, whatever was started is still deleted.
        await db.query(
          `INSERT INTO id_checks (token, user_id, inbox, signed_in_at, expires_at, delete_at)
           VALUES ($1, $2, $3, to_timestamp($4::float8), now() + interval '${OVER_AFTER}', now() + interval '${OVER_AFTER}')`,
          [token, uid, inbox, by.at],
        );
        use = used!;
        return null;
      });
      if (no) return { error: no };
      try {
        const { sessionId, url } = await checker.start(token, returnTo);
        await remember();
        await db.query("UPDATE id_checks SET session_id = $2, url = $3 WHERE token = $1", [token, sessionId, url]);
        // The last one there was. Said now: the apps don't offer the check any more, so nobody may ever be turned away.
        const last = use && reached(use, 1);
        if (last) tellNoneLeft(use!, last);
        return { state: "open" as const, url, fullName };
      } catch (e) {
        warn(e, "starting an ID check failed");
        await end(token, "not_started");
        return { error: "try_later" as const };
      }
    }),

    async sweep() {
      const open = await db.query<{ user_id: string }>(
        `UPDATE id_checks SET looked_at = now() WHERE token IN (
           SELECT token FROM id_checks WHERE result IS NULL AND user_id IS NOT NULL AND started_at < now() - interval '2 minutes'
           ORDER BY looked_at NULLS FIRST LIMIT 20) RETURNING user_id`,
      );
      for (const { user_id } of open) await inTurn(user_id, () => lookAgain(user_id));
      // Without its owner there's nobody to give a result to.
      await db.query("UPDATE id_checks SET result = 'dropped', url = NULL, delete_at = now() WHERE result IS NULL AND user_id IS NULL");
      const due = await db.query<{ token: string }>(
        "SELECT token FROM id_checks WHERE result IS NOT NULL AND delete_at <= now() ORDER BY delete_at LIMIT 20",
      );
      for (const { token } of due) await forget(token);
      await deps.recognised();
      await db.query("DELETE FROM id_checks WHERE delete_at IS NULL AND started_at < now() - make_interval(days => $1)", [KEEP_DAYS]);
    },
  };
}
