import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, notifyFeedback, notifyModerators, notifyNoChecksLeft, readSession } from "../src/admin.js";
import { buildApp } from "../src/app.js";
import { parseDiscordWebhook, readDefaultGateway, type Config } from "../src/config.js";
import { Relay } from "../src/relay.js";
import { migrate, type Db } from "../src/db.js";
import { matrixUserId, type MatrixAdmin } from "../src/matrix.js";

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
  adminEmails: ["mod@example.com"],
};

const locks: [string, boolean][] = [];
let lockFails = false;
const matrix: MatrixAdmin = {
  async setPassword() { return "created"; },
  async deactivateUser() {},
  async setLocked(mxid, locked) {
    if (lockFails) throw new Error("synapse down");
    locks.push([mxid, locked]);
  },
  async roomState() { return null; },
  async deleteRoom() {},
  async joinedRooms() { return []; },
};

const sent: { to: string; subject: string; text: string }[] = [];
const mailer = { async send(to: string, subject: string, text: string) { sent.push({ to, subject, text }); } };
/** The code in the latest moderator sign-in email. */
const lastCode = () => sent.at(-1)!.text.match(/[0-9a-f]{32}/)![0];
/** A well-formed code that isn't this one. */
const otherCode = (code: string) => (code[0] === "0" ? "1" : "0") + code.slice(1);

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let ip = 0;

