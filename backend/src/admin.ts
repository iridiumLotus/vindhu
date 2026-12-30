import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { rateLimitKey, windowLimiter } from "./app.js";
import { normalizeEmail, type Mailer } from "./mail.js";
import { matrixUserId, userIdFromMxid, type MatrixAdmin } from "./matrix.js";
import type { IdChecks, Period } from "./idCheck.js";
import { escapeHtml as esc } from "./pages.js";
import { RELAY_MARK, type Relay } from "./relay.js";

/**
 * Moderation dashboard at /admin: review reports (with any messages the reporter chose to
 * attach), resolve or dismiss them, and ban or unban people. Only the addresses in
 * ADMIN_EMAILS can sign in, with a long one-time code by email (see adminCodeEmail).
 *
 * Everything shown here is user content, so every value goes through esc(). The session is a
 * signed, HttpOnly, SameSite=Strict cookie, and state changes are POSTs that also check where they came from (Sec-Fetch-Site, else Origin).
 */

const COOKIE = "vindhu_admin";
const SESSION_HOURS = 12;
const CODE_TTL_MINUTES = 5;
const ADMIN_CODES_PER_HOUR = 5;
/** Of those, how many one outside address can use up, so it can't keep a moderator out by itself. */
const ADMIN_CODES_PER_HOUR_PER_IP = 2;

function sameText(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
const CODE_MAX_ATTEMPTS = 5;
/** Like fail2ban: this many wrong emails or codes from one address within a day bans it. */
const STRIKES_TO_BAN = 5;
const BAN_DAYS = 7;
/** New-report emails to moderators: at most one per this many minutes. */
const REPORT_NOTICE_MINUTES = 15;
const FEEDBACK_NOTICE_MINUTES = 60;
/** The most ID checks the dashboard takes as a limit: they cost money, and a slip of the finger shouldn't cost much. */
const MOST_ID_CHECKS = 500;

export const REASONS: Record<string, string> = {
  fake_profile: "Fake profile",
  hides_marriage: "Married but says single",
  harassment: "Harassment",
  inappropriate: "Inappropriate",
  scam: "Scam",
  underage: "Under 18",
  other: "Other",
};

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(`admin-session:${payload}`).digest("base64url");
}

export function makeSession(secret: string, email: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ e: email, x: now + SESSION_HOURS * 3600_000 })).toString("base64url");
  return `${payload}.${sign(secret, payload)}`;
}

/** The moderator's email, if the cookie is a valid, unexpired session for someone still listed. */
/** Addresses on the server's own network (LAN, Docker, loopback). */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/, "").match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  const l = ip.toLowerCase();
  return l === "::1" || /^f[cd]/.test(l) || l.startsWith("fe80:");
}

export function readSession(secret: string, admins: string[], value: string | undefined, now = Date.now()): string | null {
  if (!value) return null;
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(secret, payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { e, x } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { e: string; x: number };
    return typeof e === "string" && typeof x === "number" && x > now && admins.includes(e) ? e : null;
  } catch {
    return null;
  }
}

