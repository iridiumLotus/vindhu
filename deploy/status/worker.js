// Vindhu's status page: a Cloudflare Worker, so it keeps working when the server doesn't. Once a
// minute it asks the app's server, the chat server and the website for a page anyone can ask for,
// and keeps only when each of them stopped and came back. Set up: docs/SELF_HOSTING.md, "Status page".
//
// The page never says more than "working" or "not working": no error texts, addresses or versions,
// and opening it never makes the Worker ask the server anything.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Restarts and nightly backups take a part away for some seconds. That isn't an outage. */
const FAILS_FOR_DOWN = 3;
const ANSWERS_FOR_UP = 5;
const WAIT = 10_000;
/** Without a check for this long, nothing can be said about now. */
const STALE = 10 * MINUTE;
const KEEP = 90 * DAY;
/** At most this many problems, so the page stays quick to make whatever happens. */
const MOST = 200;
const BARS = 30;

const PARTS = [
  { id: "app", name: "App", what: "Sign-in, Discover and interests" },
  { id: "chat", name: "Chats", what: "Messages and photos" },
  { id: "site", name: "Website", what: "The home page" },
];

export default {
  async scheduled(_event, env) {
    await round(env, Date.now());
  },

  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") return answer(null, 405, "text/plain", { allow: "GET, HEAD" });
    if (new URL(request.url).pathname !== "/") return answer("There is no page at this address.", 404, "text/plain");
    const state = await remembered(env).catch(() => null);
    const html = page(state, Date.now(), request.cf?.timezone, env);
    return answer(request.method === "HEAD" ? null : html, 200, "text/html");
  },
};

/** One round of checks. */
export async function round(env, now) {
  const state = (await load(env)) ?? { began: now, checked: now, parts: {}, incidents: [], gaps: [], told: {} };
  if (now - state.checked > STALE) {
    // Nobody knows what happened meanwhile, so what was counted before starts over.
    state.gaps.push({ from: state.checked, to: now });
    for (const part of Object.values(state.parts)) part.fails = part.answers = 0;
  }
  const problems = await Promise.all(PARTS.map((p) => problem(p.id, env)));
  // 503 is how the app's server says that the database is gone. The chats need it too, but the chat
  // server answers this simple question without it.
  if (problems[0] === NO_DATABASE) problems[1] ??= NO_DATABASE;
  PARTS.forEach((p, i) => note(state, p.id, problems[i], now));
  state.checked = now;
  const over = state.incidents.filter((x) => x.to !== null && x.to > now - KEEP);
  state.incidents = [...over.slice(-MOST), ...state.incidents.filter((x) => x.to === null)];
  state.gaps = state.gaps.filter((x) => x.to > now - KEEP).slice(-MOST);
  await save(env, state);
  // Only after saving, and saved again: a notice that fails is tried again the next minute.
  if (await tell(state, env, now)) await save(env, state);
}

const NO_DATABASE = "error 503";

/** What is wrong with a part, for the notice only, or null when it answers as it should. */
async function problem(id, env) {
  const url = { app: `${env.API_URL}/health`, chat: `${env.API_URL}/_matrix/client/versions`, site: new URL(env.SITE_URL).href }[id];
  try {
    const r = await fetch(url, { redirect: "manual", headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(WAIT) });
    await r.body?.cancel();
    return r.status === 200 ? null : `error ${r.status}`;
  } catch {
    return "no answer";
  }
}

function note(state, id, wrong, now) {
  const part = (state.parts[id] ??= { up: true, fails: 0, answers: 0, first: null, wrong: null });
  if (wrong) {
    if (part.fails++ === 0) part.first = now;
    part.answers = 0;
    part.wrong = wrong;
    if (part.up && part.fails >= FAILS_FOR_DOWN) {
      part.up = false;
      state.incidents.push({ part: id, from: part.first, to: null });
    }
    return;
  }
  if (part.answers++ === 0) part.back = now;
  // One good answer takes back one bad one, so a part that fails most of the time still counts as down.
  part.fails = part.up ? Math.max(0, part.fails - 1) : 0;
  if (!part.up && part.answers >= ANSWERS_FOR_UP) {
    part.up = true;
    part.wrong = null;
    const open = state.incidents.findLast((x) => x.part === id && x.to === null);
    if (open) open.to = part.back;
  }
}

