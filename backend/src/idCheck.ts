import { createHmac, randomBytes } from "node:crypto";
import { changeBan, notifyModerators } from "./admin.js";
import { ageOn } from "./app.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import type { Mailer } from "./mail.js";
import type { MatrixAdmin } from "./matrix.js";
import { RELAY_MARK, type Relay } from "./relay.js";

/**
 * The optional "Verified" badge: another company looks at someone's ID card and a selfie, and tells
 * us whether they belong together. People send both to that company, never to this server. What stays
 * here is that they were checked and when, and a keyed hash of the card's number, so that one card
 * can't be used for several accounts. The company is asked to delete everything right away.
 */

/** What the card says. Only ever held in memory. */
export interface IdCard {
  number: string;
  name: string;
  /** YYYY-MM-DD */
  birthDate: string;
  gender: "male" | "female";
}

/** "over": it ended without a result (left, or ran out of time). `why` is for the log: a fixed word, never anything from the card. */
export type Seen = { state: "open" | "over" } | { state: "no"; why?: string } | { state: "yes"; card: IdCard };

/** A company that checks IDs. All three throw when there's no clear answer: that's "try later", never a no. */
export interface IdChecker {
  /** Its name, and what someone agrees to before starting, both shown in the apps. */
  readonly by: string;
  readonly about: string;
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
  readonly about: string;

  constructor(private readonly settings: DiditSettings) {
    this.about =
      `Didit, a company that checks IDs, looks at your ${settings.cardName} and a selfie. You send them to Didit, not to us. ` +
      "We get the result and compare the name, birth date and sex on the card with your profile. Then we ask Didit to delete everything.";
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
    const { session_id: sessionId, url } = json;
    // The apps open this address, so it has to be one of Didit's.
    if (typeof sessionId !== "string" || !/^[0-9a-f-]{36}$/.test(sessionId) || typeof url !== "string" || !isDidits(url)) {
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
      case "not started": case "in progress": case "awaiting user": case "resubmitted":
        return { state: "open" };
      case "expired": case "abandoned": case "kyc expired":
        return { state: "over" };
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
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(Date.parse(birthDate))) return "date_of_birth";
      if (!gender) return "gender";
      if (nameWords(name).length === 0) return "name";
      return { number, name, birthDate, gender };
    });
    const [first] = cards;
    if (!first) return "id";
    // Not the name: two pictures of one card can be read a letter apart.
    const same = (c: IdCard | string) => typeof c === "string" || typeof first === "string" ? c === first
      : c.number === first.number && c.birthDate === first.birthDate && c.gender === first.gender;
    return cards.every(same) ? first : "cards differ";
  }

  /** The person and all their checks: deleting only a check leaves a person behind at Didit. */
  async forget(token: string): Promise<void> {
    const { status: code, json } = await this.ask("POST", "/v3/users/delete/", { vendor_data_list: [token] });
    if (code !== 200 || typeof json.deleted !== "number") throw new Error(`Didit didn't delete a check: ${code}`);
  }
}

function isDidits(link: string): boolean {
  if (!URL.canParse(link)) return false;
  const { protocol, hostname, username, port } = new URL(link);
  return protocol === "https:" && (hostname === "didit.me" || hostname.endsWith(".didit.me")) && !username && !port;
}

export interface IdCheckConfig {
  apiKey: string;
  workflowId: string;
  country: string;
  cardName: string;
  /** Checks a month for everyone together, so the bill has an end. */
  monthly: number;
}

