/**
 * A relay for the API's outgoing notifications, as a Cloudflare Worker. Apple, Google and Discord
 * then see Cloudflare's address instead of the server's. See docs/SELF_HOSTING.md, "Relay".
 *
 * It only passes on what the API sends anyway, only to the four places below, and only for whoever
 * has the secret. It holds no keys (the API signs everything itself), and keeps and logs nothing.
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
};
const MAX_BYTES = 16 * 1024;
const TIMEOUT_MS = 12_000;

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
    if (!place || request.method !== "POST" || url.search || !place.path.test(path)) return new Response(null, { status: 404 });

    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_BYTES) return new Response(null, { status: 413 });

    // A new set of headers, never a copy: the ones that came in name the address of the server.
    const headers = new Headers({ "user-agent": "vindhu" });
    for (const header of place.headers) {
      const value = request.headers.get(header);
      if (value !== null) headers.set(header, value);
    }

    let answer;
    let text;
    try {
      answer = await fetch(place.host + path, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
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
