import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import type { MatrixAdmin } from "../src/matrix.js";
import { CONFIRMS_PER_HOUR_GLOBAL, deleteExpiredSignUps, notifyWaitlist, waitlistCounts, waitlistToken, waitlistUrl } from "../src/waitlist.js";
import { waitlistConfirmEmail, waitlistLaunchEmail } from "../src/waitlistEmails.js";

const config: Config = {
  port: 0,
  databaseUrl: "",
  jwtSecret: "test-secret",
  devOtp: true,
  otpPepper: "pepper",
  matrix: { internalUrl: "x", publicUrl: "x", serverName: "vindhu.test", registrationSharedSecret: "s", passwordPepper: "p" },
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

const noMatrix: MatrixAdmin = {
  async setPassword() { return "created"; },
  async deactivateUser() {},
  async setLocked() {},
  async roomState() { return null; },
  async deleteRoom() {},
  async joinedRooms() { return []; },
};

interface Sent { to: string; subject: string; text: string; html?: string; headers?: Record<string, string> }
const sent: Sent[] = [];
let failNext = false;
const mailer = {
  async send(to: string, subject: string, text: string, html?: string, headers?: Record<string, string>) {
    if (failNext) {
      failNext = false;
      throw new Error("smtp down");
    }
    sent.push({ to, subject, text, html, headers });
  },
};

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let ipCounter = 0;

beforeAll(async () => {
  const pg = new PGlite();
  db = {
    async query(sql, params = []) { return (await pg.query(sql, params as unknown[])).rows as never; },
    async exec(sql) { await pg.exec(sql); },
    async close() { await pg.close(); },
  };
  await migrate(db);
  app = await buildApp({ db, config, matrix: noMatrix, mailer });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

beforeEach(async () => {
  sent.length = 0;
  failNext = false;
  await db.query("DELETE FROM waitlist");
  await db.query("DELETE FROM waitlist_uses");
});

/** What a browser sends when the website's form posts. */
const BROWSER = { origin: "https://vindhu.test", "user-agent": "Mozilla/5.0 (test)" };

/** Each call comes from a new IP so the per-IP limit doesn't get in the way (it has its own test). */
async function signUpForm(form: string, json = false, ip = `10.0.0.${++ipCounter % 250}`) {
  return app.inject({
    method: "POST",
    url: "/notify",
    remoteAddress: ip,
    headers: { ...BROWSER, "content-type": "application/x-www-form-urlencoded", ...(json ? { accept: "application/json" } : {}) },
    payload: form,
  });
}

/** The confirm link from the last email, as a path. */
function lastLink(): string {
  const m = sent.at(-1)!.text.match(/https:\/\/vindhu\.test(\/notify\/confirm\?id=[0-9a-f-]+&t=[\w-]+)/);
  expect(m, "confirm link in the email").not.toBeNull();
  return m![1];
}

describe("waitlist sign-up", () => {
  it("sends one branded confirmation email with a working link, and confirming needs a button press", async () => {
    const res = await signUpForm("email=Aisha%40Example.com&android=on&ios=on");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("Check your email");

    expect(sent).toHaveLength(1);
    const mail = sent[0];
    expect(mail.to).toBe("aisha@example.com");
    expect(mail.subject).toBe("Confirm your email for Vindhu");
    expect(mail.text).toContain("Android and iOS");
    expect(mail.html).toContain("Confirm my email");
    expect(mail.html).toContain("cid:logo@vindhu.date");
    // The same link in the text part, and in the HTML button, the fallback link and its text.
    const path = lastLink();
    const htmlHref = path.replaceAll("&", "&amp;");
    expect(mail.html!.split(`https://vindhu.test${htmlHref}`).length - 1).toBe(3);

    // Opening the link (or a mail scanner opening it) only shows a page.
    const get = await app.inject({ method: "GET", url: path });
    expect(get.statusCode).toBe(200);
    expect(get.body).toContain("<form method=\"post\"");
    expect((await waitlistCounts(db)).unconfirmed).toBe(1);

    // The button posts an empty form.
    const post = await app.inject({ method: "POST", url: path, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "" });
    expect(post.statusCode).toBe(200);
    expect(post.body).toContain("You're on the list");
    expect(post.body).toContain("Android and iOS");
    expect(await waitlistCounts(db)).toEqual({ android: 1, ios: 1, people: 1, unconfirmed: 0 });
  });

  it("answers JSON for the website's script", async () => {
    const res = await signUpForm("email=a%40example.com&ios=on", true);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    const bad = await signUpForm("email=nope&ios=on", true);
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: "invalid_email" });
    const none = await signUpForm("email=a%40example.com", true);
    expect(none.json()).toEqual({ error: "no_platform" });
  });

  it("accepts a JSON body too", async () => {
    const res = await app.inject({ method: "POST", url: "/notify", remoteAddress: "10.9.9.9", headers: { ...BROWSER, accept: "application/json" }, payload: { email: "j@example.com", android: true } });
    expect(res.json()).toEqual({ ok: true });
    expect(sent[0].text).toContain("on Android.");
    expect(sent[0].text).not.toContain("iOS");
  });

  it("ignores bots that fill the hidden field", async () => {
    const res = await signUpForm("email=bot%40example.com&android=on&website=spam", true);
    expect(res.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(0);
    expect((await waitlistCounts(db)).unconfirmed).toBe(0);
  });

  it("emails nobody for scripts that don't post from the website", async () => {
    const post = (headers: Record<string, string>) =>
      app.inject({ method: "POST", url: "/notify", remoteAddress: `10.1.0.${++ipCounter % 250}`, headers: { accept: "application/json", ...headers }, payload: { email: "victim@example.com", ios: true } });
    for (const headers of [
      {},
      { "user-agent": "Mozilla/5.0" },
      { "user-agent": "", origin: "https://vindhu.test" },
      { "user-agent": "Mozilla/5.0", origin: "https://evil.test" },
      { "user-agent": "Mozilla/5.0", referer: "https://vindhu.test.evil.test/" },
    ]) {
      const res = await post(headers);
      expect(res.json(), JSON.stringify(headers)).toEqual({ ok: true });
    }
    expect(sent).toHaveLength(0);
    expect((await waitlistCounts(db)).unconfirmed).toBe(0);
    // Old browsers without Origin still work through Referer.
    await post({ "user-agent": "Mozilla/5.0", referer: "https://vindhu.test/" });
    expect(sent).toHaveLength(1);
  });

  it("doesn't email again right away, adds platforms, and says the same thing to everyone", async () => {
    await signUpForm("email=b%40example.com&android=on");
    const again = await signUpForm("email=b%40example.com&ios=on");
    expect(again.body).toContain("Check your email");
    expect(sent).toHaveLength(1); // within 2 minutes: no second email
    const [row] = await db.query<{ android: boolean; ios: boolean }>("SELECT android, ios FROM waitlist WHERE email = 'b@example.com'");
    expect(row).toEqual({ android: true, ios: true });

    // After the wait, an unconfirmed address gets a new email; a confirmed one never does.
    await db.query("UPDATE waitlist SET confirm_sent_at = now() - interval '3 minutes'");
    await signUpForm("email=b%40example.com&ios=on");
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("Android and iOS");
    await db.query("UPDATE waitlist SET confirmed_at = now(), confirm_sent_at = now() - interval '1 day'");
    const confirmed = await signUpForm("email=b%40example.com&ios=on");
    expect(confirmed.body).toContain("Check your email");
    expect(sent).toHaveLength(2);
    // Anyone can type an address, so the form can't add a platform to a confirmed sign-up.
    await db.query("UPDATE waitlist SET android = false WHERE email = 'b@example.com'");
    await signUpForm("email=b%40example.com&android=on");
    const [after] = await db.query<{ android: boolean }>("SELECT android FROM waitlist WHERE email = 'b@example.com'");
    expect(after.android).toBe(false);
  });

  it("deletes unconfirmed sign-ups after 7 days", async () => {
    await signUpForm("email=old%40example.com&android=on");
    await db.query("UPDATE waitlist SET created_at = now() - interval '8 days'");
    const link = lastLink();
    await signUpForm("email=new%40example.com&android=on");
    const rows = await db.query<{ email: string }>("SELECT email FROM waitlist");
    expect(rows.map((r) => r.email)).toEqual(["new@example.com"]);
    const res = await app.inject({ method: "POST", url: link });
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain("isn't valid");
  });

  it("doesn't accept an unconfirmed link after 7 days, even before the next sign-up tidies up", async () => {
    await signUpForm("email=late%40example.com&android=on");
    const link = lastLink();
    await db.query("UPDATE waitlist SET created_at = now() - interval '8 days'");
    expect((await app.inject({ method: "GET", url: link })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: link })).statusCode).toBe(404);
    expect((await waitlistCounts(db)).people).toBe(0);
  });

  it("emails once when the same address is submitted twice at the same time", async () => {
    // The database takes a moment after the sign-up is read (not emailed yet), so the second one arrives meanwhile.
    const racingDb: Db = {
      ...db,
      async query(sql, params) {
        const rows = await db.query(sql, params);
        if (sql.includes("INSERT INTO waitlist")) await new Promise((r) => setTimeout(r, 50));
        return rows as never;
      },
    };
    const racingApp = await buildApp({ db: racingDb, config, matrix: noMatrix, mailer });
    const submit = (n: number) =>
      racingApp.inject({
        method: "POST",
        url: "/notify",
        remoteAddress: `10.9.0.${n}`,
        headers: { ...BROWSER, "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        payload: "email=twice%40example.com&android=on",
      });
    const both = await Promise.all([submit(1), submit(2)]);
    expect(both.map((r) => r.json())).toEqual([{ ok: true }, { ok: true }]);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.filter((m) => m.to === "twice@example.com")).toHaveLength(1);
    await racingApp.close();
  });

  it("counts every spelling of an address as one inbox", async () => {
    await signUpForm("email=some.one%40gmail.com&android=on");
    for (const e of ["someone%2B1%40gmail.com", "s.omeone%40googlemail.com"]) {
      expect((await signUpForm(`email=${e}&android=on`, true)).json()).toEqual({ ok: true });
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.map((m) => m.to)).toEqual(["some.one@gmail.com"]);
    // Also after the wait, once the emails for this inbox are used up.
    await db.query("UPDATE waitlist SET confirm_sent_at = now() - interval '1 hour', confirm_count = 3 WHERE email = 'some.one@gmail.com'");
    await signUpForm("email=someone%2B2%40gmail.com&android=on");
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toHaveLength(1);
  });

  it("sends one email when many spellings of an address arrive at once", async () => {
    await Promise.all([1, 2, 3, 4, 5].map((n) => signUpForm(`email=many%2B${n}%40gmail.com&android=on`, true)));
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toHaveLength(1);
  });

  it("rejects forged and swapped links", async () => {
    await signUpForm("email=c%40example.com&android=on");
    const link = lastLink();
    const id = new URL(`https://x${link}`).searchParams.get("id")!;
    for (const url of [
      `/notify/confirm?id=${id}&t=wrong`,
      `/notify/confirm?id=${id}`,
      `/notify/confirm?id=not-a-uuid&t=x`,
      // An unsubscribe token doesn't confirm, and a confirm token doesn't unsubscribe.
      `/notify/confirm?id=${id}&t=${waitlistToken(config.otpPepper, "unsubscribe", id)}`,
    ]) {
      expect((await app.inject({ method: "POST", url })).statusCode, url).toBe(404);
    }
    const unsub = `/notify/unsubscribe?id=${id}&t=${waitlistToken(config.otpPepper, "confirm", id)}`;
    expect((await app.inject({ method: "POST", url: unsub })).statusCode).toBe(404);
    expect((await waitlistCounts(db)).unconfirmed).toBe(1);
  });

  it("lets the person try again at once after a failed email", async () => {
    failNext = true;
    // The answer can't depend on the mail server (that would show who is already on the list).
    const res = await signUpForm("email=d%40example.com&android=on", true);
    expect(res.json()).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 20));
    const retry = await signUpForm("email=d%40example.com&android=on", true);
    expect(retry.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
  });

  it("sends at most a few confirmation emails to one unconfirmed address", async () => {
    for (let i = 0; i < 6; i++) {
      await signUpForm("email=again%40example.com&android=on");
      await db.query("UPDATE waitlist SET confirm_sent_at = now() - interval '3 minutes' WHERE email = 'again@example.com'");
    }
    expect(sent.filter((m) => m.to === "again@example.com")).toHaveLength(3);
  });

  it("a send that fails late doesn't undo a newer one's wait", async () => {
    let release!: (e: Error) => void;
    const slow = new Promise<void>((_, reject) => { release = reject; });
    const own = await buildApp({ db, config, matrix: noMatrix, mailer: { async send(to: string, subject: string, text: string) { if (to === "late@example.com" && !sent.some((m) => m.to === to)) { sent.push({ to, subject, text }); return slow; } sent.push({ to, subject, text }); } } as typeof mailer });
    const form = (ip: string) => own.inject({ method: "POST", url: "/notify", headers: { ...BROWSER, "content-type": "application/x-www-form-urlencoded" }, payload: "email=late%40example.com&android=on", remoteAddress: ip });
    try {
      await form("10.9.0.1"); // first send hangs
      await db.query("UPDATE waitlist SET confirm_sent_at = now() - interval '3 minutes' WHERE email = 'late@example.com'");
      await form("10.9.0.2"); // a retry sends
      release(new Error("timed out"));
      await new Promise((r) => setTimeout(r, 20));
      const [row] = await db.query<{ recent: boolean; n: number }>(
        "SELECT confirm_sent_at > now() - interval '1 minute' AS recent, confirm_count AS n FROM waitlist WHERE email = 'late@example.com'");
      expect(row).toEqual({ recent: true, n: 2 });
    } finally {
      await own.close();
    }
  });

  it("limits sign-ups per IP", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await signUpForm(`email=ip${i}%40example.com&android=on`, true, "192.0.2.77")).statusCode);
    expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(codes[5]).toBe(429);
  });

  it("caps confirmation emails per hour for everyone together", async () => {
    await db.query(`INSERT INTO waitlist_uses (at) SELECT now() FROM generate_series(1, ${CONFIRMS_PER_HOUR_GLOBAL}) g`);
    const res = await signUpForm("email=late%40example.com&android=on", true);
    expect(res.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(0);
    await db.query("UPDATE waitlist_uses SET at = now() - interval '61 minutes'");
    await signUpForm("email=later%40example.com&android=on", true);
    expect(sent.map((m) => m.to)).toEqual(["later@example.com"]);
  });

  it("doesn't show through the hourly limit whether someone else is on the list", async () => {
    // With one place left, an address already on the list must use it up just like a new one.
    for (const listed of [true, false]) {
      await db.query("DELETE FROM waitlist");
      await db.query("DELETE FROM waitlist_uses");
      sent.length = 0;
      if (listed) await db.query("INSERT INTO waitlist (email, android, confirmed_at) VALUES ('private@example.com', true, now())");
      await signUpForm("email=mine%40example.com&android=on", true);
      const [own] = await db.query<{ id: string }>("SELECT id FROM waitlist WHERE email = 'mine@example.com'");
      await db.query(`INSERT INTO waitlist_uses (at) SELECT now() FROM generate_series(1, ${CONFIRMS_PER_HOUR_GLOBAL - 2}) g`);
      await signUpForm("email=private%40example.com&android=on", true);
      // Removing one's own sign-up doesn't give a place back either.
      const url = waitlistUrl(config, "unsubscribe", own.id).replace(config.siteUrl, "");
      expect((await app.inject({ method: "POST", url })).statusCode).toBe(200);
      await signUpForm("email=probe%40example.com&android=on", true);
      expect(sent.map((m) => m.to), `listed: ${listed}`).not.toContain("probe@example.com");
    }
  });

  it("deletes sign-ups nobody confirmed after 7 days without waiting for another one", async () => {
    await db.query(`INSERT INTO waitlist (email, android, created_at, confirmed_at) VALUES
      ('old@example.com', true, now() - interval '8 days', NULL),
      ('new@example.com', true, now() - interval '6 days', NULL),
      ('kept@example.com', true, now() - interval '8 days', now())`);
    await deleteExpiredSignUps(db);
    const left = await db.query<{ email: string }>("SELECT email FROM waitlist ORDER BY email");
    expect(left.map((r) => r.email)).toEqual(["kept@example.com", "new@example.com"]);
  });

  it("answers the same for new, already emailed and confirmed addresses", async () => {
    await signUpForm("email=twice%40example.com&android=on", true);
    const answers = [
      await signUpForm("email=fresh%40example.com&ios=on", true),
      await signUpForm("email=twice%40example.com&ios=on", true),
    ];
    for (const a of answers) expect([a.statusCode, a.json()]).toEqual([200, { ok: true }]);
  });

  it("stays off without a Turnstile key outside development", async () => {
    const strict = await buildApp({ db, config: { ...config, devOtp: false, turnstileSecret: null }, matrix: noMatrix, mailer });
    try {
      const res = await strict.inject({
        method: "POST", url: "/notify", remoteAddress: "192.0.2.200",
        headers: { ...BROWSER, "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        payload: "email=nokey%40example.com&android=on",
      });
      expect(res.statusCode).toBe(503);
      expect(sent).toHaveLength(0);
    } finally {
      await strict.close();
    }
  });
});

