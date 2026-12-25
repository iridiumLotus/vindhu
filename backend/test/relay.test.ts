import { createHash, generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createServer as createHttp2Server, type Http2Server } from "node:http2";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApnsSender, FcmSender } from "../src/push.js";
import { parseRelay, Relay } from "../src/relay.js";
// @ts-expect-error plain JavaScript, as Cloudflare runs it
import worker from "../../deploy/relay/worker.js";

const secret = "a-secret-of-the-right-length-0123456789";
const env = { SECRET_SHA256: `${"0".repeat(64)}, ${createHash("sha256").update(secret).digest("hex")}` };
const HOME = "203.0.113.77";
const phone = "ab".repeat(32);

/** Everything the relay sends out, and what it gets back. */
let out: { url: string; init: RequestInit & { headers: Headers } }[] = [];
let answer: () => Response = () => new Response("{}");
const realFetch = globalThis.fetch;
beforeAll(() => {
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    if (String(url).startsWith("http://127.0.0.1")) return realFetch(url, init);
    out.push({ url: String(url), init: init as never });
    return answer();
  });
});
afterEach(() => { out = []; answer = () => new Response("{}"); });
afterAll(() => vi.unstubAllGlobals());

const ask = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}): Promise<Response> =>
  worker.fetch(new Request(`https://relay.vindhu.test${path}`, { method: "POST", body: "{}", ...init, headers: { "x-relay-secret": secret, ...headers } }), env);

describe("the relay", () => {
  it("passes on what's needed, and nothing that names the server", async () => {
    const res = await ask(`/apple/3/device/${phone}`, {
      authorization: "bearer x", "apns-topic": "org.vindhu.app", "cf-connecting-ip": HOME, "x-forwarded-for": HOME, "x-real-ip": HOME, "true-client-ip": HOME, forwarded: `for=${HOME}`, cookie: "c", "user-agent": HOME,
    });
    expect([res.status, res.headers.get("x-relay-answer")]).toEqual([200, "apple"]);
    expect(out[0].url).toBe(`https://api.push.apple.com/3/device/${phone}`);
    expect(Object.fromEntries(out[0].init.headers)).toEqual({ authorization: "bearer x", "apns-topic": "org.vindhu.app", "user-agent": "vindhu" });
    expect(out[0].init.redirect).toBe("manual");
  });

  it("does nothing without the secret", async () => {
    for (const wrong of ["", "x", secret.slice(1), env.SECRET_SHA256]) expect((await ask(`/apple/3/device/${phone}`, { "x-relay-secret": wrong })).status).toBe(404);
    for (const none of [{}, { SECRET_SHA256: "" }]) expect((await worker.fetch(new Request("https://relay.vindhu.test/google-auth/token", { method: "POST", body: "" }), none)).status).toBe(404);
    expect(out).toEqual([]);
  });

  it("goes nowhere else", async () => {
    for (const path of ["/", "/apple", "/apple/", `/apple/3/device/${phone}/x`, "/apple/3/device/../../x", `/apple//evil.example/3/device/${phone}`, `/apple/3/device/${phone}?a=b`, "/google/v1/projects/p/messages:other", "/google/v1/projects/a%2Fb/messages:send",
      "/google-auth/tokeninfo", "/discord/api/webhooks/1/a/messages/2", "/discord/api/users/@me", "/evil/x", "/constructor/x", "/__proto__/x", "/https://evil.example/token"]) expect([path, (await ask(path)).status]).toEqual([path, 404]);
    expect((await ask("/google-auth/token", {}, { method: "PUT" })).status).toBe(404);
    expect((await ask("/google-auth/token", {}, { body: "x".repeat(20_000) })).status).toBe(413);
    expect(out).toEqual([]);
    for (const path of ["/google-auth/token", "/google/v1/projects/vindhu-1/messages:send", "/discord/api/webhooks/123/aB-c_d", "/discord/api/v10/webhooks/123/aB-c_d"]) expect((await ask(path)).status).toBe(200);
    expect(out.map((o) => new URL(o.url).host)).toEqual(["oauth2.googleapis.com", "fcm.googleapis.com", "discord.com", "discord.com"]);
  });

  it("gives back their answer, and never marks its own", async () => {
    answer = () => new Response(null, { status: 204 });
    expect((await ask("/discord/api/webhooks/1/a")).status).toBe(204);
    answer = () => new Response('{"reason":"Unregistered"}', { status: 410, headers: { "set-cookie": "a=b" } });
    const gone = await ask(`/apple/3/device/${phone}`);
    expect([gone.status, await gone.text(), gone.headers.get("set-cookie")]).toEqual([410, '{"reason":"Unregistered"}', null]);
    answer = () => { throw new Error("unreachable"); };
    const lost = await ask(`/apple/3/device/${phone}`);
    expect([lost.status, lost.headers.get("x-relay-answer")]).toEqual([502, null]);
  });
});