beforeAll(async () => {
  const pg = new PGlite();
  db = {
    async query(sql, params = []) { return (await pg.query(sql, params as unknown[])).rows as never; },
    async exec(sql) { await pg.exec(sql); },
    async close() { await pg.close(); },
  };
  await migrate(db);
  app = await buildApp({ db, config, matrix, mailer });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

beforeEach(async () => {
  sent.length = 0;
  locks.length = 0;
  lockFails = false;
  // Each test signs in afresh; a code issued by an earlier test would block a new one for a minute.
  await db.query("DELETE FROM email_codes WHERE email LIKE 'admin:%'");
  await db.query("DELETE FROM email_code_events WHERE email LIKE 'admin:%'");
});

const form = { "content-type": "application/x-www-form-urlencoded" };

function inject(method: "GET" | "POST", url: string, opts: { cookie?: string; payload?: string; headers?: Record<string, string> } = {}) {
  return app.inject({
    method,
    url,
    remoteAddress: `10.1.0.${++ip % 250}`,
    headers: { host: "api.vindhu.test", ...(opts.payload !== undefined ? form : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...opts.headers },
    ...(opts.payload !== undefined ? { payload: opts.payload } : {}),
  });
}

/** Matches two people through the real app API (both send an interest). */
async function match(a: { token: string; id: string }, b: { token: string; id: string }) {
  for (const [from, to] of [[a, b], [b, a]]) {
    const r = await app.inject({ method: "POST", url: `/v1/interests/${to.id}`, headers: { authorization: `Bearer ${from.token}` } });
    expect(r.statusCode).toBe(200);
  }
}

/** Signs a person up through the real app API and returns their token and id. */
async function person(name: string, gender: "male" | "female") {
  const email = `${name.toLowerCase()}@example.com`;
  const req = await app.inject({ method: "POST", url: "/v1/auth/email/request", remoteAddress: `10.2.0.${++ip % 250}`, payload: { email } });
  const ver = await app.inject({ method: "POST", url: "/v1/auth/email/verify", remoteAddress: `10.2.0.${++ip % 250}`, payload: { email, code: req.json().devCode } });
  const { token, userId } = ver.json();
  const put = await app.inject({
    method: "PUT", url: "/v1/me/profile", headers: { authorization: `Bearer ${token}` },
    payload: { displayName: name, gender, birthDate: "1995-01-01", maritalStatus: "never_married" },
  });
  expect(put.statusCode).toBe(200);
  return { token: token as string, id: userId as string };
}

async function signIn(): Promise<string> {
  const login = await inject("POST", "/admin/login", { payload: "email=Mod%40Example.com" });
  expect(login.statusCode).toBe(200);
  const code = lastCode();
  const verify = await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=${code}` });
  expect(verify.statusCode).toBe(303);
  return String(verify.headers["set-cookie"]).split(";")[0];
}

describe("moderation sign-in", () => {
  it("can't be reached from the internet by spelling the path differently", async () => {
    const outside = { "cf-connecting-ip": "203.0.113.7" };
    for (const url of ["/admin", "/%61dmin", "/%61dmin/banned", "/admin%2F", "/ADMIN"]) {
      expect((await inject("GET", url, { headers: outside })).statusCode, url).toBe(404);
    }
    const login = await inject("POST", "/%61dmin/login", { payload: "email=mod%40example.com", headers: outside });
    expect(login.statusCode).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it("shows the sign-in page, and emails a code only to moderators", async () => {
    const page = await inject("GET", "/admin");
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Send code");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.body).toContain('<meta name="referrer" content="same-origin">'); // so forms send their origin on the HTTP LAN

    const stranger = await inject("POST", "/admin/login", { payload: "email=someone%40example.com" });
    expect(stranger.body).toContain("Enter your code"); // same page, so moderators can't be guessed
    expect(sent).toHaveLength(0);

    await inject("POST", "/admin/login", { payload: "email=mod%40example.com" });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mod@example.com");
    // A 128-bit code (32 hex characters) in the body, never in the subject.
    expect(sent[0].subject).toBe("Vindhu moderation: your sign-in code");
    expect(sent[0].text).toMatch(/^Your Vindhu moderation sign-in code is:\n\n[0-9a-f]{32}\n/);
  });

  it("emails a moderator at most 5 codes an hour", async () => {
    for (let i = 0; i < 7; i++) {
      await inject("POST", "/admin/login", { payload: "email=mod%40example.com" });
      // Past the one-a-minute wait, as if the earlier code had nearly run out.
      await db.query("UPDATE email_codes SET expires_at = now() WHERE email LIKE 'admin:%'");
    }
    expect(sent).toHaveLength(5);
  });

  it("signs in with the code once, with a locked-down cookie", async () => {
    await inject("POST", "/admin/login", { payload: "email=mod%40example.com" });
    const code = lastCode();
    const wrong = await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=${otherCode(code)}` });
    expect(wrong.body).toContain("That code didn&#39;t work");
    // Six-digit codes like the apps' are never accepted here.
    const short = await inject("POST", "/admin/verify", { payload: "email=mod%40example.com&code=123456" });
    expect(short.body).toContain("That code didn&#39;t work");
    // Pasted with stray spaces or in capitals still works.
    const ok = await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=%20${code.toUpperCase()}%20` });
    expect(ok.statusCode).toBe(303);
    const cookie = String(ok.headers["set-cookie"]);
    // Plain HTTP on the LAN, so no Secure flag (browsers would drop the cookie); see the HTTPS case below.
    expect(cookie).toMatch(/^vindhu_admin=[\w-]+\.[\w-]+; Path=\/admin; Max-Age=43200; HttpOnly; SameSite=Strict$/);
    const again = await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=${code}` });
    expect(again.statusCode).toBe(200);
    expect(again.body).toContain("That code didn&#39;t work");
  });

  it("locks a code after 5 wrong tries", async () => {
    await inject("POST", "/admin/login", { payload: "email=mod%40example.com" });
    const code = lastCode();
    const bad = otherCode(code);
    for (let i = 0; i < 5; i++) await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=${bad}` });
    const right = await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=${code}` });
    expect(right.statusCode).toBe(200);
    expect(right.body).toContain("That code didn&#39;t work");
  });

  it("rejects forged, tampered, expired and delisted sessions", () => {
    const s = makeSession("secret", "mod@example.com");
    expect(readSession("secret", ["mod@example.com"], s)).toBe("mod@example.com");
    expect(readSession("other", ["mod@example.com"], s)).toBeNull();
    expect(readSession("secret", ["new@example.com"], s)).toBeNull();
    expect(readSession("secret", ["mod@example.com"], s, Date.now() + 13 * 3600_000)).toBeNull();
    const [payload, sig] = s.split(".");
    const evil = Buffer.from(JSON.stringify({ e: "mod@example.com", x: Date.now() + 1e12 })).toString("base64url");
    expect(readSession("secret", ["mod@example.com"], `${evil}.${sig}`)).toBeNull();
    expect(readSession("secret", ["mod@example.com"], payload)).toBeNull();
    expect(readSession("secret", ["mod@example.com"], "garbage")).toBeNull();
  });

  it("marks the cookie Secure over HTTPS", async () => {
    await inject("POST", "/admin/login", { payload: "email=mod%40example.com" });
    const code = lastCode();
    const ok = await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=${code}`, headers: { "x-forwarded-proto": "https" } });
    expect(String(ok.headers["set-cookie"])).toContain("; HttpOnly; Secure; SameSite=Strict");
  });

  it("only answers on the server's own network by default", async () => {
    expect((await inject("GET", "/admin")).statusCode).toBe(200);
    const viaTunnel = await inject("GET", "/admin", { headers: { "cf-connecting-ip": "10.0.0.1" } });
    expect(viaTunnel.statusCode).toBe(404);
    const outside = await app.inject({ method: "GET", url: "/admin", remoteAddress: "203.0.113.9", headers: { host: "api.vindhu.test" } });
    expect(outside.statusCode).toBe(404);
    const login = await app.inject({ method: "POST", url: "/admin/login", remoteAddress: "203.0.113.9", headers: { host: "api.vindhu.test", ...form }, payload: "email=mod%40example.com" });
    expect(login.statusCode).toBe(404);
    expect(sent).toHaveLength(0);
    // The rest of the site is unaffected.
    expect((await app.inject({ method: "GET", url: "/privacy", remoteAddress: "203.0.113.9" })).statusCode).toBe(200);
  });

  it("doesn't let one outside address keep a moderator out (ADMIN_PUBLIC)", async () => {
    const pub = await buildApp({ db, config: { ...config, adminPublic: true }, matrix, mailer });
    const ask = async (remoteAddress: string) => {
      await pub.inject({ method: "POST", url: "/admin/login", remoteAddress, headers: { host: "api.vindhu.test", ...form }, payload: "email=mod%40example.com" });
      await db.query("UPDATE email_codes SET expires_at = now() WHERE email LIKE 'admin:%'");
    };
    try {
      for (let i = 0; i < 5; i++) await ask("198.51.100.20");
      expect(sent).toHaveLength(2);
      await ask("198.51.100.21"); // the moderator, from elsewhere
      expect(sent).toHaveLength(3);
      // Even when several addresses use up the hour, the server's own network still can.
      for (const last of [22, 23, 24, 25]) await ask(`198.51.100.${last}`);
      expect(sent).toHaveLength(5);
      await ask("10.9.9.8");
      expect(sent).toHaveLength(6);
    } finally {
      await pub.close();
    }
  });

  it("bans an address after 5 wrong codes, like fail2ban (ADMIN_PUBLIC)", async () => {
    const pub = await buildApp({ db, config: { ...config, adminPublic: true }, matrix, mailer });
    const from = (remoteAddress: string, method: "GET" | "POST", url: string, payload?: string) =>
      pub.inject({ method, url, remoteAddress, headers: { host: "api.vindhu.test", ...(payload ? form : {}) }, ...(payload ? { payload } : {}) });

    // Asking for codes never strikes, for moderator and other addresses alike: otherwise the ban
    // would show which addresses are moderators.
    for (let i = 0; i < 5; i++) expect((await from("198.51.100.1", "POST", "/admin/login", `email=guess${i}%40example.com`)).body).toContain("Enter your code");
    expect((await from("198.51.100.1", "GET", "/admin")).statusCode).toBe(200);
    expect(sent).toHaveLength(0);

    // Wrong codes for the real moderator address (asking for a code isn't a strike).
    await from("198.51.100.3", "POST", "/admin/login", "email=mod%40example.com");
    const bad = otherCode(lastCode());
    for (let i = 0; i < 4; i++) expect((await from("198.51.100.3", "POST", "/admin/verify", `email=mod%40example.com&code=${bad}`)).statusCode).toBe(200);
    const blocked = await from("198.51.100.3", "POST", "/admin/verify", `email=mod%40example.com&code=${bad}`);
    expect(blocked.statusCode).toBe(403);
    expect((await from("198.51.100.3", "GET", "/admin")).body).toContain("Too many failed sign-ins");
    expect((await from("198.51.100.2", "GET", "/admin")).statusCode).toBe(200); // other addresses are fine

    // A right code clears earlier strikes, and the server's own network is never banned.
    for (let i = 0; i < 5; i++) await from("10.9.9.9", "POST", "/admin/verify", `email=typo${i}%40example.com&code=123456`);
    expect((await from("10.9.9.9", "GET", "/admin")).statusCode).toBe(200);
    await pub.close();
  });

  it("is off entirely without ADMIN_EMAILS", async () => {
    const off = await buildApp({ db, config: { ...config, adminEmails: [] }, matrix, mailer });
    expect((await off.inject({ method: "GET", url: "/admin" })).statusCode).toBe(404);
    expect((await off.inject({ method: "POST", url: "/admin/login", headers: form, payload: "email=mod%40example.com" })).statusCode).toBe(404);
    await off.close();
  });
});

describe("moderating reports", () => {
  it("locks the chat account even when it is being made during the ban", async () => {
    const cookie = await signIn();
    const p = await person("Racer", "male");
    const real = { set: matrix.setPassword, lock: matrix.setLocked };
    const locked = new Map<string, boolean>();
    let started = () => {};
    let letGo = () => {};
    const setupStarted = new Promise<void>((r) => (started = r));
    const hold = new Promise<void>((r) => (letGo = r));
    matrix.setPassword = async (localpart: string) => {
      started();
      await hold;
      locked.set(`@${localpart}:${config.matrix.serverName}`, false);
      return "created" as const;
    };
    // Like the homeserver: locking an account that doesn't exist yet does nothing.
    matrix.setLocked = async (mxid, on) => void (locked.has(mxid) && locked.set(mxid, on));
    try {
      const setup = app.inject({ method: "POST", url: "/v1/me/matrix-credentials", headers: { authorization: `Bearer ${p.token}` } });
      const done = setup.then((r) => r.statusCode);
      await setupStarted;
      const ban = inject("POST", `/admin/users/${p.id}/ban`, { cookie, payload: "" }).then((r) => r.statusCode);
      await new Promise((r) => setTimeout(r, 100));
      letGo();
      expect(await done).toBe(200);
      expect(await ban).toBe(303);
      expect([...locked.values()]).toEqual([true]);
    } finally {
      matrix.setPassword = real.set;
      matrix.setLocked = real.lock;
    }
  });

  it("lists reports with evidence safely, resolves them, and bans and unbans", async () => {
    const aisha = await person("Aisha", "female");
    const mal = await person("Mal", "male");
    await match(aisha, mal); // evidence is only kept from a match
    sent.length = 0;

    // A report with hostile content in every free-text field.
    const report = await app.inject({
      method: "POST", url: "/v1/reports", headers: { authorization: `Bearer ${aisha.token}` },
      payload: {
        userId: mal.id, reason: "harassment", details: `<script>alert(1)</script> he kept messaging`,
        evidence: [
          { sender: matrixUserId(mal.id, "vindhu.test"), body: `<img src=x onerror=alert(2)>`, timestamp: 1_764_230_700_000 },
          { sender: matrixUserId(aisha.id, "vindhu.test"), body: "please stop", timestamp: 1_764_230_600_000 },
        ],
      },
    });
    expect(report.statusCode).toBe(200);
    // Moderators get one short notice with a link and no details (sent after the reply).
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ to: "mod@example.com", subject: "New report on Vindhu" });
    expect(sent[0].text).toContain("https://api.vindhu.test/admin");
    expect(sent[0].text).not.toContain("script");

    const cookie = await signIn();
    const list = await inject("GET", "/admin", { cookie });
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain("Open reports <span class=\"muted\">(1)</span>");
    expect(list.body).not.toContain("<script>alert(1)");
    expect(list.body).not.toContain("<img src=x");
    expect(list.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    // Evidence is in time order and labelled by who sent it.
    const reporterAt = list.body.indexOf("<b>Reporter</b>");
    const reportedAt = list.body.indexOf("<b>Reported</b>");
    expect(reporterAt).toBeGreaterThan(0);
    expect(reportedAt).toBeGreaterThan(reporterAt);
    expect(list.body).toContain("Harassment");

    // Ban from the report: the person is banned, their chat account locked, the report resolved.
    const ban = await inject("POST", `/admin/users/${mal.id}/ban`, { cookie, payload: "" });
    expect(ban.statusCode).toBe(303);
    expect(locks).toEqual([[matrixUserId(mal.id, "vindhu.test"), true]]);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${mal.token}` } })).statusCode).toBe(401);
    expect((await inject("GET", "/admin", { cookie })).body).toContain("No open reports");
    const closed = await inject("GET", "/admin?status=closed", { cookie });
    expect(closed.body).toContain("Resolved");
    expect(closed.body).toContain("mod@example.com");
    const banned = await inject("GET", "/admin/banned", { cookie });
    expect(banned.body).toContain("Mal");
    const userPage = await inject("GET", `/admin/users/${mal.id}`, { cookie });
    expect(userPage.body).toContain("Unban");
    expect(userPage.body).toContain("mal@example.com");

    const unban = await inject("POST", `/admin/users/${mal.id}/unban`, { cookie, payload: "" });
    expect(unban.statusCode).toBe(303);
    expect(locks.at(-1)).toEqual([matrixUserId(mal.id, "vindhu.test"), false]);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${mal.token}` } })).statusCode).toBe(200);
  });

  it("finds an account by its email address, for moderators only", async () => {
    const f = await person("Findme", "female");
    const cookie = await signIn();
    const find = (email: string, headers: Record<string, string> = { cookie }) =>
      inject("POST", "/admin/find", { ...headers, payload: `email=${encodeURIComponent(email)}` });

    expect((await inject("GET", "/admin", { cookie })).body).toContain('action="/admin/find"');
    const found = await find("  FindMe@Example.com ");
    expect([found.statusCode, found.headers.location]).toEqual([303, `/admin/users/${f.id}`]);
    const none = await find("nobody+x@example.com");
    expect(none.statusCode).toBe(200);
    expect(none.body).toContain("No account with the address nobody+x@example.com.");
    const odd = await find('"><script>x</script>');
    expect(odd.body).toContain("doesn't look like an email address");
    expect(odd.body).not.toContain("<script>");
    expect((await find("findme@example.com", {})).statusCode).toBe(401);
  });

  it("lists only the start of a report's messages, and shows all of them on its own page", async () => {
    const [a, b] = [await person("Lista", "female"), await person("Listb", "male")];
    await match(a, b);
    const evidence = Array.from({ length: 50 }, (_, i) => ({ sender: "them", body: `no${i}.${'"'.repeat(3900)}end${i}.`, timestamp: i }));
    for (let i = 0; i < 10; i++) {
      expect((await app.inject({ method: "POST", url: "/v1/reports", headers: { authorization: `Bearer ${a.token}` }, payload: { userId: b.id, reason: "scam", evidence } })).statusCode).toBe(200);
    }
    const cookie = await signIn();
    for (const url of ["/admin", `/admin/users/${b.id}`]) {
      const { body } = await inject("GET", url, { cookie });
      expect(body).toContain("no4.");
      expect(body).not.toContain("no5.");
      expect(body).not.toContain("end0.");
      expect(body.length).toBeLessThan(400_000);
    }
    const [{ id }] = await db.query<{ id: string }>("SELECT id FROM reports WHERE reported = $1 LIMIT 1", [b.id]);
    expect((await inject("GET", "/admin", { cookie })).body).toContain(`/admin/reports/${id}">Show everything (50 messages)`);
    const whole = await inject("GET", `/admin/reports/${id}`, { cookie });
    expect(whole.body).toContain("end0.");
    expect(whole.body).toContain("end49.");
    expect((await inject("GET", `/admin/reports/${b.id}`, { cookie })).statusCode).toBe(404);
    expect((await inject("GET", "/admin/reports/x", { cookie })).statusCode).toBe(404);
    expect((await inject("GET", `/admin/reports/${id}`, {})).body).not.toContain("end0.");
    await db.query("DELETE FROM reports WHERE reported = $1", [b.id]);
  });

  it("shows the messages of a report sent just after the other person ended the match", async () => {
    const a = await person("Endeda", "female");
    const b = await person("Endedb", "male");
    const report = (body: string) => app.inject({
      method: "POST", url: "/v1/reports", headers: { authorization: `Bearer ${a.token}` },
      payload: { userId: b.id, reason: "scam", evidence: [{ sender: "them", body, timestamp: 1, edited: true }] },
    });
    const page = async () => (await inject("GET", `/admin/users/${b.id}`, { cookie: await signIn() })).body;
    await report("made up before any match");
    expect(await page()).toContain("they weren't matched when this was sent");
    expect(await page()).not.toContain("made up before any match");
    await db.query("DELETE FROM reports WHERE reported = $1", [b.id]);

    await match(a, b);
    const [m] = (await app.inject({ method: "GET", url: "/v1/matches", headers: { authorization: `Bearer ${b.token}` } })).json().matches;
    await app.inject({ method: "DELETE", url: `/v1/matches/${m.id}`, headers: { authorization: `Bearer ${b.token}` } });
    await report("send me money");
    expect(await page()).toContain("send me money");
    expect(await page()).toContain("changed after it was sent");
    expect(await page()).not.toContain("they weren't matched when this was sent");
    await db.query("DELETE FROM reports WHERE reported = $1", [b.id]);
  });

  it("dismisses a report, and sends at most one notice per 15 minutes", async () => {
    const a = await person("Hawwa", "female");
    const b = await person("Ziyad", "male");
    sent.length = 0;
    for (let i = 0; i < 3; i++) {
      await app.inject({ method: "POST", url: "/v1/reports", headers: { authorization: `Bearer ${a.token}` }, payload: { userId: b.id, reason: "other" } });
    }
    expect(sent.filter((s) => s.subject === "New report on Vindhu")).toHaveLength(0); // the earlier test's notice is < 15 min old
    await db.query("UPDATE notices SET sent_at = now() - interval '1 hour'");
    await app.inject({ method: "POST", url: "/v1/reports", headers: { authorization: `Bearer ${a.token}` }, payload: { userId: b.id, reason: "scam" } });
    await vi.waitFor(() => expect(sent.filter((s) => s.subject === "New report on Vindhu")).toHaveLength(1));

    const cookie = await signIn();
    const [r] = await db.query<{ id: string }>("SELECT id FROM reports WHERE reason = 'scam'");
    const res = await inject("POST", `/admin/reports/${r.id}/close`, { cookie, payload: "action=dismissed" });
    expect(res.statusCode).toBe(303);
    const [after] = await db.query<{ status: string; closed_by: string }>("SELECT status, closed_by FROM reports WHERE id = $1", [r.id]);
    expect(after).toEqual({ status: "dismissed", closed_by: "mod@example.com" });
    expect(locks).toHaveLength(0);
  });

  it("still shows everyone's report when one person sends hundreds", async () => {
    const flood = await person("Flooder", "female");
    const quiet = await person("Quiet", "female");
    const b = await person("Target", "male");
    await db.query(
      `INSERT INTO reports (reporter, reported, reason, created_at)
       SELECT $1, $2, 'other', now() - interval '2 days' + make_interval(secs => i) FROM generate_series(1, 250) i`,
      [flood.id, b.id],
    );
    await db.query("INSERT INTO reports (reporter, reported, reason, details) VALUES ($1, $2, 'underage', 'please look at this')", [quiet.id, b.id]);
    const list = await inject("GET", "/admin", { cookie: await signIn() });
    expect(list.body).toContain("please look at this");
    expect(list.body).toMatch(/Open reports <span class="muted">\(50 of \d+\)/);
    // Nor when that account is deleted afterwards.
    await db.query("DELETE FROM users WHERE id = $1", [flood.id]);
    expect((await inject("GET", "/admin", { cookie: await signIn() })).body).toContain("please look at this");
    // The ID check's own reports have no reporter either, and come before everything else.
    await db.query("INSERT INTO reports (reported, reason, details, from_id_check) VALUES ($1, 'underage', 'from the card', true)", [b.id]);
    const { body } = await inject("GET", "/admin", { cookie: await signIn() });
    expect(body.indexOf("from the card")).toBeGreaterThan(0);
    expect(body.indexOf("from the card")).toBeLessThan(body.indexOf("please look at this"));
    await db.query("DELETE FROM reports WHERE reported = $1", [b.id]);
  });

  it("keeps the reports open when the chat account couldn't be locked, and can lock it again", async () => {
    const a = await person("Raufa", "female");
    const b = await person("Nasih", "male");
    await app.inject({ method: "POST", url: "/v1/reports", headers: { authorization: `Bearer ${a.token}` }, payload: { userId: b.id, reason: "scam" } });
    const cookie = await signIn();
    lockFails = true;
    const ban = await inject("POST", `/admin/users/${b.id}/ban`, { cookie, payload: "" });
    expect(ban.body).toContain("couldn&#39;t be locked");
    expect(ban.body).toContain("Lock chat account again");
    const open = await db.query("SELECT 1 FROM reports WHERE reported = $1 AND status = 'open'", [b.id]);
    expect(open).toHaveLength(1);
    lockFails = false;
    const again = await inject("POST", `/admin/users/${b.id}/ban`, { cookie, payload: "" });
    expect(again.statusCode).toBe(303);
    expect(locks).toEqual([[matrixUserId(b.id, "vindhu.test"), true]]);
    expect(await db.query("SELECT 1 FROM reports WHERE reported = $1 AND status = 'open'", [b.id])).toHaveLength(0);
  });

  it("links a report to the new account of someone who deleted theirs and came back", async () => {
    const a = await person("Mariyam", "female");
    const b = await person("Returner", "male");
    const report = await app.inject({ method: "POST", url: "/v1/reports", headers: { authorization: `Bearer ${a.token}` }, payload: { userId: b.id, reason: "scam", details: "asked for money twice" } });
    expect(report.statusCode).toBe(200);
    const cookie = await signIn();
    const card = async () => (await inject("GET", "/admin", { cookie })).body.split("<article").find((c: string) => c.includes("asked for money twice"))!;
    await app.inject({ method: "DELETE", url: "/v1/me", headers: { authorization: `Bearer ${b.token}` } });
    expect(await card()).toContain("deleted account");
    expect(await card()).toContain("this report is linked to the new account");
    expect(await card()).not.toContain("Ban reported person");
    const again = await person("Returner", "male");
    expect(again.id).not.toBe(b.id);
    expect(await card()).toContain(`/admin/users/${again.id}/ban`);
    expect(await card()).toContain("came back with a new one");
    expect(await db.query("SELECT 1 FROM reports WHERE left_hash IS NOT NULL")).toHaveLength(0);
    expect((await inject("POST", `/admin/users/${again.id}/ban`, { cookie, payload: "" })).statusCode).toBe(303);
  });

  it("sends one notice when two reports arrive at once", async () => {
    await db.query("DELETE FROM notices");
    sent.length = 0;
    const deps = { db, config, mailer, log: () => {} };
    await Promise.all([notifyModerators(deps), notifyModerators(deps), notifyModerators(deps)]);
    expect(sent.filter((m) => m.subject === "New report on Vindhu")).toHaveLength(1);
  });

  it("tries again with the next one when a notice reached nobody", async () => {
    await db.query("DELETE FROM notices");
    sent.length = 0;
    const deps = { db, config, log: () => {} };
    await notifyNoChecksLeft({ ...deps, mailer: { send: async () => { throw new Error("down"); } } as never }, "month", 30);
    expect(await db.query("SELECT 1 FROM notices")).toEqual([]);
    const left = () => sent.filter((m) => m.subject === "No ID checks left this month on Vindhu").length;
    await notifyNoChecksLeft({ ...deps, mailer }, "month", 30);
    await notifyNoChecksLeft({ ...deps, mailer }, "month", 30);
    expect(left()).toBe(config.adminEmails.length);
    await db.query("UPDATE notices SET sent_at = date_trunc('day', now())");
    await notifyNoChecksLeft({ ...deps, mailer }, "month", 30);
    expect(left()).toBe(config.adminEmails.length);
    await db.query("UPDATE notices SET sent_at = date_trunc('day', now()) - interval '1 second'");
    await notifyNoChecksLeft({ ...deps, mailer }, "month", 30);
    expect(left()).toBe(2 * config.adminEmails.length);
    expect(sent.at(-1)!.text).toMatch(/All 30 ID checks for this month are used.*allow more for this month here: https?:\/\/\S+\/admin\/id-checks$/);
  });

  describe("report notices on Discord", () => {
    const hook = "https://discord.com/api/webhooks/123456789/abc-DEF_secret";
    const run = async (answer: () => Promise<Response>, extra: Partial<Config> = {}) => {
      await db.query("DELETE FROM notices");
      sent.length = 0;
      const errors: unknown[] = [];
      const fetchMock = vi.fn((_url: string, _init: RequestInit) => answer());
      vi.stubGlobal("fetch", fetchMock);
      try {
        await notifyModerators({ db, config: { ...config, reportDiscordWebhook: hook, ...extra }, mailer, log: (e) => errors.push(e) });
      } finally {
        vi.unstubAllGlobals();
      }
      return { fetchMock, errors, emails: sent.filter((m) => m.subject === "New report on Vindhu").length };
    };

    it("posts there instead of sending an email", async () => {
      const { fetchMock, errors, emails } = await run(async () => new Response(null, { status: 204 }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]![0]).toBe(hook);
      const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
      expect(body.content).toContain("New report on Vindhu");
      expect(body.content).toContain("/admin");
      expect(body.allowed_mentions).toEqual({ parse: [] });
      expect(errors).toHaveLength(0);
      expect(emails).toBe(0);
    });

    it("works without any moderator email", async () => {
      const { fetchMock } = await run(async () => new Response(null, { status: 204 }), { adminEmails: [] });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("falls back to email when Discord refuses or can't be reached, without logging the link", async () => {
      for (const answer of [async () => new Response("no", { status: 404 }), async () => Promise.reject(new TypeError(`bad ${hook}`))]) {
        const { errors, emails } = await run(answer);
        expect(emails).toBe(1);
        expect(errors).toHaveLength(1);
        expect(String((errors[0] as Error).stack)).not.toContain("secret");
      }
    });

    it("goes through the relay when there is one, and by email rather than past it", async () => {
      const relay = new Relay("https://relay.vindhu.test", "a-secret-of-the-right-length-0123456789", () => {});
      const passed = await run(async () => new Response(null, { status: 204, headers: { "x-relay-answer": "discord" } }), { relay });
      expect(passed.fetchMock.mock.calls.map((c) => c[0])).toEqual(["https://relay.vindhu.test/discord/api/webhooks/123456789/abc-DEF_secret"]);
      expect(passed.fetchMock.mock.calls[0]![1].headers).toMatchObject({ "x-relay-secret": "a-secret-of-the-right-length-0123456789" });
      expect(passed.emails).toBe(0);
      const lost = await run(async () => new Response(null, { status: 200 }), { relay });
      expect([lost.fetchMock.mock.calls.length, lost.emails, lost.errors.length]).toEqual([1, 1, 1]);
      const unusable = await run(async () => new Response(null, { status: 204 }), { relay: "unusable" });
      expect([unusable.fetchMock.mock.calls.length, unusable.emails]).toEqual([0, 1]);
    });

    it("only accepts real webhook links", () => {
      expect(parseDiscordWebhook(` ${hook} `)).toBe(hook);
      for (const bad of [undefined, "", "http://discord.com/api/webhooks/1/a", "https://evil.example/api/webhooks/1/a", "https://discord.com.evil.example/api/webhooks/1/a", "https://discord.com/channels/1/2", `${hook}/../x`])
        expect(parseDiscordWebhook(bad)).toBeNull();
    });
  });

  it("refuses changes without a session or from another site", async () => {
    const x = await person("Nadha", "female");
    expect((await inject("POST", `/admin/users/${x.id}/ban`, { payload: "" })).statusCode).toBe(401);
    expect((await inject("POST", `/admin/users/${x.id}/ban`, { cookie: "vindhu_admin=forged.value", payload: "" })).statusCode).toBe(401);
    const cookie = await signIn();
    const foreign = await inject("POST", `/admin/users/${x.id}/ban`, { cookie, payload: "", headers: { origin: "https://evil.example" } });
    expect(foreign.statusCode).toBe(403);
    const same = await inject("POST", `/admin/users/${x.id}/ban`, { cookie, payload: "", headers: { origin: "https://api.vindhu.test" } });
    expect(same.statusCode).toBe(303);
    const [u] = await db.query<{ banned: boolean }>("SELECT banned FROM users WHERE id = $1", [x.id]);
    expect(u.banned).toBe(true);
    expect((await inject("GET", "/admin/users/not-a-uuid", { cookie })).statusCode).toBe(404);
  });

  it("accepts the admin page's own forms under no-referrer (Origin: null), and refuses other sites", async () => {
    // What a browser sends behind "Referrer-Policy: no-referrer": a null Origin, but an honest Sec-Fetch-Site.
    const own = { origin: "null", "sec-fetch-site": "same-origin" };
    const login = await inject("POST", "/admin/login", { payload: "email=mod%40example.com", headers: own });
    expect(login.statusCode).toBe(200);
    const code = lastCode();
    const verify = await inject("POST", "/admin/verify", { payload: `email=mod%40example.com&code=${code}`, headers: own });
    expect(verify.statusCode).toBe(303);
    const cross = { origin: "null", "sec-fetch-site": "cross-site" };
    expect((await inject("POST", "/admin/login", { payload: "email=mod%40example.com", headers: cross })).statusCode).toBe(403);
    const cookie = String(verify.headers["set-cookie"]).split(";")[0];
    const x = await person("Riya", "female");
    expect((await inject("POST", `/admin/users/${x.id}/ban`, { cookie, payload: "", headers: cross })).statusCode).toBe(403);
    // No Sec-Fetch-Site (older clients): a null Origin is still refused.
    expect((await inject("POST", "/admin/login", { payload: "email=mod%40example.com", headers: { origin: "null" } })).statusCode).toBe(403);
  });

  it("signs out, but not for another site", async () => {
    const cookie = await signIn();
    const other = await inject("POST", "/admin/logout", { cookie, payload: "", headers: { "sec-fetch-site": "cross-site" } });
    expect(other.statusCode).toBe(403);
    expect(other.headers["set-cookie"]).toBeUndefined();
    const out = await inject("POST", "/admin/logout", { cookie, payload: "" });
    expect(String(out.headers["set-cookie"])).toContain("Max-Age=0");
  });

  it("doesn't count Docker's gateway as the server's own network", async () => {
    const gw = await buildApp({ db, config: { ...config, dockerGateway: "172.18.0.1" }, matrix, mailer });
    const from = (remoteAddress: string) => gw.inject({ method: "GET", url: "/admin", remoteAddress, headers: { host: "api.vindhu.test" } });
    // Docker hands IPv6 visitors' connections to Caddy from its gateway, and Caddy passes that on.
    expect((await from("172.18.0.1")).statusCode).toBe(404);
    expect((await from("::ffff:172.18.0.1")).statusCode).toBe(404);
    // Other addresses on the server's own network still are.
    expect((await from("172.18.0.5")).statusCode).toBe(200);
    expect((await from("192.168.1.20")).statusCode).toBe(200);
    // What such a visitor writes in X-Forwarded-For isn't believed either; what Caddy writes is.
    const claiming = (remoteAddress: string, ip: string) =>
      gw.inject({ method: "GET", url: "/admin", remoteAddress, headers: { host: "api.vindhu.test", "x-forwarded-for": ip } });
    expect((await claiming("172.18.0.1", "10.0.0.1")).statusCode).toBe(404);
    expect((await claiming("::ffff:172.18.0.1", "10.0.0.1")).statusCode).toBe(404);
    expect((await claiming("172.18.0.5", "198.51.100.9")).statusCode).toBe(404);
    expect((await claiming("172.18.0.5", "192.168.1.20")).statusCode).toBe(200);
    await gw.close();
  });

  it("reads the default gateway from /proc/net/route", () => {
    const routes = [
      "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT",
      "eth0\t00000000\t010012AC\t0003\t0\t0\t0\t00000000\t0\t0\t0",
      "eth0\t000012AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0",
    ].join("\n");
    expect(readDefaultGateway(routes)).toBe("172.18.0.1");
    expect(readDefaultGateway(routes.split("\n").filter((l) => !l.includes("010012AC")).join("\n"))).toBeNull();
    expect(readDefaultGateway(null)).toBeNull();
  });
});