describe("Turnstile check", () => {
  let checked: Awaited<ReturnType<typeof buildApp>>;
  const calls: URLSearchParams[] = [];
  let answer: Record<string, unknown> = {};

  beforeAll(async () => {
    checked = await buildApp({ db, config: { ...config, turnstileSecret: "turnstile-secret" }, matrix: noMatrix, mailer });
  });
  afterAll(async () => { await checked.close(); });
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
      calls.push(new URLSearchParams(init.body as URLSearchParams));
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const signUp = (form: string) =>
    checked.inject({
      method: "POST",
      url: "/notify",
      remoteAddress: `10.2.0.${++ipCounter % 250}`,
      headers: { ...BROWSER, "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      payload: form,
    });

  it("emails only after Cloudflare says the check passed for our site", async () => {
    answer = { success: true, hostname: "vindhu.test" };
    const res = await signUp("email=t%40example.com&ios=on&cf-turnstile-response=tok123");
    expect(res.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(calls[0].get("secret")).toBe("turnstile-secret");
    expect(calls[0].get("response")).toBe("tok123");
    expect(calls[0].get("remoteip")).toMatch(/^10\.2\.0\./);
  });

  it("refuses a missing, failed or other-site token without emailing", async () => {
    answer = { success: false };
    const failed = await signUp("email=u%40example.com&ios=on&cf-turnstile-response=bad");
    expect(failed.statusCode).toBe(400);
    expect(failed.json()).toEqual({ error: "check_failed" });

    answer = { success: true, hostname: "evil.test" };
    expect((await signUp("email=u%40example.com&ios=on&cf-turnstile-response=other")).statusCode).toBe(400);

    answer = { success: true, hostname: "vindhu.test" };
    expect((await signUp("email=u%40example.com&ios=on")).statusCode).toBe(400);
    expect(calls).toHaveLength(2); // no token: Cloudflare isn't asked
    expect(sent).toHaveLength(0);
    expect((await waitlistCounts(db)).unconfirmed).toBe(0);
  });

  it("refuses when Cloudflare can't be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect((await signUp("email=v%40example.com&ios=on&cf-turnstile-response=tok")).statusCode).toBe(400);
    expect(sent).toHaveLength(0);
  });
});

describe("unsubscribe", () => {
  it("shows a button on GET, deletes on POST, and supports one-click from mail apps", async () => {
    const [{ id }] = await db.query<{ id: string }>(
      "INSERT INTO waitlist (email, android, ios, confirmed_at) VALUES ('e@example.com', true, true, now()) RETURNING id",
    );
    const url = waitlistUrl(config, "unsubscribe", id).replace(config.siteUrl, "");
    const get = await app.inject({ method: "GET", url });
    expect(get.body).toContain("Remove me from the list");
    expect((await waitlistCounts(db)).android).toBe(1);
    const oneClick = await app.inject({
      method: "POST",
      url,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "List-Unsubscribe=One-Click",
    });
    expect(oneClick.statusCode).toBe(200);
    expect(oneClick.body).toContain("You're off the list");
    expect(await waitlistCounts(db)).toEqual({ android: 0, ios: 0, people: 0, unconfirmed: 0 });
  });
});

describe("launch emails", () => {
  async function confirmed(email: string, android: boolean, ios: boolean) {
    await db.query("INSERT INTO waitlist (email, android, ios, confirmed_at) VALUES ($1, $2, $3, now())", [email, android, ios]);
  }

  it("emails confirmed people once, keeps the other platform, and can be re-run safely", async () => {
    await confirmed("both@example.com", true, true);
    await confirmed("android@example.com", true, false);
    await confirmed("ios@example.com", false, true);
    await db.query("INSERT INTO waitlist (email, android) VALUES ('unconfirmed@example.com', true)");

    const r = await notifyWaitlist({ db, config, mailer }, "android", "https://play.example/test");
    expect(r).toEqual({ sent: 2, failed: null, remaining: 0 });
    expect(sent.map((s) => s.to).sort()).toEqual(["android@example.com", "both@example.com"]);
    for (const s of sent) {
      expect(s.subject).toBe("Vindhu is ready on Android");
      expect(s.html).toContain('href="https://play.example/test"');
      expect(s.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(s.headers?.["List-Unsubscribe"]).toMatch(/^<https:\/\/vindhu\.test\/notify\/unsubscribe\?id=[0-9a-f-]+&t=[\w-]+>$/);
    }
    const both = sent.find((s) => s.to === "both@example.com")!;
    expect(both.text).toContain("We'll email you once more when Vindhu opens on iOS.");
    expect(both.html).toContain("Remove me from the list");
    const androidOnly = sent.find((s) => s.to === "android@example.com")!;
    expect(androidOnly.text).toContain("your address is now deleted");
    expect(androidOnly.html).not.toContain("Remove me from the list");

    // Android-only person is gone; the both person stays for iOS; nobody is emailed twice.
    const left = await db.query<{ email: string; android: boolean; ios: boolean }>("SELECT email, android, ios FROM waitlist ORDER BY email");
    expect(left).toEqual([
      { email: "both@example.com", android: false, ios: true },
      { email: "ios@example.com", android: false, ios: true },
      { email: "unconfirmed@example.com", android: true, ios: false },
    ]);
    sent.length = 0;
    expect(await notifyWaitlist({ db, config, mailer }, "android", "https://play.example/test")).toEqual({ sent: 0, failed: null, remaining: 0 });
    expect(sent).toHaveLength(0);

    const ios = await notifyWaitlist({ db, config, mailer }, "ios", "https://testflight.example/x");
    expect(ios.sent).toBe(2);
    expect(sent.every((s) => s.subject === "Vindhu is ready on iOS" && s.text.includes("TestFlight"))).toBe(true);
    expect(await db.query("SELECT email FROM waitlist")).toEqual([{ email: "unconfirmed@example.com" }]);
  });

  it("stops at a failed email and resumes without duplicates; --limit sends in batches", async () => {
    for (let i = 0; i < 4; i++) await confirmed(`p${i}@example.com`, true, false);
    const first = await notifyWaitlist({ db, config, mailer }, "android", "https://x.example", { limit: 2 });
    expect(first).toEqual({ sent: 2, failed: null, remaining: 2 });
    failNext = true;
    const second = await notifyWaitlist({ db, config, mailer }, "android", "https://x.example");
    expect(second).toEqual({ sent: 0, failed: "smtp down", remaining: 2 });
    const third = await notifyWaitlist({ db, config, mailer }, "android", "https://x.example");
    expect(third).toEqual({ sent: 2, failed: null, remaining: 0 });
    expect(new Set(sent.map((s) => s.to)).size).toBe(4);
    expect(sent).toHaveLength(4);
  });
});

describe("email content", () => {
  it("escapes links and keeps text and HTML in step", () => {
    const c = waitlistConfirmEmail(["ios"], "https://vindhu.test/notify/confirm?id=1&t=a\"b<c");
    expect(c.html).not.toContain('a"b<c');
    expect(c.html).toContain("a&quot;b&lt;c");
    expect(c.text).toContain("on iOS.");
    const l = waitlistLaunchEmail("ios", "https://tf.example/?a=1&b=2", "https://u.example", null);
    expect(l.html).toContain('href="https://tf.example/?a=1&amp;b=2"');
    expect(l.text).toContain("https://tf.example/?a=1&b=2");
    expect(l.text).not.toContain("Remove yourself");
  });
});
