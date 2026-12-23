import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { inboxKey } from "./emailProviders.js";
import { normalizeEmail, type Mailer } from "./mail.js";
import { escapeHtml, page } from "./pages.js";
import { PLATFORMS, platformList, waitlistConfirmEmail, waitlistLaunchEmail, type Platform } from "./waitlistEmails.js";

/**
 * "Tell me when it's out": people leave an email on the website, confirm it from the email we
 * send (double opt-in, so nobody can sign up someone else), and get one email per platform when
 * its beta opens. Links carry an HMAC of the row id, so no tokens are stored.
 */

/**
 * Sign-ups that may send a confirmation email per hour, across everyone, so a flood can't get our
 * mail account suspended. One that turns out to need no email counts too: otherwise someone could
 * fill the rest and tell from their own inbox whether another address is on the list.
 */
export const CONFIRMS_PER_HOUR_GLOBAL = 30;
/** A second sign-up with the same address within this time doesn't send another email. */
const RESEND_AFTER_MINUTES = 2;
/** Confirmation emails per unconfirmed sign-up, so nobody can keep sending them to someone else's inbox. */
export const CONFIRMS_PER_SIGNUP = 3;

type Purpose = "confirm" | "unsubscribe";

export function waitlistToken(pepper: string, purpose: Purpose, id: string): string {
  return createHmac("sha256", pepper).update(`waitlist:${purpose}:${id}`).digest("base64url").slice(0, 32);
}

export function waitlistUrl(config: Config, purpose: Purpose, id: string): string {
  return `${config.siteUrl}/notify/${purpose}?id=${id}&t=${waitlistToken(config.otpPepper, purpose, id)}`;
}

/** Checkbox values from a form ("on") or JSON (true). */
const flag = z.union([z.boolean(), z.string()]).optional().transform((v) => v === true || v === "on" || v === "true" || v === "1");

const signUpInput = z.object({
  email: z.string().max(320),
  android: flag,
  ios: flag,
  /** Honeypot: hidden on the form, so only bots fill it in. */
  website: z.string().max(500).optional(),
  /** Token from the Cloudflare Turnstile widget on the form. */
  "cf-turnstile-response": z.string().max(2048).optional(),
});

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Asks Cloudflare whether a Turnstile token is a passed check, made for our site, and not used
 * before. Any error counts as not passed.
 */
export async function verifyTurnstile(secret: string, token: string, ip: string, siteUrl: string): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch(SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean; hostname?: string };
    return data.success === true && data.hostname === new URL(siteUrl).hostname;
  } catch {
    return false;
  }
}

const linkInput = z.object({ id: z.string().uuid(), t: z.string().max(64) });

/**
 * Browsers send a user agent and say which page a POST came from (Origin, or Referer from old
 * ones). Scripts that sign strangers' addresses up to every form they find ("subscription
 * bombing") usually send neither, so without them nothing is emailed.
 */
function fromOurPage(req: FastifyRequest, siteUrl: string): boolean {
  if (!req.headers["user-agent"]) return false;
  const origin = req.headers.origin;
  if (origin) return origin === siteUrl;
  const referer = req.headers.referer;
  return typeof referer === "string" && (referer === siteUrl || referer.startsWith(`${siteUrl}/`));
}

function wantsJson(req: FastifyRequest): boolean {
  return (req.headers.accept ?? "").includes("application/json");
}

function htmlPage(reply: FastifyReply, status: number, title: string, body: string, siteUrl: string) {
  return reply.code(status).type("text/html; charset=utf-8").header("cache-control", "no-store").send(page(title, body, siteUrl));
}

const back = (siteUrl: string) => `<p><a href="/">Back to ${escapeHtml(new URL(siteUrl).host)}</a></p>`;

/** Sign-ups nobody confirmed are deleted after 7 days. Also run on a timer, so it doesn't wait for the next one. */
export async function deleteExpiredSignUps(db: Db): Promise<void> {
  await db.query("DELETE FROM waitlist WHERE confirmed_at IS NULL AND created_at < now() - interval '7 days'");
}