describe("feedback from the app", () => {
  const cookie = `vindhu_admin=${makeSession("test-secret", "mod@example.com")}`;
  const get = async (url: string) => (await app.inject({ method: "GET", url, remoteAddress: "127.0.0.1", headers: { cookie } })).body;
  const phone = { platform: "android", appVersion: "1.0.5 (17)", device: "Xiaomi M2101K6G", system: "Android 13" };
  let n = 0;
  async function someone() {
    const [u] = await db.query<{ id: string; email: string }>("INSERT INTO users (email) VALUES ($1) RETURNING id, email", [`feedback${++n}@example.com`]);
    return { ...u, token: app.jwt.sign({ sub: u.id }) };
  }
  const give = (token: string | null, body: object) => app.inject({
    method: "POST", url: "/v1/feedback", remoteAddress: "198.51.100.7", headers: token ? { authorization: `Bearer ${token}` } : {}, payload: { ...phone, ...body },
  });
  beforeEach(async () => { await db.exec("DELETE FROM feedback; DELETE FROM notices"); });

  it("is listed with the phone and the address for an answer, until it's done", async () => {
    const u = await someone();
    expect((await give(u.token, { message: "  The <b>button</b> is cut off\u202e ", email: " Me@Example.com " })).json()).toEqual({ sent: true });
    expect(await db.query("SELECT user_id, message, email, platform FROM feedback")).toEqual([
      { user_id: u.id, message: "The <b>button</b> is cut off", email: "me@example.com", platform: "android" },
    ]);
    const page = await get("/admin/feedback");
    for (const text of ["The &lt;b&gt;button&lt;/b&gt; is cut off", "mailto:me@example.com", "Android 1.0.5 (17)", "Xiaomi M2101K6G", u.email]) expect(page).toContain(text);
    await give(u.token, { message: "two", email: "a%2cb%0d%0a@example.com" });
    expect(await get("/admin/feedback")).toContain('href="mailto:a%252cb%250d%250a@example.com"');
    await db.query("DELETE FROM feedback WHERE message = 'two'");
    const [{ id }] = await db.query<{ id: string }>("SELECT id FROM feedback");
    const done = (headers: Record<string, string>) => app.inject({ method: "POST", url: `/admin/feedback/${id}/done`, remoteAddress: "127.0.0.1", headers });
    expect((await done({})).statusCode).toBe(401);
    expect((await done({ cookie, "sec-fetch-site": "cross-site" })).statusCode).toBe(403);
    expect(await get("/admin/feedback")).toContain("is cut off");
    expect((await done({ cookie, "sec-fetch-site": "same-origin" })).statusCode).toBe(303);
    expect(await get("/admin/feedback")).toContain("No new feedback.");
    expect(await get("/admin/feedback?status=done")).toContain("is cut off");
    expect((await app.inject({ method: "GET", url: "/admin/feedback", remoteAddress: "127.0.0.1" })).body).not.toContain("is cut off");
  });

  it("tells the moderators once an hour, without what it says", async () => {
    const u = await someone();
    for (const message of ["secret one", "secret two"]) expect((await give(u.token, { message })).statusCode).toBe(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ to: "mod@example.com", subject: "New feedback on Vindhu" });
    expect(sent[0]!.text).toContain("https://api.vindhu.test/admin/feedback");
    expect(sent[0]!.text).not.toContain("secret");
    await notifyFeedback({ db, config, mailer, log: () => {} });
    expect(sent).toHaveLength(1);
  });

  it("needs an account, some text and a proper address", async () => {
    const u = await someone();
    expect((await give(null, { message: "hi" })).statusCode).toBe(401);
    expect((await give(u.token, { message: " \n\u200b " })).statusCode).toBe(400);
    const bad = await give(u.token, { message: "hi", email: "not an address" });
    expect([bad.statusCode, bad.json().error]).toEqual([400, "email_invalid"]);
    expect((await give(u.token, { message: "x".repeat(3000), email: "" })).statusCode).toBe(200);
    expect(await db.query("SELECT length(message) AS n, email FROM feedback")).toEqual([{ n: 2000, email: null }]);
  });

  it("is limited to 5 a day for one person, also with a new account at the same address", async () => {
    const u = await someone();
    // A mistyped address doesn't use one up.
    for (let i = 0; i < 5; i++) expect((await give(u.token, { message: "typo", email: "me@gmail" })).statusCode).toBe(400);
    for (let i = 0; i < 5; i++) expect((await give(u.token, { message: `n${i}` })).statusCode).toBe(200);
    expect((await give(u.token, { message: "n5" })).statusCode).toBe(429);
    await db.query("DELETE FROM users WHERE id = $1", [u.id]);
    expect(await db.query("SELECT 1 FROM feedback")).toEqual([]);
    const [again] = await db.query<{ id: string }>("INSERT INTO users (email) VALUES ($1) RETURNING id", [u.email]);
    expect((await give(app.jwt.sign({ sub: again.id }), { message: "n6" })).statusCode).toBe(429);
    expect((await give((await someone()).token, { message: "someone else" })).statusCode).toBe(200);
  });

  it("remembers someone's limit through many requests from elsewhere", async () => {
    const at = (remoteAddress: string) => app.inject({ method: "POST", url: "/v1/auth/email/verify", remoteAddress, payload: {} });
    let left = "";
    for (let i = 0; i < 200 && left !== "0"; i++) left = String((await at("198.51.100.9")).headers["x-ratelimit-remaining"]);
    expect((await at("198.51.100.9")).statusCode).toBe(429);
    for (let i = 0; i < 5001; i++) await at(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`);
    expect((await at("198.51.100.9")).statusCode).toBe(429);
  });

  it("is limited for everyone together, and one person can't push others off the page", async () => {
    const [many, other] = [await someone(), await someone()];
    await db.query("INSERT INTO feedback (user_id, message, platform, app_version, device, system) SELECT $1, 'many ' || g, 'ios', '1', 'd', 's' FROM generate_series(1, 99) g", [many.id]);
    expect((await give(other.token, { message: "the hundredth" })).statusCode).toBe(200);
    expect(await get("/admin/feedback")).toContain("the hundredth");
    const over = await give(other.token, { message: "one more" });
    expect([over.statusCode, over.json().error]).toEqual([429, "try_later"]);
  });

  it("is forgotten 90 days after it's done", async () => {
    const u = await someone();
    for (const days of [91, 89]) await db.query("INSERT INTO feedback (user_id, message, platform, app_version, device, system, done_at) VALUES ($1, $2, 'ios', '1', 'd', 's', now() - make_interval(days => $3))", [u.id, `${days} days`, days]);
    await give(u.token, { message: "new" });
    await (app as unknown as { forgetOldFeedback(): Promise<unknown> }).forgetOldFeedback();
    expect((await db.query<{ message: string }>("SELECT message FROM feedback ORDER BY message")).map((f) => f.message)).toEqual(["89 days", "new"]);
  });
});
