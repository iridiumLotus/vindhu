import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { acceptsProvider, DEFAULT_EMAIL_PROVIDERS, inboxKey, parseEmailProviders } from "../src/emailProviders.js";

describe("inboxKey", () => {
  it("joins the spellings of one Gmail inbox", () => {
    for (const e of ["ab@gmail.com", "a.b@gmail.com", "a.b+x@gmail.com", "ab+x+y@googlemail.com"]) expect(inboxKey(e)).toBe("ab@gmail.com");
  });
  it("joins the spellings of one Proton name, but not its domains", () => {
    for (const e of ["abc@proton.me", "a.b-c@proton.me", "a_bc+x@proton.me"]) expect(inboxKey(e)).toBe("abc@proton.me");
    expect(inboxKey("a.bc@pm.me")).toBe("abc@pm.me");
    expect(inboxKey("a.bc@protonmail.com")).toBe("abc@protonmail.com");
    expect(inboxKey("a-b@gmail.com")).not.toBe(inboxKey("ab@gmail.com"));
    expect(inboxKey("._-@proton.me")).toBe("._-@proton.me");
  });

  it("drops only the tag at other providers, and never joins two people's addresses", () => {
    expect(inboxKey("a.b+x@outlook.com")).toBe("a.b@outlook.com");
    expect(inboxKey("a.b@icloud.com")).not.toBe(inboxKey("ab@icloud.com"));
    expect(inboxKey("ab@outlook.com")).not.toBe(inboxKey("ab@hotmail.com"));
    expect(inboxKey("ab@me.com")).not.toBe(inboxKey("ab@icloud.com"));
    expect(inboxKey("a.b+x@example.com")).toBe("a.b+x@example.com");
    expect(inboxKey("+x@gmail.com")).toBe("+x@gmail.com");
  });
});

describe("EMAIL_PROVIDERS", () => {
  it("defaults to the big providers, takes a list, and can be switched off", () => {
    expect(parseEmailProviders(undefined)).toEqual(DEFAULT_EMAIL_PROVIDERS);
    expect(parseEmailProviders(" ")).toEqual(DEFAULT_EMAIL_PROVIDERS);
    expect(parseEmailProviders("@Example.com, example.org")).toEqual(["example.com", "example.org"]);
    expect(parseEmailProviders("any")).toBeNull();
  });
  it("compares the whole domain", () => {
    const ok = (e: string) => acceptsProvider(e, DEFAULT_EMAIL_PROVIDERS);
    expect(ok("a@gmail.com")).toBe(true);
    for (const e of ["a@gmail.com.example.com", "a@notgmail.com", "a@private.icloud.com", "a@privaterelay.appleid.com", "a@mailinator.com"]) expect(ok(e)).toBe(false);
  });
});