function cookieValue(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

function hashCode(pepper: string, email: string, code: string): string {
  return createHash("sha256").update(`${pepper}:admin:${email}:${code}`).digest("hex");
}

/** Moderator codes are 128 random bits (32 hex characters), not the apps' 6 digits: the per-code and
 * per-hour limits still allow 25 guesses an hour, and the per-address ban can be dodged by changing
 * address, so the code itself has to be unguessable. */
const ADMIN_CODE = /^[0-9a-f]{32}$/;

/** The moderator sign-in email. Plain text, like the report notice, with the code kept out of the subject. */
function adminCodeEmail(code: string): { subject: string; text: string } {
  return {
    subject: "Vindhu moderation: your sign-in code",
    text:
      `Your Vindhu moderation sign-in code is:\n\n${code}\n\n` +
      `Paste it into the dashboard's sign-in page. It expires in ${CODE_TTL_MINUTES} minutes.\n\n` +
      `If you didn't ask for this code, you can ignore this email. Someone may have typed your address by mistake.`,
  };
}

function when(d: string | Date | null): string {
  if (!d) return "";
  const date = new Date(d);
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function adminPage(title: string, body: string, signedInAs?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<!-- The site sends "Referrer-Policy: no-referrer", under which forms post "Origin: null". Over plain
HTTP (the LAN) browsers send no Sec-Fetch-Site either, so this keeps the real origin for our own forms. -->
<meta name="referrer" content="same-origin">
<title>${esc(title)} · Vindhu moderation</title>
<style>
  :root { color-scheme: light dark; --fg: #22102f; --muted: #6b5a78; --bg: #f6f0fa; --card: #fff; --line: #eadcf5; --accent: #6e2fa6; --danger: #b3261e; --soft: #f3eafb; }
  @media (prefers-color-scheme: dark) { :root { --fg: #f4eefa; --muted: #b9a8c9; --bg: #120a1a; --card: #1d1328; --line: #3a2a4a; --accent: #d9a7ff; --danger: #ffb4ab; --soft: #2c1d3b; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; padding: 14px 16px; border-bottom: 1px solid var(--line); background: var(--card); }
  header strong { font-size: 1.05rem; margin-right: auto; }
  header a { color: var(--accent); text-decoration: none; font-weight: 600; }
  header a.on { text-decoration: underline; }
  main { max-width: 900px; margin: 0 auto; padding: 20px 16px 60px; }
  h1 { font-size: 1.4rem; margin: 0 0 14px; } h2 { font-size: 1.05rem; margin: 22px 0 8px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 16px 18px; margin: 0 0 14px; }
  .row { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; }
  .muted { color: var(--muted); } .small { font-size: .85rem; }
  .tag { display: inline-block; padding: 1px 10px; border-radius: 999px; background: var(--soft); color: var(--accent); font-weight: 700; font-size: .82rem; }
  .tag.bad { color: var(--danger); }
  a { color: var(--accent); }
  .details { white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0 0; }
  .evidence { margin: 10px 0 0; padding: 10px 12px; border-radius: 12px; background: var(--soft); }
  .msg { margin: 4px 0; overflow-wrap: anywhere; white-space: pre-wrap; }
  .msg b { font-weight: 700; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .actions form { margin: 0; }
  button, input[type=submit] { font: inherit; font-weight: 600; padding: 8px 16px; border-radius: 999px; border: 1px solid var(--line); background: var(--soft); color: var(--fg); cursor: pointer; }
  button.danger { background: var(--danger); border-color: var(--danger); color: #fff; }
  @media (prefers-color-scheme: dark) { button.danger { color: #410e0b; } }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  @media (prefers-color-scheme: dark) { button.primary { color: #22102f; } }
  input[type=email], input[type=text], input[type=number] { font: inherit; padding: 10px 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); color: var(--fg); width: 100%; max-width: 320px; }
  input[type=number] { width: 7em; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; margin: 0; } dt { color: var(--muted); } dd { margin: 0; overflow-wrap: anywhere; }
  .notice { padding: 10px 14px; border-radius: 12px; background: var(--soft); margin: 0 0 14px; }
</style>
</head>
<body>
${signedInAs ? `<header><strong>Vindhu moderation</strong><a href="/admin">Open reports</a><a href="/admin?status=closed">Closed</a><a href="/admin/banned">Banned</a><a href="/admin/feedback">Feedback</a><a href="/admin/id-checks">ID checks</a><form method="post" action="/admin/logout" style="margin:0"><button type="submit">Sign out</button></form></header>` : ""}
<main>${body}</main>
</body>
</html>`;
}

function send(reply: FastifyReply, status: number, html: string) {
  return reply
    .code(status)
    .type("text/html; charset=utf-8")
    .header("cache-control", "no-store")
    .header("x-robots-tag", "noindex")
    .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
    .send(html);
}

interface ReportRow {
  id: string;
  reason: string;
  details: string;
  evidence: { sender: string; body: string; timestamp: number; edited?: boolean }[] | string | null;
  created_at: string;
  status: string;
  closed_at: string | null;
  closed_by: string | null;
  reporter: string | null;
  reported: string | null;
  reporter_email: string | null;
  reporter_name: string | null;
  reported_email: string | null;
  reported_name: string | null;
  reported_banned: boolean | null;
  reports_against: number;
  matched: boolean | null;
  left_hash: string | null;
  left_card: boolean;
  from_id_check: boolean;
  returned_at: string | null;
}

interface FeedbackRow {
  id: string;
  user_id: string;
  message: string;
  email: string | null;
  platform: string;
  app_version: string;
  device: string;
  system: string;
  created_at: string;
  done_at: string | null;
  done_by: string | null;
  account_email: string | null;
  name: string | null;
}

const REPORT_SELECT = `
  SELECT r.id, r.reason, r.details, r.evidence, r.matched, r.created_at, r.status, r.closed_at, r.closed_by, r.reporter, r.reported,
    r.left_hash, r.left_card IS NOT NULL AS left_card, r.from_id_check, r.returned_at,
    ru.email AS reporter_email, rp.display_name AS reporter_name,
    tu.email AS reported_email, tp.display_name AS reported_name, tu.banned AS reported_banned,
    (SELECT count(DISTINCT x.reporter) FROM reports x WHERE x.reported = r.reported)::int AS reports_against
  FROM reports r
  LEFT JOIN users ru ON ru.id = r.reporter LEFT JOIN profiles rp ON rp.user_id = r.reporter
  LEFT JOIN users tu ON tu.id = r.reported LEFT JOIN profiles tp ON tp.user_id = r.reported`;

export function registerAdmin(
  app: FastifyInstance,
  deps: {
    db: Db;
    config: Config;
    mailer: Mailer;
    matrix: MatrixAdmin;
    /** Runs one account's chat account changes one after another. */
    inTurn: <T>(uid: string, work: () => Promise<T>) => Promise<T>;
    /** What's kept of the address of someone who deletes their account. */
    leftHash: (email: string) => string;
    idChecks: Pick<IdChecks, "offer" | "limits" | "setLimit">;
  },
) {
  const { db, config, mailer, matrix, inTurn, leftHash, idChecks } = deps;
  const codesByIp = windowLimiter(ADMIN_CODES_PER_HOUR_PER_IP, 60 * 60_000);
  const admins = config.adminEmails;
  const secret = config.jwtSecret;

  function moderator(req: FastifyRequest): string | null {
    return readSession(secret, admins, cookieValue(req, COOKIE));
  }

  /** From the server's own network, not through Cloudflare (which always adds CF-Connecting-IP), and
   * not from Docker's gateway: Docker hands some outside visitors' connections over from there. */
  const local = (req: FastifyRequest) =>
    !req.headers["cf-connecting-ip"] &&
    isPrivateAddress(req.ip) &&
    !(config.dockerGateway && req.ip.replace(/^::ffff:/, "") === config.dockerGateway);

  /** Only over HTTPS: on the LAN the dashboard is plain HTTP, where browsers drop Secure cookies. */
  const secureFlag = (req: FastifyRequest) => (req.protocol === "https" || req.headers["cf-connecting-ip"] ? "; Secure" : "");

  async function banned(req: FastifyRequest): Promise<boolean> {
    if (local(req)) return false;
    return (await db.query("SELECT 1 FROM admin_bans WHERE ip = $1 AND until > now()", [rateLimitKey(req.ip)])).length > 0;
  }

  /** A wrong email or code. Enough of them bans the address (never the server's own network). */
  async function strike(req: FastifyRequest) {
    if (local(req)) return;
    const ip = rateLimitKey(req.ip);
    await db.query("DELETE FROM admin_strikes WHERE at < now() - interval '1 day'");
    await db.query("INSERT INTO admin_strikes (ip) VALUES ($1)", [ip]);
    const [c] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM admin_strikes WHERE ip = $1", [ip]);
    if (c.n < STRIKES_TO_BAN) return;
    await db.query(
      `INSERT INTO admin_bans (ip, until) VALUES ($1, now() + interval '${BAN_DAYS} days')
       ON CONFLICT (ip) DO UPDATE SET until = EXCLUDED.until`,
      [ip],
    );
    await db.query("DELETE FROM admin_strikes WHERE ip = $1", [ip]);
    app.log.warn({ ip }, "moderation sign-in: address banned after repeated wrong emails or codes");
  }

  const bannedPage = (reply: FastifyReply) =>
    send(
      reply,
      403,
      adminPage("Blocked", `<h1>Too many failed sign-ins</h1><p>Sign-in is blocked from your network for ${BAN_DAYS} days.</p>`),
    );

  /** Whether this request reached a dashboard route. Uses the route the router matched (after it
   * decoded the path), not the raw URL, so "/%61dmin" and similar spellings can't slip past. */
  const adminRoute = (req: FastifyRequest) => {
    if ((req.routeOptions?.url ?? "").startsWith("/admin")) return true;
    let path = req.url.split("?")[0];
    try {
      path = decodeURIComponent(path);
    } catch {
      return true; // undecodable: treat as the dashboard and refuse it below
    }
    return /^\/+admin(\/|$)/i.test(path);
  };

  /** Local only unless ADMIN_PUBLIC, and banned addresses can't sign in. Sends the refusal and returns
   * true when the request must stop. Runs on every request and again inside each dashboard handler. */
  async function refused(req: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    if (admins.length === 0 || (!config.adminPublic && !local(req))) {
      reply.code(404).send({ error: "not_found" });
      return true;
    }
    if (!moderator(req) && (await banned(req))) {
      bannedPage(reply);
      return true;
    }
    return false;
  }

  app.addHook("onRequest", async (req, reply) => {
    if (!adminRoute(req)) return;
    if (await refused(req, reply)) return reply;
  });

  /** A POST from another site (no SameSite cookie would reach us, but belt and braces). */
  function foreign(req: FastifyRequest): boolean {
    // Browsers say where a request came from. Origin alone isn't enough: under the site-wide
    // "Referrer-Policy: no-referrer" they send "Origin: null" even for the admin page's own forms.
    const site = req.headers["sec-fetch-site"];
    if (typeof site === "string") return site !== "same-origin";
    const origin = req.headers.origin;
    if (!origin) return false;
    try {
      return new URL(origin).host !== req.headers.host;
    } catch {
      return true;
    }
  }

  const loginPage = (reply: FastifyReply, notice = "") =>
    send(
      reply,
      200,
      adminPage(
        "Sign in",
        `<h1>Vindhu moderation</h1>${notice ? `<p class="notice">${esc(notice)}</p>` : ""}
<form method="post" action="/admin/login" class="card">
<p>We'll email a sign-in code to moderator addresses.</p>
<p><input type="email" name="email" required autocomplete="email" placeholder="you@example.com"></p>
<button class="primary" type="submit">Send code</button>
</form>`,
      ),
    );

  const codePage = (reply: FastifyReply, email: string, notice = "") =>
    send(
      reply,
      200,
      adminPage(
        "Enter code",
        `<h1>Enter your code</h1>${notice ? `<p class="notice">${esc(notice)}</p>` : ""}
<form method="post" action="/admin/verify" class="card">
<p>If ${esc(email)} is a moderator address, a sign-in code is on its way. It expires in ${CODE_TTL_MINUTES} minutes.</p>
<input type="hidden" name="email" value="${esc(email)}">
<p><input type="text" name="code" required autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="64" placeholder="Paste the code from the email"></p>
<button class="primary" type="submit">Sign in</button>
</form>
<p class="small"><a href="/admin">Start again</a></p>`,
      ),
    );

  /** Wraps a handler that needs a signed-in moderator (and, for POSTs, a same-site request). */
  function guarded(handler: (req: FastifyRequest, reply: FastifyReply, who: string) => unknown) {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      if (await refused(req, reply)) return reply;
      const who = moderator(req);
      if (!who) return req.method === "GET" ? loginPage(reply) : reply.code(401).send({ error: "unauthorized" });
      if (req.method === "POST" && foreign(req)) return reply.code(403).send({ error: "forbidden" });
      return handler(req, reply, who);
    };
  }

  // ---- Sign-in --------------------------------------------------------------

  app.post("/admin/login", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (req, reply) => {
    if (await refused(req, reply)) return reply;
    if (foreign(req)) return reply.code(403).send({ error: "forbidden" });
    const raw = z.object({ email: z.string().max(320) }).parse(req.body).email;
    const email = normalizeEmail(raw);
    if (!email) return loginPage(reply, "That doesn't look like an email address.");
    // No strike here: striking only non-moderator addresses would let anyone find out who the
    // moderators are. Sign-ins are rate-limited; wrong codes strike in /admin/verify.
    // Everyone sees the same page, so this doesn't reveal who the moderators are.
    if (admins.includes(email)) {
      const code = randomBytes(16).toString("hex"); // must match ADMIN_CODE
      // At most one new code per address per minute (an upsert that skips rows issued less than a
      // minute ago) and ADMIN_CODES_PER_HOUR an hour, so the form can't flood a moderator's inbox.
      // The server's own network has its own count, so nobody outside can use it up.
      const counted = local(req) ? `admin:local:${email}` : `admin:${email}`;
      const ipAndEmail = `${rateLimitKey(req.ip)} ${email}`;
      const [h] = await db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM email_code_events WHERE email = $1 AND kind = 'sent' AND at > now() - interval '1 hour'",
        [counted],
      );
      const allowed = h.n < ADMIN_CODES_PER_HOUR && (local(req) || codesByIp.wait(ipAndEmail) === 0);
      const issued = !allowed ? [] : await db.query(
        `INSERT INTO email_codes (email, code_hash, expires_at, attempts)
         VALUES ($1, $2, now() + interval '${CODE_TTL_MINUTES} minutes', 0)
         ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0
         WHERE email_codes.expires_at < now() + interval '${CODE_TTL_MINUTES - 1} minutes'
         RETURNING 1`,
        [`admin:${email}`, hashCode(config.otpPepper, email, code)],
      );
      if (issued.length === 1) {
        if (!local(req)) codesByIp.take(ipAndEmail);
        await db.query("INSERT INTO email_code_events (email, kind) VALUES ($1, 'sent')", [counted]);
        const m = adminCodeEmail(code);
        // Sent in the background: waiting for the mail server only for moderator addresses would let
        // anyone tell from the response time which addresses are moderators.
        mailer
          .send(email, m.subject, m.text)
          .catch((e) => app.log.error({ err: e }, "sending admin code failed"));
      }
    }
    return codePage(reply, email);
  });

  app.post("/admin/verify", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (req, reply) => {
    if (await refused(req, reply)) return reply;
    if (foreign(req)) return reply.code(403).send({ error: "forbidden" });
    const body = z.object({ email: z.string().max(320), code: z.string().max(64) }).parse(req.body);
    const email = normalizeEmail(body.email) ?? "";
    const code = body.code.trim().toLowerCase();
    const rows = await db.query<{ code_hash: string }>(
      `UPDATE email_codes SET attempts = attempts + 1
       WHERE email = $1 AND attempts < $2 AND expires_at > now() RETURNING code_hash`,
      [`admin:${email}`, CODE_MAX_ATTEMPTS],
    );
    const ok =
      admins.includes(email) &&
      ADMIN_CODE.test(code) &&
      rows.length === 1 &&
      sameText(rows[0].code_hash, hashCode(config.otpPepper, email, code)) &&
      (await db.query("DELETE FROM email_codes WHERE email = $1 RETURNING 1", [`admin:${email}`])).length === 1;
    if (!ok) {
      await strike(req);
      if (await banned(req)) return bannedPage(reply);
      return codePage(reply, email, "That code didn't work. Check it, or start again for a new one.");
    }
    await db.query("DELETE FROM admin_strikes WHERE ip = $1", [rateLimitKey(req.ip)]);
    reply.header(
      "set-cookie",
      `${COOKIE}=${makeSession(secret, email)}; Path=/admin; Max-Age=${SESSION_HOURS * 3600}; HttpOnly${secureFlag(req)}; SameSite=Strict`,
    );
    return reply.redirect("/admin", 303);
  });

  app.post("/admin/logout", async (req, reply) => {
    if (await refused(req, reply)) return reply;
    if (foreign(req)) return reply.code(403).send({ error: "forbidden" });
    reply.header("set-cookie", `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly${secureFlag(req)}; SameSite=Strict`);
    return reply.redirect("/admin", 303);
  });

  // ---- Reports --------------------------------------------------------------

  function person(id: string | null, name: string | null, email: string | null, extra = ""): string {
    if (!id) return `<span class="muted">deleted account</span>`;
    return `<a href="/admin/users/${esc(id)}">${esc(name ?? "(no profile)")}</a> <span class="muted small">${esc(email ?? "")}</span>${extra}`;
  }

  // The lists only show the start of a report's messages: hundreds of reports full of long ones would
  // make a page no browser can open. The report's own page has all of it.
  const LISTED = 50, LISTED_MESSAGES = 5, LISTED_LETTERS = 500;

  function evidenceHtml(r: ReportRow, whole: boolean): string {
    const list = typeof r.evidence === "string" ? (JSON.parse(r.evidence) as ReportRow["evidence"]) : r.evidence;
    if (!Array.isArray(list) || list.length === 0) return "";
    const label = (mxid: string) => {
      // The apps send "me"/"them" (from the reporter's point of view).
      if (mxid === "me") return "Reporter";
      if (mxid === "them") return "Reported";
      const uid = userIdFromMxid(mxid, config.matrix.serverName);
      if (uid && uid === r.reporter) return "Reporter";
      if (uid && uid === r.reported) return "Reported";
      return mxid;
    };
    const shown = whole ? list.length : LISTED_MESSAGES;
    const cut = list.length > shown || (!whole && list.some((m) => m.body.length > LISTED_LETTERS));
    const items = [...list]
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(0, shown)
      .map((m) => `<p class="msg"><b>${esc(label(m.sender))}</b> <span class="muted small">${esc(when(new Date(m.timestamp)))}${m.edited ? " · changed after it was sent" : ""}</span><br>${esc(whole || m.body.length <= LISTED_LETTERS ? m.body : `${m.body.slice(0, LISTED_LETTERS)}…`)}</p>`)
      .join("");
    return `<div class="evidence"><p class="small muted" style="margin:0 0 4px">Messages the reporter attached (decrypted on their phone). Unverified: the server can't read chats, so the reporter's app could have changed these.</p>${items}${cut ? `<p class="small"><a href="/admin/reports/${esc(r.id)}">Show everything (${list.length === 1 ? "1 message" : `${list.length} messages`})</a></p>` : ""}</div>`;
  }

  function reportCard(r: ReportRow, withActions: boolean, whole = false): string {
    const banned = r.reported_banned ? ` <span class="tag bad">banned</span>` : "";
    const count = r.reports_against > 1 ? ` <span class="tag bad">reported by ${r.reports_against} people</span>` : "";
    const gone = r.reported && r.returned_at
      ? `<br><span class="muted small">Deleted the account this report is about, and came back with a new one (linked ${esc(when(r.returned_at))}).</span>`
      : !r.reported && r.left_hash
        ? `<br><span class="muted small">If they sign up again with the same email address${r.left_card ? ", or have the same ID card checked" : ""}, this report is linked to the new account.</span>`
        : "";
    const closed =
      r.status !== "open"
        ? `<p class="small muted">${r.status === "resolved" ? "Resolved" : "Dismissed"} ${esc(when(r.closed_at))} by ${esc(r.closed_by ?? "")}</p>`
        : "";
    const actions =
      withActions && r.status === "open"
        ? `<div class="actions">
<form method="post" action="/admin/reports/${esc(r.id)}/close"><input type="hidden" name="action" value="resolved"><button type="submit">Resolve</button></form>
<form method="post" action="/admin/reports/${esc(r.id)}/close"><input type="hidden" name="action" value="dismissed"><button type="submit">Dismiss</button></form>
${r.reported && !r.reported_banned ? `<form method="post" action="/admin/users/${esc(r.reported)}/ban"><button class="danger" type="submit">Ban reported person</button></form>` : ""}
</div>`
        : "";
    return `<article class="card">
<div class="row"><span class="tag${r.reason === "underage" || r.reason === "harassment" ? " bad" : ""}">${esc(REASONS[r.reason] ?? r.reason)}</span><span class="muted small">${esc(when(r.created_at))}</span></div>
<p style="margin:10px 0 0">Reported: ${person(r.reported, r.reported_name, r.reported_email, banned + count)}${gone}</p>
<p style="margin:2px 0 0" class="small">By: ${r.from_id_check ? "the ID check" : person(r.reporter, r.reporter_name, r.reporter_email)}${r.matched === false ? ` <span class="muted">(they weren't matched when this was sent)</span>` : ""}</p>
${r.details ? `<p class="details">${esc(r.details)}</p>` : ""}
${evidenceHtml(r, whole)}${closed}${actions}
</article>`;
  }

  app.get(
    "/admin",
    guarded(async (req, reply, who) => {
      const closed = (req.query as { status?: string }).status === "closed";
      const rows = await db.query<ReportRow>(
        closed
          ? `${REPORT_SELECT} WHERE r.status <> 'open' ORDER BY r.created_at DESC LIMIT ${LISTED}`
          : // Everyone's first open report, oldest first, then everyone's second, and so on: one person
            // sending hundreds can't push the others off the page. Reports from deleted accounts take
            // turns as if they were one person's. The ID check's own come first: nobody can write those.
            `${REPORT_SELECT}
             JOIN (SELECT id, row_number() OVER (PARTITION BY reporter, from_id_check ORDER BY created_at, id) AS turn
                   FROM reports WHERE status = 'open') q ON q.id = r.id
             ORDER BY r.from_id_check DESC, q.turn, r.created_at LIMIT ${LISTED}`,
      );
      const [{ total }] = await db.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM reports WHERE status ${closed ? "<>" : "="} 'open'`,
      );
      const title = closed ? "Closed reports" : "Open reports";
      const body =
        rows.length === 0
          ? `<p class="card muted">${closed ? "Nothing closed yet." : "No open reports. All clear."}</p>`
          : rows.map((r) => reportCard(r, !closed)).join("\n");
      return send(reply, 200, adminPage(title, `<h1>${title} <span class="muted">(${total > rows.length ? `${rows.length} of ${total}` : total})</span></h1>${closed ? "" : search()}${body}`, who));
    }),
  );

  app.get(
    "/admin/reports/:id",
    guarded(async (req, reply, who) => {
      const { success, data: id } = z.string().uuid().safeParse((req.params as { id: string }).id);
      const [r] = success ? await db.query<ReportRow>(`${REPORT_SELECT} WHERE r.id = $1`, [id]) : [];
      if (!r) return send(reply, 404, adminPage("Not found", "<h1>Report not found</h1>", who));
      return send(reply, 200, adminPage("Report", `<h1>Report</h1>${reportCard(r, true, true)}`, who));
    }),
  );

  app.post(
    "/admin/reports/:id/close",
    guarded(async (req, reply, who) => {
      const id = z.string().uuid().parse((req.params as { id: string }).id);
      const { action } = z.object({ action: z.enum(["resolved", "dismissed"]) }).parse(req.body);
      await db.query(
        "UPDATE reports SET status = $2, closed_at = now(), closed_by = $3, closed_gone = $2 = 'resolved' AND reported IS NULL WHERE id = $1 AND status = 'open'",
        [id, action, who],
      );
      return reply.redirect("/admin", 303);
    }),
  );

  // ---- Feedback -------------------------------------------------------------

  app.get(
    "/admin/feedback",
    guarded(async (req, reply, who) => {
      const done = (req.query as { status?: string }).status === "done";
      // As with reports: everyone's first, then everyone's second, so nobody can push the others off the page.
      const rows = await db.query<FeedbackRow>(
        `SELECT f.*, u.email AS account_email, p.display_name AS name
         FROM (SELECT *, row_number() OVER (PARTITION BY user_id ORDER BY created_at, id) AS turn FROM feedback WHERE done_at IS ${done ? "NOT NULL" : "NULL"}) f
         JOIN users u ON u.id = f.user_id LEFT JOIN profiles p ON p.user_id = f.user_id
         ORDER BY ${done ? "f.done_at DESC" : "f.turn, f.created_at"}, f.id LIMIT ${LISTED}`,
      );
      const [{ total }] = await db.query<{ total: number }>(`SELECT count(*)::int AS total FROM feedback WHERE done_at IS ${done ? "NOT NULL" : "NULL"}`);
      const card = (f: FeedbackRow) => `<article class="card">
<div class="row"><span class="tag">${f.platform === "ios" ? "iOS" : "Android"} ${esc(f.app_version)}</span><span class="muted small">${esc(f.device)}, ${esc(f.system)}</span><span class="muted small">${esc(when(f.created_at))}</span></div>
<p class="details">${esc(f.message)}</p>
<p style="margin:10px 0 0" class="small">From: ${person(f.user_id, f.name, f.account_email)}</p>
<p style="margin:2px 0 0" class="small">${f.email ? `Would like an answer at <a href="mailto:${encodeURIComponent(f.email).replaceAll("%40", "@")}">${esc(f.email)}</a>` : `<span class="muted">Didn't ask for an answer</span>`}</p>
${f.done_at ? `<p class="small muted">Done ${esc(when(f.done_at))} by ${esc(f.done_by ?? "")}</p>` : `<div class="actions"><form method="post" action="/admin/feedback/${esc(f.id)}/done"><button type="submit">Done</button></form></div>`}
</article>`;
      const title = done ? "Feedback that's done" : "Feedback";
      const other = done ? `<a href="/admin/feedback">New feedback</a>` : `<a href="/admin/feedback?status=done">Already done</a>`;
      return send(reply, 200, adminPage(title, `<h1>${title} <span class="muted">(${total > rows.length ? `${rows.length} of ${total}` : total})</span></h1><p class="small">${other}</p>${
        rows.length === 0 ? `<p class="card muted">${done ? "Nothing here yet." : "No new feedback."}</p>` : rows.map(card).join("\n")}`, who));
    }),
  );

  app.post(
    "/admin/feedback/:id/done",
    guarded(async (req, reply, who) => {
      const id = z.string().uuid().parse((req.params as { id: string }).id);
      await db.query("UPDATE feedback SET done_at = now(), done_by = $2 WHERE id = $1 AND done_at IS NULL", [id, who]);
      return reply.redirect("/admin/feedback", 303);
    }),
  );

  // ---- ID checks ------------------------------------------------------------

  async function idChecksPage(reply: FastifyReply, who: string, notice = "") {
    const title = "ID checks";
    if (!idChecks.offer) return send(reply, 200, adminPage(title, `<h1>${title}</h1><p class="card muted">They're off on this server.</p>`, who));
    const now = await idChecks.limits();
    // With the zone: the day starts at midnight where the database is, which may be another time here.
    const at = (d: Date) => new Date(d).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
    const card = (p: Period, name: string, until: string) => {
      const { used, max, usual, by, next } = now[p];
      return `<section class="card"><h2 style="margin-top:0">${name}</h2>
<p style="margin:0">${used} of ${max} used or still open${used >= max ? ` <span class="tag bad">none left</span>` : ""}</p>
<p class="small muted" style="margin:2px 0 0">${by === null ? `Starts again from 0: ${esc(at(next))}.` : `Set by ${esc(by)}. The usual limit of ${usual} is back: ${esc(at(next))}.`}</p>
<form method="post" action="/admin/id-checks" class="row" style="margin-top:12px"><input type="hidden" name="period" value="${p}"><input type="hidden" name="until" value="${esc(new Date(next).toISOString())}">
<label for="${p}">Limit for ${until}</label><input type="number" id="${p}" name="max" required min="0" max="${MOST_ID_CHECKS}" step="1" value="${max}">
<button type="submit">Save</button></form></section>`;
    };
    const left = (p: Period) => Math.max(0, now[p].max - now[p].used);
    // Raising the one doesn't help while the other is reached.
    const hint = left("month") === 0 && left("day") > 0 ? "This month's checks are used up, so nobody can start one today either. Raise the month's limit too."
      : left("day") === 0 && left("month") > 0 ? "Today's checks are used up. To allow more now, raise today's limit."
      : left("month") < left("day") ? `Only ${left("month")} left this month, so today can't go further than that. Raise the month's limit too if it should.` : "";
    return send(reply, 200, adminPage(title, `<h1>${title}</h1>${notice ? `<p class="notice">${esc(notice)}</p>` : ""}
${hint ? `<p class="notice">${hint}</p>` : ""}
${card("day", "Today", "today only")}${card("month", "This month", "this month only")}
<p class="small muted">Both limits count for everyone together. ${esc(idChecks.offer.by)} charges for checks, so make sure there's enough credit there before you raise them. An open check that nobody uses is free again after about two hours. 0 stops new checks.</p>`, who));
  }

  app.get("/admin/id-checks", guarded((_req, reply, who) => idChecksPage(reply, who)));

  app.post(
    "/admin/id-checks",
    guarded(async (req, reply, who) => {
      const { success, data } = z.object({
        period: z.enum(["day", "month"]), until: z.string(), max: z.string().trim().regex(/^\d{1,6}$/).transform(Number).pipe(z.number().max(MOST_ID_CHECKS)),
      }).safeParse(req.body);
      if (!success) return idChecksPage(reply, who, `Not saved: give a whole number from 0 to ${MOST_ID_CHECKS}.`);
      if (idChecks.offer) {
        // A page left open since yesterday: that number was meant for yesterday.
        if (new Date((await idChecks.limits())[data.period].next).toISOString() !== data.until) return idChecksPage(reply, who, `Not saved: a new ${data.period} has started since you opened this page.`);
        await idChecks.setLimit(data.period, data.max, who);
      }
      return reply.redirect("/admin/id-checks", 303);
    }),
  );

  // ---- People ---------------------------------------------------------------

  const search = (email = "") => `<form method="post" action="/admin/find" class="card row">
<input type="email" name="email" required autocomplete="off" maxlength="320" placeholder="Email address" aria-label="Email address" value="${esc(email)}">
<button type="submit">Find account</button></form>`;

  // Posted, so that the address never ends up in the log or the browser's history.
  app.post(
    "/admin/find",
    guarded(async (req, reply, who) => {
      const raw = z.object({ email: z.string().max(320) }).parse(req.body).email;
      const email = normalizeEmail(raw);
      const [u] = email ? await db.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]) : [];
      if (u) return reply.redirect(`/admin/users/${u.id}`, 303);
      const notice = email ? `No account with the address ${esc(email)}.` : "That doesn't look like an email address.";
      return send(reply, 200, adminPage("Find account", `<h1>Find account</h1><p class="notice">${notice}</p>${search(raw)}`, who));
    }),
  );

  // In turn with chat setup: one under way would otherwise make an unlocked chat account after this.
  const setBanned = (id: string, banned: boolean) =>
    inTurn(id, () => changeBan({ db, config, matrix, leftHash, told, log: (e) => app.log.warn({ err: e, id }, "matrix lock change failed") }, id, banned));
  const told = () => {
    const log = (e: unknown) => app.log.error({ err: e }, "report notice failed");
    void notifyModerators({ db, config, mailer, log }).catch(log);
  };

  app.post(
    "/admin/users/:id/ban",
    guarded(async (req, reply, who) => {
      const id = z.string().uuid().parse((req.params as { id: string }).id);
      const problem = await setBanned(id, true);
      // A ban settles every open report about this person, once the chat account is locked too:
      // until then they can still write to their matches, so the reports stay open.
      if (!problem) {
        await db.query(
          "UPDATE reports SET status = 'resolved', closed_at = now(), closed_by = $2 WHERE reported = $1 AND status = 'open'",
          [id, who],
        );
      }
      return problem ? userPage(reply, who, id, problem) : reply.redirect(`/admin/users/${id}`, 303);
    }),
  );

  app.post(
    "/admin/users/:id/unban",
    guarded(async (req, reply, who) => {
      const id = z.string().uuid().parse((req.params as { id: string }).id);
      const problem = await setBanned(id, false);
      return problem ? userPage(reply, who, id, problem) : reply.redirect(`/admin/users/${id}`, 303);
    }),
  );

  async function userPage(reply: FastifyReply, who: string, id: string, notice = "") {
    const [u] = await db.query<{
      email: string | null; created_at: string; banned: boolean; banned_at: string | null;
      display_name: string | null; gender: string | null; age: number | null; atoll: string | null; island: string | null;
      job: string | null; marital_status: string | null; looking_for: string | null; about: string | null; answers: { question: string; answer: string }[] | null; name_hidden: boolean | null;
      matches: number; reports_by: number;
    }>(
      `SELECT u.email, u.created_at, u.banned, u.banned_at, p.display_name, p.gender,
         date_part('year', age(p.birth_date))::int AS age, p.atoll, p.island, p.job, p.marital_status, p.looking_for, p.about, p.answers, p.name_hidden,
         (SELECT count(*) FROM matches m WHERE m.user_a = u.id OR m.user_b = u.id)::int AS matches,
         (SELECT count(*) FROM reports r WHERE r.reporter = u.id)::int AS reports_by
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [id],
    );
    if (!u) return send(reply, 404, adminPage("Not found", `<h1>Account not found</h1><p>It may have been deleted.</p>`, who));
    const against = await db.query<ReportRow>(`${REPORT_SELECT} WHERE r.reported = $1 ORDER BY r.created_at DESC LIMIT ${LISTED}`, [id]);
    const field = (k: string, v: unknown) => (v === null || v === undefined || v === "" ? "" : `<dt>${k}</dt><dd>${esc(String(v))}</dd>`);
    // Ban again: if locking the chat account failed, this tries it again (a ban is safe to repeat).
    const action = u.banned
      ? `<form method="post" action="/admin/users/${esc(id)}/unban"><button type="submit">Unban</button></form>
<form method="post" action="/admin/users/${esc(id)}/ban"><button type="submit">Lock chat account again</button></form>`
      : `<form method="post" action="/admin/users/${esc(id)}/ban"><button class="danger" type="submit">Ban</button></form>`;
    const body = `<h1>${esc(u.display_name ?? "(no profile)")} ${u.banned ? `<span class="tag bad">banned</span>` : ""}</h1>
${notice ? `<p class="notice">${esc(notice)}</p>` : ""}
<div class="card"><dl>
${field("Email", u.email)}${field("Joined", when(u.created_at))}${u.banned ? field("Banned", when(u.banned_at)) : ""}
${field("Gender", u.gender)}${field("Age", u.age)}${field("Atoll", u.atoll)}${field("Island", u.island)}${field("Job", u.job)}
${field("Status", u.marital_status)}${field("Looking for", u.looking_for)}${field("Name hidden", u.name_hidden ? "yes" : null)}
${field("About", u.about)}${(u.answers ?? []).map((a) => field(`Answer (${esc(a.question)})`, a.answer)).join("")}${field("Matches", u.matches)}${field("Reports sent", u.reports_by)}
</dl><div class="actions">${action}</div>
<p class="small muted" style="margin:10px 0 0">Banning hides them from Discover, signs them out of the app and locks their chat account. Unbanning undoes all of it.</p></div>
<h2>Reports about them (${against.length})</h2>
${against.map((r) => reportCard(r, true)).join("\n") || `<p class="muted">None.</p>`}`;
    return send(reply, 200, adminPage(u.display_name ?? "Account", body, who));
  }

  app.get(
    "/admin/users/:id",
    guarded(async (req, reply, who) => {
      const parsed = z.string().uuid().safeParse((req.params as { id: string }).id);
      if (!parsed.success) return send(reply, 404, adminPage("Not found", `<h1>Account not found</h1>`, who));
      return userPage(reply, who, parsed.data);
    }),
  );

  app.get(
    "/admin/banned",
    guarded(async (_req, reply, who) => {
      const rows = await db.query<{ id: string; email: string | null; display_name: string | null; banned_at: string | null }>(
        `SELECT u.id, u.email, p.display_name, u.banned_at FROM users u LEFT JOIN profiles p ON p.user_id = u.id
         WHERE u.banned ORDER BY u.banned_at DESC NULLS LAST LIMIT 500`,
      );
      const list = rows
        .map((r) => `<p class="card">${person(r.id, r.display_name, r.email)} <span class="muted small">banned ${esc(when(r.banned_at))}</span></p>`)
        .join("\n");
      return send(reply, 200, adminPage("Banned", `<h1>Banned <span class="muted">(${rows.length})</span></h1>${list || `<p class="muted">Nobody.</p>`}`, who));
    }),
  );
}

/**
 * Tells moderators a report came in (no details, just a link), at most once per
 * REPORT_NOTICE_MINUTES so a flood of reports can't flood them. It goes to Discord when a webhook
 * is set, and by email when there's none or Discord didn't take it.
 */
/** Bans or unbans someone. Call it in turn with their chat setup. Returns what went wrong, for a moderator to read. */
export async function changeBan(
  { db, config, matrix, log, leftHash, told }: {
    db: Db; config: Config; matrix: MatrixAdmin; log: (e: unknown) => void; leftHash?: (email: string) => string;
    /** Another account got a report because of this ban. */
    told?: () => void;
  },
  id: string,
  banned: boolean,
): Promise<string | null> {
  const rows = await db.query<{ email: string | null }>(
    `UPDATE users SET banned = $2, banned_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1 RETURNING email`,
    [id, banned],
  );
  if (rows.length === 0) return "That account no longer exists.";
  if (banned) {
    await db.query("DELETE FROM push_devices WHERE user_id = $1", [id]);
    const cards = `SELECT left_card FROM (
         SELECT left_card FROM reports WHERE reported = $1 OR left_hash = $2 UNION ALL SELECT left_card FROM left_blocks WHERE given_to = $1 OR left_hash = $2
         UNION ALL SELECT left_card FROM left_people WHERE back_as = $1 OR left_hash = $2
         UNION ALL SELECT card_hash FROM users WHERE id = $1
       ) c WHERE left_card IS NOT NULL`;
    const known = [id, rows[0].email && leftHash ? leftHash(rows[0].email) : null];
    // Back under their old address while another account had their ID card, and that one is gone now:
    // the card goes with the ban, or it could be checked again on a new account.
    const takeCard = () => db.query(
      `UPDATE users SET card_hash = known.left_card FROM (
         ${cards} AND NOT EXISTS (SELECT 1 FROM users h WHERE h.card_hash = c.left_card) LIMIT 1
       ) known WHERE id = $1 AND card_hash IS NULL`,
      known,
      // Taken by another account at this very moment: then that one has it. Not logged: the error has the hash.
    ).catch((e: { code?: string }) => { if (e.code !== "23505") throw e; });
    await takeCard();
    // Or that one is still there, or this is the one with the card and the other came back without it. It isn't
    // banned along, but a moderator hears of it. The report goes with the card
    // when that account is deleted and the card turns up on a new one. One that came back with nothing but a
    // report isn't found: a moderator has that report already.
    const theirs = (await db.query<{ left_card: string }>(`SELECT DISTINCT left_card FROM (${cards}) k`, known)).map((c) => c.left_card);
    const alike = await sameByAddress(db, theirs, leftHash).catch((e: unknown) => { log(e); return []; });
    const others = await db.query(
      `INSERT INTO reports (reported, reason, details, from_id_check)
       SELECT h.id, 'other', 'This account goes with the ID card of an account that was banned, so it''s most likely the same person: /admin/users/' || $1::uuid || '. This account is still open: ban it if that ban should count here too.', true
       FROM users h
       WHERE h.id = ANY(ARRAY(
           SELECT id FROM users WHERE card_hash = ANY($2::text[]) UNION SELECT reported FROM reports WHERE left_card = ANY($2)
           UNION SELECT given_to FROM left_blocks WHERE left_card = ANY($2) UNION SELECT back_as FROM left_people WHERE left_card = ANY($2)
           UNION SELECT unnest($3::uuid[])
         )) AND NOT h.banned AND h.id <> $1
         AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.reported = h.id AND r.from_id_check AND r.reason = 'other' AND r.status = 'open')
       RETURNING 1`,
      [id, theirs, alike],
      // The ban and the lock below matter more.
    ).catch((e: unknown) => { log(e); return []; });
    if (others.length > 0) told?.();
    // Deleted in between the two: then the card is free after all.
    else await takeCard();
  }
  try {
    // Locking stops a banned person chatting in rooms they're already in.
    await matrix.setLocked(matrixUserId(id, config.matrix.serverName), banned);
  } catch (e) {
    log(e);
    return `Saved, but the chat account couldn't be ${banned ? "locked" : "unlocked"}. Try again.`;
  }
  return null;
}

/** Open accounts under the address of a deleted one that had one of these cards. Only its hash was kept, so it takes a look at each. */
async function sameByAddress(db: Db, cards: string[], leftHash?: (email: string) => string): Promise<string[]> {
  if (cards.length === 0 || !leftHash) return [];
  const left = await db.query<{ left_hash: string }>(
    "SELECT left_hash FROM left_blocks WHERE left_card = ANY($1::text[]) UNION SELECT left_hash FROM left_people WHERE left_card = ANY($1)", [cards]);
  if (left.length === 0) return [];
  const gone = new Set(left.map((l) => l.left_hash));
  const users = await db.query<{ id: string; email: string }>("SELECT id, email FROM users WHERE email IS NOT NULL AND NOT banned");
  return users.filter((u) => gone.has(leftHash(u.email))).map((u) => u.id);
}

interface NoticeDeps { db: Db; config: Config; mailer: Mailer; log: (e: unknown) => void }

export function notifyModerators(deps: NoticeDeps) {
  const url = deps.config.adminUrl ?? `${deps.config.matrix.publicUrl.replace(/\/+$/, "")}/admin`;
  return notice(deps, "report", REPORT_NOTICE_MINUTES, "New report on Vindhu", `Review it in the moderation dashboard: ${url}`,
    `Someone sent a report. Review it in the moderation dashboard:\n\n${url}\n\n(More reports in the next ${REPORT_NOTICE_MINUTES} minutes won't send another email.)`);
}

const NONE_LEFT = "id-checks-used-up";

/** Today's or this month's ID checks are all used or in use. Once a day at most, unless a moderator changes a limit in between. */
export async function notifyNoChecksLeft(deps: NoticeDeps, period: Period, max: number) {
  const [these, next] = period === "day" ? ["today", "tomorrow"] : ["this month", "next month"];
  const name = `${NONE_LEFT}-${period}`;
  const url = `${deps.config.adminUrl ?? `${deps.config.matrix.publicUrl.replace(/\/+$/, "")}/admin`}/id-checks`;
  const text = `All ${max} ID checks for ${these} are used or still open, so nobody can start one now. An open one that nobody uses is free again when it runs out. The others only count anew ${next}. You can allow more for ${these} here: ${url}`;
  // Yesterday's doesn't hold back today's.
  await deps.db.query("DELETE FROM notices WHERE name = $1 AND sent_at < date_trunc('day', now())", [name]);
  await notice(deps, name, 24 * 60, `No ID checks left ${these} on Vindhu`, text, text);
}

/** A limit was changed: when the checks are used up after that, it's said again. */
export const noticeAgain = (db: Db) => db.query("DELETE FROM notices WHERE name = ANY($1)", [[`${NONE_LEFT}-day`, `${NONE_LEFT}-month`]]);

/** Someone sent feedback. Once an hour at most, and without what it says. */
export function notifyFeedback(deps: NoticeDeps) {
  const url = `${deps.config.adminUrl ?? `${deps.config.matrix.publicUrl.replace(/\/+$/, "")}/admin`}/feedback`;
  return notice(deps, "feedback", FEEDBACK_NOTICE_MINUTES, "New feedback on Vindhu", `Read it in the moderation dashboard: ${url}`,
    `Someone sent feedback. Read it in the moderation dashboard:\n\n${url}\n\n(More feedback in the next ${FEEDBACK_NOTICE_MINUTES} minutes won't send another email.)`);
}

/** To Discord if that's set up, or else by email. At most one of each `name` in so many minutes. */
async function notice({ db, config, mailer, log }: NoticeDeps, name: string, minutes: number, title: string, short: string, email: string) {
  if (config.adminEmails.length === 0 && !config.reportDiscordWebhook) return;
  // Claimed in one statement, so two at once can't both decide the other one sends it.
  const claimed = await db.query(
    `INSERT INTO notices (name, sent_at) VALUES ($1, now())
     ON CONFLICT (name) DO UPDATE SET sent_at = EXCLUDED.sent_at
       WHERE notices.sent_at <= now() - make_interval(mins => $2)
     RETURNING 1`,
    [name, minutes],
  );
  if (claimed.length === 0) return; // one already went out in this window
  let sent = false;
  if (config.reportDiscordWebhook) {
    try {
      await postToDiscord(config.reportDiscordWebhook, config.relay ?? null, `**${title}**\n${short}`);
      return;
    } catch (e) {
      log(e);
    }
  }
  for (const to of config.adminEmails) {
    try {
      await mailer.send(to, title, email);
      sent = true;
    } catch (e) {
      log(e);
    }
  }
  // Nobody was told, so the next one tries again.
  if (!sent) await db.query("DELETE FROM notices WHERE name = $1", [name]);
}

/**
 * Through the relay when there is one, and never past it. Errors never contain the webhook link,
 * since they end up in the log.
 */
async function postToDiscord(webhook: string, relay: Relay | "unusable" | null, content: string) {
  if (relay === "unusable") throw new Error("RELAY_URL and RELAY_SECRET can't be used, so report notices go by email");
  let status: number;
  try {
    const res = await fetch(relay ? `${relay.url}/discord${new URL(webhook).pathname}` : webhook, {
      method: "POST",
      headers: { "content-type": "application/json", ...relay?.headers },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      redirect: "error",
      // Longer than the relay waits for Discord, or a slow notice would come by email as well.
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    await res.body?.cancel();
    relay?.check("discord", res.headers.get(RELAY_MARK), status);
  } catch (e) {
    throw new Error(`Discord couldn't be reached (${e instanceof Error ? e.name : "unknown error"})`);
  }
  if (status < 200 || status > 299) throw new Error(`Discord answered ${status}`);
}
