import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain JavaScript, as Cloudflare runs it
import worker, { page, round } from "../../deploy/status/worker.js";

const API = "https://api.vindhu.test", SITE = "https://vindhu.test", HOOK = "https://discord.com/api/webhooks/1/abc-DEF_1";
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE, START = Date.UTC(2027, 0, 10, 12, 0);

/** What each address answers: a status, or null for no answer at all. */
let answers: Record<string, number | null>;
let asked: string[] = [];
let notices: string[] = [];
let discord = 204;
beforeAll(() => {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === HOOK) {
      if (discord < 300) notices.push(JSON.parse(String(init.body)).content);
      return new Response(null, { status: discord });
    }
    asked.push(url);
    const status = answers[url];
    if (status === null || status === undefined) throw new TypeError("no connection to 203.0.113.7");
    return new Response(`secret-looking body ${url}`, { status });
  });
});
afterAll(() => vi.unstubAllGlobals());

let row: string | null, now: number, env: Record<string, unknown>;
beforeEach(() => {
  answers = { [`${API}/health`]: 200, [`${API}/_matrix/client/versions`]: 200, [`${SITE}/`]: 200 };
  asked = []; notices = []; discord = 204; row = null; now = START;
  env = {
    API_URL: API, SITE_URL: SITE, PAGE_URL: "https://status.vindhu.test", CONTACT: "help@vindhu.test",
    DB: { prepare: (sql: string) => ({ first: async () => (row === null ? null : { data: row }), bind: (data: string) => ({ run: async () => { expect(sql).toContain("INSERT"); row = data; } }) }) },
  };
});
const minutes = async (n: number) => { for (let i = 0; i < n; i++) { await round(env, now); now += MINUTE; } };
const down = (status: number | null = 502) => { answers[`${API}/health`] = status; };
const back = () => { answers[`${API}/health`] = 200; };
const state = () => JSON.parse(row!);
const html = (zone = "UTC"): string => page(state(), now, zone, env);

describe("checks", () => {
  it("doesn't count a restart or a backup as an outage", async () => {
    await minutes(5);
    down(); await minutes(2);
    back(); await minutes(3);
    expect(state().incidents).toEqual([]);
    expect(html()).toContain("Everything is working");
  });

  it("counts from the first failed check to the first good one", async () => {
    await minutes(5);
    down(null); await minutes(3);
    expect(state().incidents).toEqual([{ part: "app", from: START + 5 * MINUTE, to: null }]);
    expect(html()).toContain("Vindhu is down");
    await minutes(7);
    back(); await minutes(4);
    // A few good answers aren't the end yet.
    expect(html()).toContain("Vindhu is down");
    await minutes(1);
    expect(state().incidents).toEqual([{ part: "app", from: START + 5 * MINUTE, to: START + 15 * MINUTE }]);
    expect(html()).toContain("Everything is working");
    expect(html()).toContain("10 January at 12:05 UTC, for 10 minutes");
  });

  it("forgets problems after 90 days, but not one that still goes on", async () => {
    down(); await minutes(4);
    back(); await minutes(5);
    answers[`${SITE}/`] = 502; await minutes(3);
    now += 91 * DAY; await minutes(1);
    expect(state().incidents.map((x: { part: string }) => x.part)).toEqual(["site"]);
    answers[`${SITE}/`] = 200; await minutes(5);
    now += 91 * DAY; await minutes(1);
    expect(html()).toContain("None in the last 90 days.");
  });

  it("sees a part that fails most of the time as down, once", async () => {
    env.DISCORD_WEBHOOK = HOOK;
    for (let i = 0; i < 200; i++) { down(i % 3 === 2 ? 200 : 502); await minutes(1); }
    expect(state().incidents).toHaveLength(1);
    expect(html()).toContain("Vindhu is down");
    expect(notices).toHaveLength(2);
  });

  it("counts the chats as down too when the database is gone", async () => {
    down(503); await minutes(3);
    expect(state().incidents.map((x: { part: string }) => x.part)).toEqual(["app", "chat"]);
  });

  it("doesn't count time without checks as down or as working", async () => {
    await minutes(1); down(); await minutes(1);
    now += 5 * 60 * MINUTE; await minutes(2);
    expect(state().incidents).toEqual([]);
    back(); now += 20 * DAY; await minutes(1);
    const bars = html().match(/<div class="bars".*?<\/div>/)![0];
    expect(bars.match(/class="ok"/g)!.length).toBeLessThanOrEqual(2);
    expect(html()).toContain("Checks just started");
  });

  it("doesn't count time without checks into an open problem", async () => {
    env.DISCORD_WEBHOOK = HOOK;
    await minutes(1);
    const s = state(); s.began -= 10 * DAY; row = JSON.stringify(s);
    down(); await minutes(4);
    now += 5 * DAY; back(); await minutes(6);
    expect(html()).toMatch(/Working 99\.\d+%/);
    expect(html()).toMatch(/for \d minutes</);
    expect(notices.at(-1)).toMatch(/after \d minutes\./);
  });

  it("keeps an open problem however many others there were", async () => {
    answers[`${SITE}/`] = 502; await minutes(3);
    const s = state();
    s.incidents.push(...Array.from({ length: 500 }, (_, i) => ({ part: "app", from: now - DAY + i * MINUTE, to: now - DAY + (i + 0.5) * MINUTE })));
    row = JSON.stringify(s); await minutes(1);
    expect(state().incidents).toHaveLength(201);
    expect(state().incidents.at(-1)).toMatchObject({ part: "site", to: null });
  });

  it("never keeps more than it can show quickly", async () => {
    await minutes(1);
    const s = state();
    s.incidents = Array.from({ length: 5000 }, (_, i) => ({ part: "app", from: START - 9 * DAY + i * MINUTE, to: START - 9 * DAY + (i + 0.5) * MINUTE }));
    row = JSON.stringify(s); await minutes(1);
    expect(state().incidents).toHaveLength(200);
  });
});