describe("sign-in", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let sent: { to: string; code: string }[];
  let ip = 0;
  beforeEach(async () => {
    const pg = new PGlite();
    db = {
      async query<T>(sql: string, params: unknown[] = []) { return (await pg.query<T>(sql, params)).rows; },
      async exec(sql) { await pg.exec(sql); },
      async close() { await pg.close(); },
    };
    await migrate(db);
    sent = [];
    const config: Config = {
      port: 0, databaseUrl: "", jwtSecret: "test-secret", devOtp: false, otpPepper: "p",
      matrix: { internalUrl: "http://matrix", publicUrl: "http://matrix", serverName: "vindhu.test", registrationSharedSecret: "x", passwordPepper: "p" },
      internalToken: "t", contactEmail: "c@vindhu.test", siteUrl: "https://vindhu.test", smtpUrl: null, mailFrom: "x <x@vindhu.test>",
      reviewEmail: "review@vindhu.test", reviewCode: "123456", testEmails: ["tester@vindhu.test", "owner+t@gmail.com", "plain@gmail.com"], adminEmails: [],
      emailProviders: DEFAULT_EMAIL_PROVIDERS,
    };
    app = await buildApp({ db, config, matrix: {} as never, mailer: { async send(to, subject) { sent.push({ to, code: subject.match(/\d{6}/)![0] }); } } });
  });
  afterEach(async () => {
    await app.close();
    await db.close();
  });
  const post = async (url: string, payload: object) => {
    const r = await app.inject({ method: "POST", url, payload, remoteAddress: `10.9.0.${++ip % 250}` });
    return { status: r.statusCode, body: r.json() };
  };
  const later = async () => {
    await db.query("UPDATE email_code_events SET at = at - interval '1 minute'");
    await db.query("UPDATE email_codes SET expires_at = expires_at - interval '1 minute'");
  };
  const signIn = async (email: string) => {
    const r = await post("/v1/auth/email/request", { email });
    expect(r, email).toEqual({ status: 200, body: { sent: true } });
    return post("/v1/auth/email/verify", { email, code: sent.at(-1)!.code });
  };

  it("refuses a new account from another provider, but only after the right code", async () => {
    const email = "someone@mailinator.com";
    expect((await post("/v1/auth/email/request", { email })).body).toEqual({ sent: true });
    const { code } = sent.at(-1)!;
    expect((await post("/v1/auth/email/verify", { email, code: code === "000000" ? "111111" : "000000" })).body).toEqual({ error: "invalid_code" });
    expect(await post("/v1/auth/email/verify", { email, code })).toEqual({ status: 403, body: { error: "email_provider_not_accepted" } });
    expect(await db.query("SELECT 1 FROM users")).toHaveLength(0);
  });

  it("keeps existing accounts, the store reviewer and our test accounts working", async () => {
    await db.query("INSERT INTO users (email) VALUES ('old@company.example')");
    await migrate(db);
    expect((await signIn("old@company.example")).status).toBe(200);
    const t = await post("/v1/auth/email/request", { email: "tester@vindhu.test" });
    expect((await post("/v1/auth/email/verify", { email: "tester@vindhu.test", code: t.body.devCode })).status).toBe(200);
    await post("/v1/auth/email/request", { email: "review@vindhu.test" });
    expect((await post("/v1/auth/email/verify", { email: "review@vindhu.test", code: "123456" })).status).toBe(200);
  });

  it("gives every spelling of one inbox the same account, code and limits", async () => {
    const first = await signIn("some.one@gmail.com");
    expect(first.status).toBe(200);
    // The 30-second wait covers the other spellings too.
    expect((await post("/v1/auth/email/request", { email: "someone+2@gmail.com" })).status).toBe(429);
    await later();
    const second = await signIn("someone+2@googlemail.com");
    expect(sent.at(-1)!.to).toBe("someone+2@googlemail.com");
    expect(second.body.userId).toBe(first.body.userId);
    expect(await db.query("SELECT email, email_key FROM users")).toEqual([{ email: "some.one@gmail.com", email_key: "someone@gmail.com" }]);
  });

  it("doesn't let a banned person back in with another spelling", async () => {
    await db.query("INSERT INTO users (email, banned) VALUES ('bad.guy@gmail.com', true)");
    await migrate(db);
    expect(await signIn("badguy+new@gmail.com")).toEqual({ status: 403, body: { error: "banned" } });
  });

  it("keeps a test address's code, which anyone can see, away from the rest of its inbox", async () => {
    // Test account "owner+t" next to the owner's own account, and the other way round.
    await db.query("INSERT INTO users (email) VALUES ('owner@gmail.com'), ('owner+t@gmail.com'), ('plain+me@gmail.com')");
    await migrate(db);
    const ids = Object.fromEntries((await db.query<{ id: string; email: string }>("SELECT id, email FROM users")).map((u) => [u.email, u.id]));
    for (const [test, own] of [["owner+t@gmail.com", "owner@gmail.com"], ["plain@gmail.com", "plain+me@gmail.com"]] as const) {
      const { devCode } = (await post("/v1/auth/email/request", { email: test })).body;
      expect((await post("/v1/auth/email/verify", { email: own, code: devCode })).status, own).toBe(401);
      const r = await post("/v1/auth/email/verify", { email: test, code: devCode });
      expect(r.status).toBe(200);
      expect(r.body.userId).not.toBe(ids[own]);
    }
    // And another spelling of the inbox never ends up in the shared test account.
    expect((await signIn("o.wner@gmail.com")).body.userId).toBe(ids["owner@gmail.com"]);
  });

  it("leaves two accounts made before this as they were", async () => {
    await db.query("INSERT INTO users (email) VALUES ('d.up@gmail.com'), ('dup@gmail.com')");
    await migrate(db);
    const ids = Object.fromEntries((await db.query<{ id: string; email: string }>("SELECT id, email FROM users")).map((u) => [u.email, u.id]));
    expect((await signIn("d.up@gmail.com")).body.userId).toBe(ids["d.up@gmail.com"]);
    await later();
    expect((await signIn("dup@gmail.com")).body.userId).toBe(ids["dup@gmail.com"]);
  });
});