export function registerWaitlist(app: FastifyInstance, deps: { db: Db; config: Config; mailer: Mailer }) {
  const { db, config, mailer } = deps;
  const html = (reply: FastifyReply, status: number, title: string, body: string) => htmlPage(reply, status, title, body, config.siteUrl);

  function validLink(query: unknown, purpose: Purpose): string | null {
    const parsed = linkInput.safeParse(query);
    if (!parsed.success) return null;
    const expected = waitlistToken(config.otpPepper, purpose, parsed.data.id);
    const given = Buffer.from(parsed.data.t);
    const want = Buffer.from(expected);
    return given.length === want.length && timingSafeEqual(given, want) ? parsed.data.id : null;
  }

  /** Unconfirmed sign-ups expire after 7 days even before they're deleted. */
  const STILL_VALID = "(confirmed_at IS NOT NULL OR created_at >= now() - interval '7 days')";

  const invalidLink = (reply: FastifyReply) =>
    html(
      reply,
      404,
      "Link not valid",
      `<h1>This link isn't valid any more</h1>
<p>It may have expired: unconfirmed sign-ups are deleted after 7 days. You can sign up again on the website.</p>${back(config.siteUrl)}`,
    );

  app.post("/notify", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const body = signUpInput.parse(req.body);
    const json = wantsJson(req);
    const fail = (status: number, error: string, message: string) =>
      json
        ? reply.code(status).send({ error })
        : html(reply, status, "Something went wrong", `<h1>Something went wrong</h1><p>${message}</p>${back(config.siteUrl)}`);
    const done = () =>
      json
        ? reply.send({ ok: true })
        : html(
            reply,
            200,
            "Check your email",
            `<h1>Check your email</h1>
<p>If you haven't confirmed this address before, we've sent you an email. Tap the button in it to confirm, and we'll tell you when the beta opens.</p>
<p class="meta">Can't find it? Look in your spam or promotions folder.</p>${back(config.siteUrl)}`,
          );

    // A bot: pretend it worked, so it doesn't learn what to change.
    if (body.website) return done();
    if (!fromOurPage(req, config.siteUrl)) {
      app.log.warn({ ip: req.ip }, "waitlist sign-up without browser headers ignored");
      return done();
    }
    // Without a Turnstile key a script could make us email strangers, so the form stays off
    // (except in development).
    if (!config.turnstileSecret && !config.devOtp) {
      app.log.warn("waitlist sign-up refused: TURNSTILE_SECRET is not set");
      return fail(503, "not_available", "Sign-ups aren't open right now.");
    }
    if (config.turnstileSecret && !(await verifyTurnstile(config.turnstileSecret, body["cf-turnstile-response"] ?? "", req.ip, config.siteUrl))) {
      app.log.warn({ ip: req.ip }, "waitlist sign-up failed the Turnstile check");
      return fail(400, "check_failed", "We couldn't check that you're a person. Please reload the page and try again.");
    }
    const email = normalizeEmail(body.email);
    if (!email) return fail(400, "invalid_email", "That doesn't look like an email address.");
    if (!body.android && !body.ios) return fail(400, "no_platform", "Pick Android, iOS or both.");

    // One at a time from here (the API is a single process): several spellings of one address sent at
    // once would each miss what the others had counted.
    const before = signUps;
    let next!: () => void;
    signUps = new Promise((resolve) => (next = resolve));
    await before;
    try {
      return await signUp(body.android, body.ios, email, done);
    } finally {
      next();
    }
  });

  let signUps: Promise<void> = Promise.resolve();

  async function signUp(android: boolean, ios: boolean, email: string, done: () => unknown) {
    await deleteExpiredSignUps(db);
    await db.query("DELETE FROM waitlist_uses WHERE at <= now() - interval '1 hour'");
    const [place] = await db.query(
      `INSERT INTO waitlist_uses (at) SELECT now() WHERE (SELECT count(*) FROM waitlist_uses) < ${CONFIRMS_PER_HOUR_GLOBAL} RETURNING 1`,
    );
    const [row] = await db.query<{ id: string; android: boolean; ios: boolean; confirmed: boolean; recent: boolean }>(
      `INSERT INTO waitlist (email, android, ios, email_key) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET
         -- A confirmed sign-up keeps what was confirmed: anyone can type an address, so the form
         -- can't add a platform to it (that would send launch emails nobody confirmed).
         android = CASE WHEN waitlist.confirmed_at IS NULL THEN waitlist.android OR EXCLUDED.android ELSE waitlist.android END,
         ios = CASE WHEN waitlist.confirmed_at IS NULL THEN waitlist.ios OR EXCLUDED.ios ELSE waitlist.ios END
       RETURNING id, android, ios, confirmed_at IS NOT NULL AS confirmed,
         COALESCE(confirm_sent_at > now() - interval '${RESEND_AFTER_MINUTES} minutes', false) AS recent`,
      [email, android, ios, inboxKey(email)],
    );
    // Every address gets the same answer at the same speed, so the form can't be used to find out
    // who is on the list: already confirmed, just emailed, or
    // over our hourly mail limit means nothing is sent, and the email goes out in the background.
    if (row.confirmed || row.recent) return done();
    if (!place) {
      app.log.warn("waitlist confirmation skipped: hourly mail limit reached");
      return done();
    }
    // Marked as sent first, in one statement with the wait, so two submits at once can't both
    // email; undone if sending fails, so the person can try again at once.
    const [claimed] = await db.query<{ at: string }>(
      `UPDATE waitlist SET confirm_sent_at = now(), confirm_count = confirm_count + 1
       WHERE id = $1 AND confirmed_at IS NULL AND confirm_count < ${CONFIRMS_PER_SIGNUP}
         AND (confirm_sent_at IS NULL OR confirm_sent_at <= now() - interval '${RESEND_AFTER_MINUTES} minutes')
         -- Other spellings of the same address (name+1@...) reach the same person.
         AND NOT EXISTS (SELECT 1 FROM waitlist o WHERE o.email_key = waitlist.email_key AND o.id <> waitlist.id
           AND (o.confirmed_at IS NOT NULL OR o.confirm_sent_at > now() - interval '${RESEND_AFTER_MINUTES} minutes'))
         AND (SELECT COALESCE(sum(o.confirm_count), 0) FROM waitlist o WHERE o.email_key = waitlist.email_key) < ${CONFIRMS_PER_SIGNUP}
       RETURNING confirm_sent_at::text AS at`,
      [row.id],
    );
    if (!claimed) return done();
    const platforms = PLATFORMS.filter((p) => row[p]);
    const message = waitlistConfirmEmail(platforms, waitlistUrl(config, "confirm", row.id), config.siteUrl);
    mailer.send(email, message.subject, message.text, message.html).catch(async (e) => {
      app.log.error({ err: e }, "sending waitlist confirmation failed");
      // Only this request's own claim: a send that fails late mustn't undo a newer one.
      await db
        .query(
          "UPDATE waitlist SET confirm_sent_at = NULL, confirm_count = confirm_count - 1 WHERE id = $1 AND confirm_sent_at = $2::timestamptz",
          [row.id, claimed.at],
        )
        .catch(() => {});
    });
    return done();
  }

  // Links in emails open a page with a button: mail scanners that open links don't confirm or
  // remove anyone, only a person tapping the button does.
  app.get("/notify/confirm", async (req, reply) => {
    const id = validLink(req.query, "confirm");
    if (!id) return invalidLink(reply);
    const [row] = await db.query<{ android: boolean; ios: boolean }>(`SELECT android, ios FROM waitlist WHERE id = $1 AND ${STILL_VALID}`, [id]);
    if (!row) return invalidLink(reply);
    const action = escapeHtml(waitlistUrl(config, "confirm", id).replace(config.siteUrl, ""));
    return html(
      reply,
      200,
      "Confirm your email",
      `<h1>Confirm your email</h1>
<p>Tap the button and we'll email you once when the Vindhu beta opens on ${platformList(PLATFORMS.filter((p) => row[p]))}.</p>
<form method="post" action="${action}"><button class="primary" type="submit">Confirm my email</button></form>`,
    );
  });

  app.post("/notify/confirm", async (req, reply) => {
    const id = validLink(req.query, "confirm");
    if (!id) return invalidLink(reply);
    const [row] = await db.query<{ android: boolean; ios: boolean }>(
      `UPDATE waitlist SET confirmed_at = COALESCE(confirmed_at, now()) WHERE id = $1 AND ${STILL_VALID} RETURNING android, ios`,
      [id],
    );
    if (!row) return invalidLink(reply);
    const remove = escapeHtml(waitlistUrl(config, "unsubscribe", id).replace(config.siteUrl, ""));
    return html(
      reply,
      200,
      "You're on the list",
      `<h1>You're on the list</h1>
<p>We'll email you once when the Vindhu beta opens on ${platformList(PLATFORMS.filter((p) => row[p]))}. Nothing else.</p>
<p class="meta">Changed your mind? <a href="${remove}">Remove me from the list</a>.</p>${back(config.siteUrl)}`,
    );
  });

  app.get("/notify/unsubscribe", async (req, reply) => {
    const id = validLink(req.query, "unsubscribe");
    if (!id) return invalidLink(reply);
    const action = escapeHtml(waitlistUrl(config, "unsubscribe", id).replace(config.siteUrl, ""));
    return html(
      reply,
      200,
      "Remove me",
      `<h1>Remove your email?</h1>
<p>You won't get the email when the Vindhu beta opens, and your address is deleted.</p>
<form method="post" action="${action}"><button class="primary" type="submit">Remove me from the list</button></form>`,
    );
  });

  // Also the one-click unsubscribe (RFC 8058) that mail apps send from the List-Unsubscribe header.
  app.post("/notify/unsubscribe", async (req, reply) => {
    const id = validLink(req.query, "unsubscribe");
    if (!id) return invalidLink(reply);
    await db.query("DELETE FROM waitlist WHERE id = $1", [id]);
    return html(reply, 200, "Removed", `<h1>You're off the list</h1><p>Your email address is deleted. You won't hear from us.</p>${back(config.siteUrl)}`);
  });
}