describe("notices", () => {
  beforeEach(() => { env.DISCORD_WEBHOOK = HOOK; });

  it("says once that they're on, then once for each change", async () => {
    await minutes(3);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("notices are on");
    down(); await minutes(10);
    expect(notices).toHaveLength(2);
    expect(notices[1]).toBe(`🔴 **App** isn't working since <t:${(START + 3 * MINUTE) / 1000}:t> (error 502).\nhttps://status.vindhu.test`);
    back(); await minutes(6);
    expect(notices).toHaveLength(3);
    expect(notices[2]).toContain("🟢 **App** is working again after 10 minutes.");
  });

  it("tries again when Discord didn't take it", async () => {
    await minutes(1);
    discord = 500; down(); await minutes(6);
    expect(notices).toHaveLength(1);
    env.DISCORD_WEBHOOK = `${HOOK}\n`; // As pasted.
    discord = 204; await minutes(3);
    expect(notices).toHaveLength(2);
  });

  it("only ever posts to Discord", async () => {
    for (const bad of [undefined, "", "https://evil.test/api/webhooks/1/a", "https://discord.com.evil.test/api/webhooks/1/a", "http://discord.com/api/webhooks/1/a"]) {
      env.DISCORD_WEBHOOK = bad; await minutes(1);
    }
    expect(new Set(asked)).toEqual(new Set(Object.keys(answers)));
  });
});

describe("the page", () => {
  const open = (path = "/", init: RequestInit = {}): Promise<Response> => worker.fetch(new Request(`https://status.vindhu.test${path}`, init), env);

  it("says nothing about the server or what went wrong", async () => {
    env.DISCORD_WEBHOOK = HOOK;
    await minutes(2); down(503); answers[`${API}/_matrix/client/versions`] = null; await minutes(5);
    const text = html();
    expect(text).toContain("Not working");
    expect(text).not.toMatch(/503|no answer|203\.0\.113|matrix|synapse|cloudflare|discord|webhook|api\.vindhu|health/i);
  });

  it("asks the server nothing when someone opens it", async () => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      await minutes(1); asked = [];
      const r = await open();
      expect(r.status).toBe(200);
      expect(await r.text()).toContain("Everything is working");
      expect(asked).toEqual([]);
      expect(r.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(r.headers.get("set-cookie")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("only has the one page", async () => {
    expect((await open("/admin")).status).toBe(404);
    expect((await open("/", { method: "POST" })).status).toBe(405);
    expect(await (await open("/", { method: "HEAD" })).text()).toBe("");
  });

  it("doesn't claim anything when the checks themselves stopped, never ran or can't be read", async () => {
    await minutes(3); now += 11 * MINUTE;
    expect(html()).toContain("We can't check Vindhu right now");
    expect(html()).not.toContain('class="is ok"');
    expect(page(null, now, "UTC", env)).toContain("We can't check Vindhu right now");
    env.DB = { prepare: () => ({ first: async () => { throw new Error("D1_ERROR: at 10.0.0.1"); } }) };
    const r = await open();
    expect(r.status).toBe(200);
    expect(await r.text()).not.toContain("D1_ERROR");
  });

  it("names a website problem alone as part of it", async () => {
    answers[`${SITE}/`] = 502; await minutes(3);
    expect(html()).toContain("Some parts aren't working");
  });

  it("shows what broke together as one problem, and the days in colour", async () => {
    await minutes(1);
    const s = state(); s.began -= 10 * DAY; row = JSON.stringify(s);
    down(); answers[`${API}/_matrix/client/versions`] = 502; await minutes(40);
    back(); answers[`${API}/_matrix/client/versions`] = 200; await minutes(5);
    const text = html();
    expect(text).toContain("<strong>App, Chats</strong>");
    expect(text).toContain("for 40 minutes");
    const bars = text.match(/<div class="bars".*?<\/div>/g)!;
    expect(bars[0].match(/class="none"/g)).toHaveLength(19);
    expect(bars[0].match(/class="bad"/g)).toHaveLength(1);
    expect(bars[2]).not.toContain('class="bad"');
    expect(text).toMatch(/Working 99\.7\d?%/);
  });

  it("uses the visitor's time zone, and copes with one it doesn't know", async () => {
    await minutes(1);
    expect(html("Asia/Karachi")).toContain("17:00 GMT+5");
    expect(html("Not/AZone")).toContain("12:00 UTC");
  });
});
