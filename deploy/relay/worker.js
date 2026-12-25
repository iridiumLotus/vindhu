/**
 * A relay for the API's outgoing requests, as a Cloudflare Worker. Apple, Google, Discord and Didit
 * then see Cloudflare's address instead of the server's. See docs/SELF_HOSTING.md, "Relay".
 *
 * It only passes on what the API sends anyway, only to the places below, and only for whoever has the
 * secret. It holds no keys, and keeps and logs nothing. Keys do pass through it: the short-lived ones
 * the API makes for Apple and Google, the Discord link, and Didit's API key.
 *
 * SECRET_SHA256: the SHA-256 of the API's RELAY_SECRET, in hex. More than one, separated by commas,
 * while changing it.
 */
const PLACES = {
  apple: {
    host: "https://api.push.apple.com",
    path: /^\/3\/device\/[0-9a-f]{64,200}$/,
    headers: ["authorization", "apns-topic", "apns-push-type", "apns-priority", "apns-expiration", "apns-collapse-id"],
  },
  google: {
    host: "https://fcm.googleapis.com",
    path: /^\/v1\/projects\/[a-z0-9-]+\/messages:send$/,
    headers: ["authorization", "content-type"],
  },
  "google-auth": { host: "https://oauth2.googleapis.com", path: /^\/token$/, headers: ["content-type"] },
  discord: { host: "https://discord.com", path: /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/, headers: ["content-type"] },
  // Start a check, look at its result, and have everything about one person deleted.
  didit: {
    host: "https://verification.didit.me",
    path: /^\/v3\/(?:session|users\/delete)\/$/,
    get: /^\/v3\/session\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/decision\/$/,
    headers: ["x-api-key", "content-type"],
    body: (path, text) => path !== "/v3/users/delete/" || onePerson(text),
  },
};
const MAX_BYTES = 16 * 1024;
const TIMEOUT_MS = 12_000;

/** Didit can also delete everyone at once. Only ever one person, by the random name the API gave them. */
function onePerson(text) {
  return /^\{"vendor_data_list":\["[0-9a-f]{32}"\]\}$/.test(text);
}

/** Both sides are hashes, so the time this takes says nothing useful about the secret. */
async function allowed(request, env) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(request.headers.get("x-relay-secret") ?? ""));
  const hex = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return (env.SECRET_SHA256 ?? "").split(",").some((known) => known.trim().toLowerCase() === hex);
}

export default {
  async fetch(request, env) {
    if (!(await allowed(request, env))) return new Response(null, { status: 404 });

    const url = new URL(request.url);
    const [, name, path] = /^\/([a-z-]+)(\/.*)$/.exec(url.pathname) ?? [];
    const place = Object.hasOwn(PLACES, name ?? "") ? PLACES[name] : null;
    const { method } = request;
    const known = method === "POST" ? place?.path : method === "GET" ? place?.get : null;
    if (!known || url.search || !known.test(path)) return new Response(null, { status: 404 });

    const body = method === "POST" ? await request.arrayBuffer() : undefined;
    if (body && body.byteLength > MAX_BYTES) return new Response(null, { status: 413 });
    if (body && place.body && !place.body(path, new TextDecoder().decode(body))) return new Response(null, { status: 404 });

    // A new set of headers, never a copy: the ones that came in name the address of the server.
    const headers = new Headers({ "user-agent": "vindhu" });
    for (const header of place.headers) {
      const value = request.headers.get(header);
      if (value !== null) headers.set(header, value);
    }

    let answer;
    let text;
    try {
      answer = await fetch(place.host + path, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
      text = await answer.text();
    } catch {
      return new Response(null, { status: 502 });
    }
    // The mark says this is their answer. Without it, it's the relay's or Cloudflare's own, which
    // must never be taken for Apple saying that a phone is gone.
    return new Response(text || null, {
      status: answer.status,
      headers: { "x-relay-answer": name, "content-type": answer.headers.get("content-type") ?? "text/plain", "cache-control": "no-store" },
    });
  },
};