/** How much of this time went by without checks. */
const unseen = (state, from, to) => state.gaps.reduce((sum, x) => sum + Math.max(0, Math.min(x.to, to) - Math.max(x.from, from)), 0);
/** How much of this time the checks cover. */
const covered = (state, from, to) => (to > from ? to - from - unseen(state, from, to) : 0);

/** Tells the owner what changed since the last notice. True when something was sent. */
async function tell(state, env, now) {
  const webhook = (env.DISCORD_WEBHOOK ?? "").trim();
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook)) return false;
  const changed = PARTS.filter((p) => state.parts[p.id].up !== (state.told[p.id] ?? true));
  const lines = changed.map((p) => {
    const part = state.parts[p.id];
    const last = state.incidents.findLast((x) => x.part === p.id);
    return part.up
      ? `🟢 **${p.name}** is working again${last ? ` after ${length(covered(state, last.from, last.to))}` : ""}.`
      : `🔴 **${p.name}** isn't working since <t:${Math.floor((last?.from ?? now) / 1000)}:t> (${part.wrong}).`;
  });
  if (!state.hello) lines.unshift("Vindhu's status notices are on. You'll get one here when a part stops working and when it's back.");
  if (lines.length === 0) return false;
  try {
    const r = await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: [...lines, env.PAGE_URL].filter(Boolean).join("\n"), allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(WAIT),
    });
    await r.body?.cancel();
    if (!r.ok) return false;
  } catch {
    return false;
  }
  state.hello = true;
  for (const p of changed) state.told[p.id] = state.parts[p.id].up;
  return true;
}

// ---- What is kept: one row ----

async function load(env) {
  const row = await env.DB.prepare("SELECT data FROM status WHERE id = 1").first();
  return row ? JSON.parse(row.data) : null;
}

async function save(env, state) {
  await env.DB.prepare("INSERT INTO status (id, data) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET data = excluded.data").bind(JSON.stringify(state)).run();
}

let memory = null;
/** Many people look at once when something is down, so the row is read a few times a minute at most. */
async function remembered(env) {
  if (!memory || memory.db !== env.DB || Date.now() - memory.at > 15_000) {
    // Kept once it's there: nobody waits for a read that belongs to another visitor, who may have left.
    const state = await load(env);
    memory = { db: env.DB, at: Date.now(), state };
  }
  return memory.state;
}

// ---- The page ----