/** Null when it isn't set up. Never logs the settings themselves. */
export function parseIdCheck(env: Record<string, string | undefined>, warn: (m: string) => void = console.warn): IdCheckConfig | null {
  const [apiKey, workflowId, country, cardName] = [env.DIDIT_API_KEY, env.DIDIT_WORKFLOW_ID, env.ID_CHECK_COUNTRY, env.ID_CHECK_CARD_NAME].map((v) => v?.trim() ?? "");
  if (!apiKey) return null;
  const monthly = Number(env.ID_CHECK_MONTHLY_LIMIT?.trim() || 30);
  if (!/^[\x21-\x7e]+$/.test(apiKey) || !/^[\w-]+$/.test(workflowId) || !/^[A-Z]{3}$/.test(country) || !Number.isInteger(monthly) || monthly < 0) {
    warn("ID checks need DIDIT_API_KEY, DIDIT_WORKFLOW_ID and ID_CHECK_COUNTRY (three letters), and a whole number if ID_CHECK_MONTHLY_LIMIT is set. They are off.");
    return null;
  }
  return { apiKey, workflowId, country, cardName: cardName || "national ID card", monthly };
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

/** In plain capitals. Null for letters that aren't English ones, not even without their accents. */
function plainWords(name: string): string[] | null {
  const plain = name.normalize("NFKD").replace(/[\p{M}'’‘`´ʼ]/gu, "").toUpperCase();
  return /(?![A-Z])\p{L}/u.test(plain) ? null : plain.split(/[^A-Z]+/).filter(Boolean);
}
const nameWords = (name: string) => plainWords(name) ?? [];

/**
 * Whether each part of the name on a profile is on the card. A part of the card's name is enough, an
 * initial is fine next to it, and so is writing ABDUL RAHMAN as one word or the other way round.
 */
export function nameFits(profile: string, card: string): boolean {
  const words = nameWords(profile);
  const onCard = nameWords(card);
  const runs = new Set(onCard.flatMap((_, from) => onCard.slice(from).map((_, n) => onCard.slice(from, from + n + 1).join(""))));
  if (!words.some((w) => w.length > 1)) return false;
  return runs.has(words.join("")) || words.every((w) => (w.length === 1 ? onCard.some((c) => c.startsWith(w)) : runs.has(w)));
}

// ---- Someone's check ------------------------------------------------------------

/** In 30 days: how many checks someone can start, and how many of them can come to a no. They cost money, half ones too. */
const STARTS = 5;
const NOES = 3;
/** After this many failures in a row to have one deleted, no new ones are started until it works. */
const STUCK_AFTER = 3;
/** Starts the automatic report about someone under 18, which has no person as its sender. */
export const FROM_ID_CHECK = "Sent by the ID check, not by a person:";
/** When a check has surely run out at the company too, so nothing can be added to it any more. */
const OVER_AFTER = "2 hours";
/** Rows only count towards the limits after that, and say nothing about who once they left. */
const KEEP_DAYS = 40;

export type IdCheckState =
  /** "failed": no clear yes. "mismatch": the card is fine, but the profile has another name, birth date or gender. */
  { state: "none" | "failed" | "mismatch" | "checked" } | { state: "open"; url: string };

interface Row { token: string; session_id: string | null; url: string | null; result: string | null; over: boolean }

export interface IdChecks {
  offer: { by: string; about: string } | null;
  status(uid: string): Promise<IdCheckState>;
  /** Starts one, or goes on with the one that's open. */
  start(uid: string): Promise<IdCheckState | { error: "already_checked" | "too_many_tries" | "none_left" | "try_later" }>;
  /** Every minute: results of people who didn't come back to the app, and what still has to be deleted. */
  sweep(): Promise<void>;
}

export function createIdChecks(deps: {
  db: Db; config: Config; mailer: Mailer; matrix: MatrixAdmin; checker?: IdChecker;
  inTurn: <T>(uid: string, work: () => Promise<T>) => Promise<T>;
  warn: (e: unknown, message: string) => void;
  /** Someone's card is known now: blocks and reports from an account they deleted come back. */
  recognised: () => Promise<void>;
  /** Something a person has to look at. */
  alarm: (message: string) => void;
}): IdChecks {
  const { db, config, checker, inTurn, warn, alarm } = deps;
  const monthly = config.idCheck?.monthly ?? 30;
  const returnTo = `${config.matrix.publicUrl.replace(/\/+$/, "")}/id-check-done`;
  const cardHash = (number: string) => createHmac("sha256", config.otpPepper).update(`id-card:${config.idCheck?.country ?? ""}:${number}`).digest("hex");

  const latest = async (uid: string) => (await db.query<Row>(
    "SELECT token, session_id, url, result, expires_at <= now() AS over FROM id_checks WHERE user_id = $1 ORDER BY started_at DESC LIMIT 1", [uid]))[0];

  /** Ends a check and queues its deletion in one step, so there's no result without one. */
  const end = (token: string, result: string) => db.query(
    `UPDATE id_checks SET result = $2, session_id = NULL, url = NULL, delete_at = now() WHERE token = $1 AND result IS NULL`, [token, result]);

  /** The rest is for whoever holds the person's turn. */
  async function settle(uid: string, row: Row): Promise<void> {
    if (row.result !== null) return;
    if (!row.session_id || row.over) return void (await end(row.token, "dropped"));
    if (!checker) return;
    const seen = await checker.look(row.session_id, row.token);
    if (seen.state === "open") return;
    if (seen.state === "no") warn(undefined, `an ID check came to a no: ${seen.why ?? "unknown"}`);
    if (seen.state !== "yes") await end(row.token, seen.state === "no" ? "failed" : "dropped");
    else if (ageOn(new Date(seen.card.birthDate)) < 18) await tooYoung(uid, row.token);
    else await match(uid, row.token, seen.card);
    void forget(row.token);
  }

  /** Compared here rather than by the company, which this way isn't told anything about the profile. */
  async function match(uid: string, token: string, card: IdCard) {
    const [me] = await db.query<{ name: string }>("SELECT display_name AS name FROM profiles WHERE user_id = $1", [uid]);
    const name = me && nameFits(me.name, card.name) ? me.name : null;
    const hash = cardHash(card.number);
    // Their own account from before, recognised by its address, counts as this card's too.
    const [taken] = await db.query("SELECT 1 FROM users WHERE left_card = $2 AND id <> $1", [uid, hash]);
    if (taken && name) return void (await end(token, "failed"));
    try {
      await db.query(
        `WITH same AS (
           UPDATE profiles SET id_checked_at = now(), id_hash = $5 WHERE user_id = $1 AND birth_date = $3 AND gender = $4 AND display_name = $6 RETURNING 1
         )
         UPDATE id_checks SET result = CASE WHEN EXISTS (SELECT 1 FROM same) THEN 'checked' ELSE 'mismatch' END,
           session_id = NULL, url = NULL, delete_at = now()
         WHERE token = $2 AND result IS NULL`,
        [uid, token, card.birthDate, card.gender, hash, name],
      );
    } catch (e) {
      // This card already has an account. Not said to whoever holds it now: it would tell them there is one.
      // The error itself isn't logged, since it holds the hash.
      if ((e as { code?: string }).code !== "23505") throw e;
      await end(token, "failed");
      return;
    }
    // If this doesn't work, the sweep does it.
    await deps.recognised().catch((e: unknown) => warn(e, "bringing back blocks failed; will retry"));
  }

  /** Closed at once, but not deleted: a moderator hears of it, and can open it again if the check was wrong. */
  async function tooYoung(uid: string, token: string) {
    await db.query(
      `WITH ended AS (
         UPDATE id_checks SET result = 'failed', session_id = NULL, url = NULL, delete_at = now() WHERE token = $2 AND result IS NULL RETURNING 1
       )
       INSERT INTO reports (reported, reason, details) SELECT $1, 'underage', $3 FROM ended`,
      [uid, token, `${FROM_ID_CHECK} the ID card says they are under 18. The account was banned. Unban it if this is wrong.`],
    );
    await changeBan({ ...deps, log: (e) => warn(e, "matrix lock change failed") }, uid, true);
    const log = (e: unknown) => warn(e, "report notice failed");
    void notifyModerators({ ...deps, log }).catch(log);
  }

  /**
   * Has the company delete a check. Until it has run out someone could still have its page open, so it
   * only counts as gone when it's deleted after that: before then it's asked once more.
   */
  async function forget(token: string): Promise<void> {
    if (!checker) return;
    try {
      await checker.forget(token);
      await db.query("UPDATE id_checks SET delete_at = CASE WHEN expires_at > now() THEN expires_at END, delete_tries = 0 WHERE token = $1 AND result IS NOT NULL", [token]);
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
  }

  async function state(uid: string): Promise<IdCheckState> {
    const [p] = await db.query("SELECT 1 FROM profiles WHERE user_id = $1 AND id_checked_at IS NOT NULL", [uid]);
    if (p) return { state: "checked" };
    const row = await latest(uid);
    if (row?.url && row.result === null && !row.over) return { state: "open", url: row.url };
    return { state: row?.result === "failed" || row?.result === "mismatch" ? row.result : "none" };
  }

  /** A look that fails changes nothing: the check is still open, and the sweep looks again. */
  async function lookAgain(uid: string) {
    const row = await latest(uid);
    if (row) await settle(uid, row).catch((e: unknown) => warn(e, "looking at an ID check failed"));
  }

  return {
    offer: checker ? { by: checker.by, about: checker.about } : null,

    status: (uid) => inTurn(uid, async () => {
      await lookAgain(uid);
      return state(uid);
    }),

    start: (uid) => inTurn(uid, async () => {
      if (!checker) return { error: "try_later" as const };
      await lookAgain(uid);
      const now = await state(uid);
      if (now.state === "open") return now;
      if (now.state === "checked") return { error: "already_checked" as const };
      const [used] = await db.query<{ noes: number; mine: number; month: number; stuck: boolean }>(
        `SELECT count(*) FILTER (WHERE user_id = $1 AND result IN ('failed', 'mismatch') AND started_at > now() - interval '30 days')::int AS noes,
           count(*) FILTER (WHERE user_id = $1 AND result <> 'not_started' AND started_at > now() - interval '30 days')::int AS mine,
           count(*) FILTER (WHERE result IS DISTINCT FROM 'not_started' AND started_at >= date_trunc('month', now()))::int AS month,
           COALESCE(bool_or(delete_at IS NOT NULL AND delete_tries >= $2), false) AS stuck
         FROM id_checks`,
        [uid, STUCK_AFTER],
      );
      if (used!.stuck) return { error: "try_later" as const };
      if (used!.noes >= NOES || used!.mine >= STARTS) return { error: "too_many_tries" as const };
      if (used!.month >= monthly) return { error: "none_left" as const };
      // A new one every time, so having one deleted never takes a later one with it. Written down
      // first: if the answer gets lost, whatever was started is still deleted.
      const token = randomBytes(16).toString("hex");
      await db.query(
        `INSERT INTO id_checks (token, user_id, expires_at, delete_at) VALUES ($1, $2, now() + interval '${OVER_AFTER}', now() + interval '${OVER_AFTER}')`,
        [token, uid],
      );
      try {
        const { sessionId, url } = await checker.start(token, returnTo);
        await db.query("UPDATE id_checks SET session_id = $2, url = $3 WHERE token = $1", [token, sessionId, url]);
        return { state: "open" as const, url };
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
      await db.query("UPDATE id_checks SET result = 'dropped', session_id = NULL, url = NULL, delete_at = now() WHERE result IS NULL AND user_id IS NULL");
      const due = await db.query<{ token: string }>(
        "SELECT token FROM id_checks WHERE result IS NOT NULL AND delete_at <= now() ORDER BY delete_at LIMIT 20",
      );
      for (const { token } of due) await forget(token);
      await deps.recognised();
      await db.query("DELETE FROM id_checks WHERE delete_at IS NULL AND started_at < now() - make_interval(days => $1)", [KEEP_DAYS]);
    },
  };
}