export interface NotifyResult {
  sent: number;
  failed: string | null;
  remaining: number;
}

/**
 * Sends the launch email for `platform` to everyone confirmed for it, one at a time, and takes
 * each person off that platform's list right after their email goes out, so a stopped run can be
 * started again without sending anyone two emails.
 */
export async function notifyWaitlist(
  deps: { db: Db; config: Config; mailer: Mailer },
  platform: Platform,
  link: string,
  opts: { limit?: number; delayMs?: number; log?: (line: string) => void } = {},
): Promise<NotifyResult> {
  const { db, config, mailer } = deps;
  const other: Platform = platform === "android" ? "ios" : "android";
  const log = opts.log ?? (() => {});
  const rows = await db.query<{ id: string; email: string; other: boolean }>(
    `SELECT id, email, ${other} AS other FROM waitlist WHERE confirmed_at IS NOT NULL AND ${platform}
     ORDER BY confirmed_at LIMIT $1`,
    [opts.limit ?? 1_000_000],
  );
  let sent = 0;
  let failed: string | null = null;
  for (const row of rows) {
    const unsubscribe = waitlistUrl(config, "unsubscribe", row.id);
    const message = waitlistLaunchEmail(platform, link, unsubscribe, row.other ? other : null, config.siteUrl);
    try {
      await mailer.send(row.email, message.subject, message.text, message.html, {
        "List-Unsubscribe": `<${unsubscribe}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      });
    } catch (e) {
      failed = (e as Error).message;
      log(`stopped: sending to row ${row.id} failed: ${failed}`);
      break;
    }
    await db.query(`UPDATE waitlist SET ${platform} = false WHERE id = $1`, [row.id]);
    await db.query("DELETE FROM waitlist WHERE id = $1 AND NOT android AND NOT ios", [row.id]);
    sent++;
    log(`sent ${sent}/${rows.length}`);
    if (opts.delayMs && sent < rows.length) await new Promise((r) => setTimeout(r, opts.delayMs));
  }
  const [left] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM waitlist WHERE confirmed_at IS NOT NULL AND ${platform}`,
  );
  return { sent, failed, remaining: left.n };
}

/** Confirmed and unconfirmed sign-ups per platform. */
export async function waitlistCounts(db: Db) {
  const [c] = await db.query<Record<string, number>>(
    `SELECT
       count(*) FILTER (WHERE confirmed_at IS NOT NULL AND android)::int AS android,
       count(*) FILTER (WHERE confirmed_at IS NOT NULL AND ios)::int AS ios,
       count(*) FILTER (WHERE confirmed_at IS NOT NULL AND (android OR ios))::int AS people,
       count(*) FILTER (WHERE confirmed_at IS NULL)::int AS unconfirmed
     FROM waitlist`,
  );
  return c;
}