describe("sending through the relay", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  let one: Server;
  let two: Http2Server;
  /** Set to answer in the relay's place, as Cloudflare does when something is wrong. */
  let instead: number | null = null;
  const relayAt = (server: Server | Http2Server, key = secret) => new Relay(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, key, warn);
  const apple = (key?: string) => new ApnsSender({ key: ec, keyId: "K", teamId: "T", topic: "org.vindhu.app", relay: relayAt(two, key) }, warn);
  const google = (key?: string) => new FcmSender({ projectId: "proj", clientEmail: "e", privateKey: rsa, packageName: "org.vindhu.app", relay: relayAt(one, key) }, warn);

  beforeAll(async () => {
    const handle = async (req: any, res: any) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c);
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(":") && k !== "connection" && k !== "host")) as Record<string, string>;
      const r: Response = instead ? new Response('{"reason":"BadDeviceToken","errorCode":"UNREGISTERED"}', { status: instead })
        : await worker.fetch(new Request(`https://relay.vindhu.test${req.url}`, { method: req.method, headers, body: Buffer.concat(chunks) }), env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(await r.text());
    };
    one = createServer(handle);
    two = createHttp2Server(handle);
    await Promise.all([one, two].map((s) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r))));
  });
  afterEach(() => { instead = null; warnings.length = 0; });
  afterAll(() => { one.close(); two.close(); });

  it("reaches Apple and Google with the same requests as ever", async () => {
    answer = () => (out.at(-1)!.url.endsWith("/token") ? Response.json({ access_token: "access", expires_in: 3600 }) : new Response("{}"));
    const ios = apple();
    expect(await Promise.all([ios.send(phone), google().send("fid-of-a-phone-1234567")])).toEqual(["sent", "sent"]);
    ios.close();
    expect(out.map((o) => o.url).sort()).toEqual([`https://api.push.apple.com/3/device/${phone}`, "https://fcm.googleapis.com/v1/projects/proj/messages:send", "https://oauth2.googleapis.com/token"]);
    const toApple = out.find((o) => o.url.includes("apple"))!.init.headers;
    expect([...toApple.keys()].sort()).toEqual(["apns-collapse-id", "apns-expiration", "apns-priority", "apns-push-type", "apns-topic", "authorization", "user-agent"]);
    expect(out.find((o) => o.url.includes("fcm"))!.init.headers.get("authorization")).toBe("Bearer access");
    expect(JSON.stringify(out.map((o) => [...o.init.headers]))).not.toContain(secret);
  });

  it("forgets a phone only when Apple or Google say it's gone", async () => {
    answer = () => (out.at(-1)!.url.endsWith("/token") ? Response.json({ access_token: "access", expires_in: 3600 }) : new Response('{"reason":"Unregistered","errorCode":"UNREGISTERED"}', { status: out.at(-1)!.url.includes("apple") ? 410 : 404 }));
    const ios = apple(), android = google();
    expect([await ios.send(phone), await android.send("fid")]).toEqual(["gone", "gone"]);
    for (const status of [200, 400, 404, 410, 502]) {
      instead = status;
      expect([await ios.send(phone), await android.send("fid")]).toEqual(["later", "later"]);
    }
    ios.close();
  });

  it("says so once when the relay doesn't know the secret, without showing it", async () => {
    const other = "another-secret-that-is-long-enough-000", ios = apple(other);
    expect([await ios.send(phone), await ios.send(phone)]).toEqual(["later", "later"]);
    ios.close();
    expect(out).toEqual([]);
    expect(warnings).toEqual(["The relay didn't pass a request on to apple: 404 (is RELAY_SECRET the one it knows?)"]);
  });

  it("says so when it can't be reached at all, and doesn't name the address", async () => {
    const said: string[] = [];
    const nowhere = new Relay("http://127.0.0.1:9", secret, (m) => said.push(m));
    const ios = new ApnsSender({ key: ec, keyId: "K", teamId: "T", topic: "t", relay: nowhere }, warn);
    expect([await ios.send(phone), await ios.send(phone)]).toEqual(["later", "later"]);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^The relay gave no answer for apple: [A-Z_]+$/);
    expect(await new FcmSender({ projectId: "p", clientEmail: "e", privateKey: rsa, packageName: "a", relay: new Relay("http://127.0.0.1:9", secret, (m) => said.push(m)) }, warn).send("x")).toBe("later");
    expect(said).toHaveLength(2);
    expect(said.join() + warnings.join()).not.toMatch(new RegExp(`${secret}|${phone}|127\\.0`));
    ios.close();
  });

  it("knows no relay from a broken one", () => {
    expect(parseRelay({})).toBeNull();
    expect(parseRelay({ RELAY_URL: "https://relay.vindhu.test/", RELAY_SECRET: secret })).toMatchObject({ url: "https://relay.vindhu.test" });
    expect(parseRelay({ RELAY_URL: "https://relay.vindhu.test" })).toBe("unusable");
    expect(parseRelay({ RELAY_URL: "https://relay.vindhu.test:99999", RELAY_SECRET: secret })).toBe("unusable");
  });
});