export function page(state, now, timeZone, env) {
  const known = state && now - state.checked < STALE;
  const up = (id) => state.parts[id]?.up ?? true;
  const down = known ? PARTS.filter((p) => !up(p.id)) : [];
  const [tone, headline] = !known
    ? ["unknown", "We can't check Vindhu right now"]
    : down.length === 0
      ? ["ok", "Everything is working"]
      : !up("app") ? ["bad", "Vindhu is down"] : ["bad", "Some parts aren't working"];
  const time = clock(timeZone);
  const line = !state
    ? "Please look again in a few minutes."
    : `Last checked ${time(state.checked)}.${down.length ? " Please try again later." : ""}`;

  const parts = PARTS.map((p) => {
    const [t, word] = !known ? ["unknown", "Not known"] : up(p.id) ? ["ok", "Working"] : ["bad", "Not working"];
    return `<li><div class="row"><h2>${p.name}</h2><span class="is ${t}">${word}</span></div><p>${p.what}</p>${state ? history(state, p.id, now) : ""}</li>`;
  }).join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${headline} · Vindhu status</title>
<meta name="description" content="Whether Vindhu's app, chats and website are working right now.">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#F8F5F7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#141016" media="(prefers-color-scheme: dark)">
<link rel="icon" type="image/png" href="${new URL("/img/favicon.png", env.SITE_URL)}">
<style>${STYLE}</style>
</head>
<body>
<header class="wrap"><a class="brand" href="${new URL("/", env.SITE_URL)}"><img src="${new URL("/img/favicon.png", env.SITE_URL)}" alt="" width="28" height="28">Vindhu<span class="dv" lang="dv" dir="rtl">ވިންދު</span></a><span class="tag">Status</span></header>
<main class="wrap">
  <h1 class="${tone}"><i aria-hidden="true"></i>${headline}</h1>
  <p class="line">${line}</p>
  <ul class="parts">${parts}</ul>
  ${state ? `<h2 class="past">Problems</h2>${problems(state, now, time)}` : ""}
</main>
<footer class="wrap">Checked every minute from outside. Interruptions under about two minutes aren't counted.${env.CONTACT ? ` Something else wrong? Write to <a href="mailto:${env.CONTACT}">${env.CONTACT}</a>.` : ""}</footer>
</body>
</html>
`;
}

/** One bar for each of the last 30 days, and how much of the time it worked. */
function history(state, id, now) {
  const mine = state.incidents.filter((x) => x.part === id);
  const end = state.checked;
  const downIn = (from, to) => mine.reduce((sum, x) => sum + covered(state, Math.max(x.from, from), Math.min(x.to ?? end, to)), 0);
  const seenIn = (from, to) => covered(state, Math.max(from, state.began), Math.min(to, end));
  let bars = "";
  for (let i = BARS - 1; i >= 0; i--) {
    const to = now - i * DAY;
    const lost = downIn(to - DAY, to);
    bars += `<i class="${seenIn(to - DAY, to) <= 0 ? "none" : lost === 0 ? "ok" : lost < 30 * MINUTE ? "some" : "bad"}"></i>`;
  }
  const seen = seenIn(now - BARS * DAY, now);
  // Rounded down: 100% is only for no problem at all.
  const share = Math.max(0, Math.floor((1 - downIn(now - BARS * DAY, now) / seen) * 10_000) / 100);
  return `<div class="bars" aria-hidden="true">${bars}</div><div class="ends"><span aria-hidden="true">30 days ago</span><span>${seen < DAY ? "Checks just started" : `Working ${share}%`}</span><span aria-hidden="true">Now</span></div>`;
}

function problems(state, now, time) {
  if (!state) return "";
  // What broke and came back together is one problem.
  const groups = [];
  for (const x of [...state.incidents].sort((a, b) => b.from - a.from)) {
    const same = groups.find((g) => Math.abs(g.from - x.from) <= 5 * MINUTE && (g.to === null) === (x.to === null) && Math.abs((g.to ?? 0) - (x.to ?? 0)) <= 5 * MINUTE);
    if (same) {
      same.parts.push(x.part);
      same.from = Math.min(same.from, x.from);
      if (x.to !== null) same.to = Math.max(same.to, x.to);
    } else groups.push({ ...x, parts: [x.part] });
  }
  if (groups.length === 0) return `<p>${state.began > now - KEEP ? `None since ${time(state.began)}, when these checks started.` : "None in the last 90 days."}</p>`;
  return `<ul class="list">${groups.slice(0, 10).map((g) => {
    const names = PARTS.filter((p) => g.parts.includes(p.id)).map((p) => p.name).join(", ");
    return `<li><strong>${names}</strong> ${g.to === null ? `Not working since ${time(g.from)}` : `${time(g.from)}, for ${length(covered(state, g.from, g.to))}`}</li>`;
  }).join("")}</ul>`;
}

/** Times as the visitor's clock shows them: Cloudflare knows the time zone, so the page needs no script. */
function clock(timeZone) {
  const options = { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZoneName: "short" };
  let f;
  try {
    f = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: timeZone || "UTC" });
  } catch {
    f = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  }
  return (ms) => f.format(ms);
}

function length(ms) {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  const h = Math.floor(minutes / 60), m = minutes % 60;
  const words = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return [h && words(h, "hour"), m && words(m, "minute")].filter(Boolean).join(" ");
}

function answer(body, status, type, more = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": `${type}; charset=utf-8`,
      "cache-control": "no-store, no-transform",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      ...more,
    },
  });
}

// The website's colours (web/index.html).
const STYLE = `
:root { --page:#F8F5F7; --card:#FFF; --text:#1F1724; --text-2:#5B5160; --muted:#74697A; --line:rgba(31,23,36,.08); --none:rgba(31,23,36,.12); --accent:#6E2FA6; --ok:#15803D; --some:#B45309; --bad:#C62828; }
@media (prefers-color-scheme: dark) { :root { --page:#141016; --card:#1B161E; --text:#EFE9F1; --text-2:#AAA1AE; --muted:#9A909F; --line:rgba(239,233,241,.08); --none:rgba(239,233,241,.14); --accent:#CDA4F2; --ok:#4CC38A; --some:#F0B45A; --bad:#FF8A80; } }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--page); color: var(--text-2); font: 400 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Thaana", sans-serif; }
.wrap { max-width: 720px; margin: 0 auto; padding: 0 24px; }
header { display: flex; align-items: center; justify-content: space-between; height: 64px; margin-top: env(safe-area-inset-top); }
.brand { display: inline-flex; align-items: center; gap: 8px; font-size: 17px; font-weight: 600; line-height: 1; color: var(--text); text-decoration: none; }
.brand img { border-radius: 8px; }
.dv { font-family: "Noto Sans Thaana", "MV Boli", "Faruma", system-ui, sans-serif; font-weight: 400; color: var(--muted); font-size: 16px; margin-left: 4px; }
.tag { color: var(--muted); font-size: 15px; }
main { padding-top: 40px !important; padding-bottom: 64px !important; }
h1 { display: flex; align-items: baseline; gap: 14px; margin: 0; color: var(--text); font-size: 28px; line-height: 1.2; font-weight: 500; letter-spacing: -.02em; }
h1 i { flex: none; width: 14px; height: 14px; border-radius: 50%; background: currentColor; }
h1.ok i { color: var(--ok); } h1.bad i { color: var(--bad); } h1.unknown i { color: var(--muted); }
.line { margin: 8px 0 32px; }
ul { list-style: none; margin: 0; padding: 0; }
.parts { background: var(--card); border: 1px solid var(--line); border-radius: 16px; }
.parts li { padding: 20px; } .parts li + li { border-top: 1px solid var(--line); }
.row { display: flex; justify-content: space-between; gap: 16px; }
h2 { margin: 0; color: var(--text); font-size: 17px; font-weight: 500; line-height: 24px; }
.parts p { margin: 0 0 12px; font-size: 14px; }
.is { font-size: 15px; font-weight: 500; line-height: 24px; } .is.ok { color: var(--ok); } .is.bad { color: var(--bad); } .is.unknown { color: var(--muted); }
.bars { display: flex; gap: 3px; height: 28px; } .bars i { flex: 1; border-radius: 3px; background: var(--none); }
.bars .ok { background: var(--ok); } .bars .some { background: var(--some); } .bars .bad { background: var(--bad); }
.ends { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; font-size: 13px; color: var(--muted); }
.past { margin: 40px 0 8px; } .past + p { margin: 0; }
.list li { padding: 12px 0; border-top: 1px solid var(--line); } .list strong { display: block; color: var(--text); font-weight: 500; }
a { color: var(--accent); text-underline-offset: 3px; } a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 4px; }
footer { border-top: 1px solid var(--line); padding-top: 24px !important; padding-bottom: calc(40px + env(safe-area-inset-bottom)) !important; font-size: 14px; color: var(--muted); }
`;
