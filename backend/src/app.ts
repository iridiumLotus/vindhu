import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import type { Config } from "./config.js";
import { canMeet, type Db } from "./db.js";
import { matrixLocalpart, matrixUserId, oneTimePassword, roomProblem, userIdFromMxid, type MatrixAdmin } from "./matrix.js";
import { LogMailer, normalizeEmail, type Mailer } from "./mail.js";
import { deleteAccountPage, idCheckDonePage, privacyPage, TERMS_VERSION, termsPage } from "./pages.js";
import { signInEmail } from "./emails.js";
import { acceptsProvider, inboxKey } from "./emailProviders.js";
import { isPrivateAddress, notifyFeedback, notifyModerators, registerAdmin } from "./admin.js";
import { createNotifier, SIGN_IN_DAYS, type PushSenders } from "./push.js";
import { createIdChecks, isDate, nameFits, type IdChecker } from "./idCheck.js";
import { cleanAbout, createWordFilter, englishLetters, STAND_INS } from "./wordFilter.js";

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string; iat?: number };
  }
}

declare module "fastify" {
  interface FastifyRequest {
    uid: string;
    /** Whose limits these are: a keyed hash of the address, the same when someone deletes their account and signs up again. */
    person: string;
  }
}

export interface AppDeps {
  db: Db;
  config: Config;
  matrix: MatrixAdmin;
  /** Emails sign-in codes. Defaults to logging them. */
  mailer?: Mailer;
  /** Sends phone notifications. Without one for a platform, its app doesn't offer them. */
  push?: PushSenders;
  /** Who checks IDs for the "Verified" badge. Without one it isn't offered. */
  idChecker?: IdChecker;
  /** Shorter waits between notifications, for tests. */
  pushTiming?: { gapMs?: number; retryMs?: number };
  logger?: boolean;
}

const OTP_TTL_MINUTES = 5;
/** How long after a match ended a report can still include its messages. The privacy policy names it too. */
const ENDED_MATCH_DAYS = 7;
/** How long someone who deleted their account can still be reported and blocked, and a no to them still counts. In the privacy policy too. */
const LEFT_DAYS = 7;
/** Wrong guesses allowed per code. */
const OTP_MAX_ATTEMPTS = 5;
/** Per email: codes sent (one every 30 s, five an hour) and wrong codes an hour across all codes. */
const OTP_SENDS_PER_HOUR = 5;
const OTP_FAILS_PER_HOUR = 10;
/** The most of those that one IP address can use up, so nobody can lock someone else out on their own. */
const OTP_SENDS_PER_HOUR_PER_IP = 4;
/** Fewer than OTP_MAX_ATTEMPTS, or one IP could use up a code before its owner types it. */
const OTP_FAILS_PER_HOUR_PER_IP = 4;
/** All emails together, so a flood can't get our mail account suspended. */
const OTP_SENDS_PER_HOUR_GLOBAL = 300;
/**
 * Past that limit only people with an account still get codes. Those emails don't count against
 * it (see below), so they have a ceiling of their own.
 */
const OTP_MEMBER_SENDS_PER_HOUR_OVER_LIMIT = 300;
/** That ceiling is lowered by an unpredictable number below this, a new one every hour. */
const OTP_MEMBER_SENDS_SPREAD = 100;
/**
 * Someone who keeps hammering a limit (this many refused tries in an hour) only gets "try
 * later", without the time: a person who mistyped gets told how long to wait, a script doesn't.
 */
const OTP_REFUSALS_BEFORE_SILENT = 3;
/** Feedback one person can send a day. Counted by address, so a new account doesn't start over. */
const FEEDBACK_PER_DAY = 5;
/** And everyone together, so that many accounts can't bury us in it either. */
const FEEDBACK_PER_DAY_GLOBAL = 100;
/** For each account, over all routes that have no limit of their own. */
const REQUESTS_PER_MINUTE = 300;
/** People a limit remembers. With fewer, a crowd could push someone out and give them their tries back. */
const REMEMBERED = { cache: 50_000 };
/** How long the limits remember whose token it is, so refusing a flood costs no database query each. */
const WHO_MS = 10_000;
/** Someone who hasn't used the app for this many days isn't shown to anyone new until they're back. The privacy policy names it too. */
const AWAY_DAYS = 60;
/** How long feedback is kept after a moderator marked it as done. */
const FEEDBACK_DAYS = 90;
/** How recent a sign-in must be to reset a chat account (moving to a new phone). */
const FRESH_SIGN_IN_SECONDS = 10 * 60;

/** One spelling per person: `pairTurn` and `createMatch` compare them as text. */
const uuid = z.string().uuid().toLowerCase();
const WIFE_OPTIONS = new Set(["second_wife", "third_wife", "fourth_wife"]);

/**
 * Optional "more about you" answers, added after sign-up. Keep in step with the apps' lists.
 * Nothing that clashes with local norms or the faith (no alcohol, no star signs).
 */
const DETAILS = z.object({
  smoking: z.enum(["no", "sometimes", "yes"]),
  children: z.enum(["none", "have"]),
  wantsChildren: z.enum(["yes", "not_sure", "no"]),
  moveIsland: z.enum(["yes", "maybe", "no"]),
  livesWith: z.enum(["family", "alone", "others"]),
  exercise: z.enum(["often", "sometimes", "rarely"]),
  schedule: z.enum(["early", "night"]),
  personality: z.enum(["introvert", "between", "extrovert"]),
}).partial().strict();
const MARITAL_STATUS = z.enum(["never_married", "divorced", "widowed", "married"]);
const LOOKING_FOR = z.enum(["marriage", "second_wife", "third_wife", "fourth_wife", "not_sure", "friendship"]);
/** A Discover filter that takes several answers, as "a,b". */
const oneOrMore = <T extends string>(option: z.ZodType<T, string>) =>
  z.string().max(200).transform((s) => [...new Set(s.split(","))]).pipe(z.array(option)).optional();
const INTERESTS = [
  "fishing", "diving", "snorkelling", "surfing", "swimming", "football", "volleyball", "badminton", "gym", "running",
  "cycling", "reading", "writing", "cooking", "baking", "travel", "photography", "art", "music", "bodu_beru",
  "gaming", "films", "gardening", "volunteering", "tech", "business", "fashion", "coffee",
] as const;
const MAX_INTERESTS = 5;
/** What others see in place of a hidden name. */
const ANONYMOUS = "Anonymous";
/** Matrix display name for every chat account: the apps show names from the API instead. */
const CHAT_DISPLAY_NAME = "Vindhu member";

export function ageOn(birth: Date, today = new Date()): number {
  let age = today.getUTCFullYear() - birth.getUTCFullYear();
  const m = today.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < birth.getUTCDate())) age--;
  return age;
}

/** Characters that aren't text: they turn the writing around, take no room, or (the first) can't be stored. */
const UNSEEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
/** Half a character, from a cut or a changed app: the database can't store it. */
const HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const cleanText = (s: string) => s.replace(/\r\n?/g, "\n").replace(UNSEEN, "").replace(HALF, "").trim();
/** For what's shown on one line: more lines, or a tick of one's own, could pass for something the app says ("✓ Verified"). */
const oneLine = (s: string) => cleanText(s.replace(/[\s\u0085]+/g, " ").replace(/[\u2611\u2705\u2713\u2714\u{1F5F8}\u{1F5F9}]\uFE0F?/gu, "")).replace(/ {2,}/g, " ");
const line = (max: number) => z.string().transform(oneLine).pipe(z.string().max(max));

/**
 * Text for a report. Cut rather than refused: someone could otherwise keep a message out of a report
 * by making it long, or by putting something in it that the database can't store.
 */
function reportText(s: string, max: number): string {
  const text = s.replaceAll("\u0000", "");
  return (text.length > max ? `${text.slice(0, max - 1)}…` : text)
    .replace(HALF, "\uFFFD");
}

/**
 * What someone can ask along with an interest: only one of these, never their own words. Between two
 * people looking for friends they're others. Keep both lists in step with the apps, which have the texts.
 */
const QUESTIONS = {
  marriage: ["happy_home", "where_live", "free_day", "families", "disagreement", "partner"],
  friendship: ["free_day", "reading_watching", "island", "talk_for_hours"],
};
/** What the short answers on a profile are to. Keep in step with the apps' list. */
const PROMPTS = ["matters_most", "free_day", "family_says", "home_feels_right", "grateful_for", "love_to_learn"] as const;
/** About marriage, so it isn't shown among people looking for friends. */
const MARRIAGE_PROMPT = "matters_most";
const MAX_ANSWERS = 3;
const MAX_ANSWER = 150;
interface Answer { question: string; answer: string }

const profileInput = z.object({
  displayName: line(40).pipe(z.string().min(1)),
  gender: z.enum(["male", "female"]),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isDate, "invalid date")
    .refine((s) => ageOn(new Date(s)) >= 18, "you must be 18 or older")
    .refine((s) => ageOn(new Date(s)) <= 100, "invalid date"),
  // Everything below birth date is optional.
  atoll: line(40).default(""),
  island: line(60).default(""),
  job: line(60).default(""),
  education: line(60).default(""),
  heightCm: z.number().int().min(120).max(230).nullable().optional(),
  maritalStatus: MARITAL_STATUS,
  lookingFor: LOOKING_FOR.default("marriage"),
  /** Sent by apps that say friendship is with your own gender. Without it, "friendship" is what it was before. */
  friendsOwnGender: z.boolean().default(false),
  about: z.string().transform(cleanText).pipe(z.string().max(500)).default(""),
  /** Show "Anonymous" instead of the name until both people share names in a chat. */
  nameHidden: z.boolean().default(false),
  /** Picked card art (0-14 flowers, 15-24 sea scenes); null or missing keeps the flower chosen from the user's id. */
  art: z.number().int().min(0).max(24).nullable().default(null),
  /** Colour shift for the art: hue rotation in degrees (0-359); null keeps the original colours. */
  artHue: z.number().int().min(0).max(359).nullable().default(null),
  // Left out (sign-up, older apps) keeps what is saved.
  details: DETAILS.optional(),
  interests: z.array(z.enum(INTERESTS)).max(MAX_INTERESTS).transform((a) => [...new Set(a)]).optional(),
  answers: z.array(z.object({ question: z.enum(PROMPTS), answer: line(MAX_ANSWER) })).max(MAX_ANSWERS)
    .refine((all) => new Set(all.map((a) => a.question)).size === all.length, "answered twice").optional(),
}).refine((p) => p.gender === "male" || !WIFE_OPTIONS.has(p.lookingFor), {
  message: "only men can look for a second, third or fourth wife",
  path: ["lookingFor"],
});

interface ProfileRow {
  user_id: string;
  display_name: string;
  gender: string;
  birth_date: string | Date;
  age: number;
  atoll: string;
  island: string;
  job: string;
  education: string;
  height_cm: number | null;
  marital_status: string;
  about: string;
  looking_for: string;
  friends: boolean;
  name_hidden: boolean;
  art: number | null;
  art_hue: number | null;
  details: Record<string, string>;
  interests: string[];
  answers: Answer[];
  paused: boolean;
  id_checked: boolean;
  /** For their own eyes only. */
  full_name: string | null;
  checked_only: boolean;
  favorite?: boolean;
  /** Favourites only: "matched", "sent" (I've asked them), or null. */
  contact?: string | null;
  /** Favourites only: their interest waits for my answer. */
  asked_me?: boolean;
  /** Favourites and matches only: whether they have my gender, so they're there as a friend. */
  same_gender?: boolean;
}

const PROFILE_COLS = `p.user_id, p.display_name, p.gender, p.birth_date, p.atoll, p.island, p.job, p.education,
  p.height_cm, p.marital_status, p.about, p.looking_for, p.friends, p.name_hidden, p.art, p.art_hue, p.details, p.interests, p.answers, p.paused,
  p.id_checked_at IS NOT NULL AS id_checked, p.full_name, p.checked_only, date_part('year', age(p.birth_date))::int AS age`;

/**
 * How a profile looks to someone else. A hidden name shows as "Anonymous" unless `nameVisible`
 * (the profile owner, or a match where both people have shared names). `friends`: whether it's shown
 * to someone who is there as a friend. For a match that's whether the two have the same gender, not
 * what the owner is looking for now: their match shouldn't notice that from an answer that comes or goes.
 */
function publicProfile(r: ProfileRow, nameVisible = false, friends = r.friends) {
  return {
    id: r.user_id,
    displayName: r.name_hidden && !nameVisible ? ANONYMOUS : r.display_name,
    nameHidden: r.name_hidden,
    gender: r.gender,
    age: Number(r.age),
    atoll: r.atoll,
    island: r.island,
    job: r.job,
    education: r.education,
    heightCm: r.height_cm,
    maritalStatus: r.marital_status,
    about: r.about,
    lookingFor: r.looking_for,
    art: r.art,
    artHue: r.art_hue,
    details: r.details,
    interests: r.interests,
    answers: friends ? r.answers.filter((a) => a.question !== MARRIAGE_PROMPT) : r.answers,
    idChecked: r.id_checked,
    ...(r.favorite === undefined ? {} : { favorite: r.favorite }),
    ...(r.contact ? { contact: r.contact } : {}),
    ...(r.asked_me ? { askedMe: true } : {}),
  };
}

/** My own profile. Only I'm told of a break, or that I only see verified people: to others I'm just not there. Nobody else gets the full name. */
const ownProfile = (r: ProfileRow) => ({
  // All their answers, also the one others don't see while they look for friends: saving sends them back.
  ...publicProfile(r, true), answers: r.answers, birthDate: isoDate(r.birth_date), friends: r.friends, paused: r.paused, checkedOnly: r.checked_only, fullName: r.id_checked ? r.full_name : null,
});

function isoDate(d: string | Date): string {
  return typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10);
}

function hashOtp(pepper: string, key: string, code: string): string {
  return createHash("sha256").update(`${pepper}:${key}:${code}`).digest("hex");
}

/**
 * Discover's paging cursor holds when the last profile of a page was edited, which nobody should
 * see: it tells when someone was active. So it's encrypted, and one we didn't make isn't accepted
 * (trying out made-up times would give the same answer).
 */
export function cursorBox(secret: string) {
  const key = createHmac("sha256", secret).update("discover-cursor").digest();
  return {
    seal(text: string): string {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      return Buffer.concat([iv, c.update(text, "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
    },
    open(sealed: string): string | null {
      const raw = Buffer.from(sealed, "base64url");
      if (raw.length <= 28) return null;
      try {
        const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
        d.setAuthTag(raw.subarray(-16));
        return Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}

/**
 * Rate-limit key for an IP. IPv6 users usually get a whole /64, so the key is the /64 prefix;
 * otherwise anyone could rotate addresses for unlimited requests.
 */
export function rateLimitKey(ip: string): string {
  if (!ip.includes(":") || ip.startsWith("::ffff:")) return ip.replace(/^::ffff:/, "");
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** At most `max` uses per key in any `windowMs`, kept in memory (a restart forgets it, which is fine here). */
export function windowLimiter(max: number, windowMs: number) {
  const uses = new Map<string, number[]>();
  return {
    /** Milliseconds until `key` may be used again (0: now). */
    wait(key: string, now = Date.now()): number {
      const recent = (uses.get(key) ?? []).filter((t) => now - t < windowMs);
      return recent.length < max ? 0 : recent[recent.length - max] + windowMs - now;
    },
    take(key: string, now = Date.now()): boolean {
      const recent = (uses.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) {
        uses.set(key, recent);
        return false;
      }
      recent.push(now);
      uses.set(key, recent);
      if (uses.size > 10_000) for (const [k, v] of uses) if (v.every((t) => now - t >= windowMs)) uses.delete(k);
      return true;
    },
    /** Gives back the last use: it turned out not to count. */
    refund(key: string): void {
      uses.get(key)?.pop();
    },
  };
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function buildApp(deps: AppDeps) {
  const { db, config, matrix } = deps;
  const mailer = deps.mailer ?? new LogMailer();
  const isRude = createWordFilter(config.blockedWords);
  // Only proxies on our own network (Caddy, a Cloudflare tunnel) are trusted. The client's address
  // is the last one they add, so X-Forwarded-For values a client writes itself can't dodge IP limits.
  // Docker's gateway isn't one of them: some outside visitors' own connections come from there.
  const app = Fastify({
    // Request logs leave out query strings: they can hold personal choices, like Discover's filters.
    logger: deps.logger
      ? {
          serializers: {
            req: (req) => ({ method: req.method, url: req.url.split("?")[0], host: req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort }),
          },
        }
      : false,
    trustProxy: (ip: string) => isPrivateAddress(ip) && ip.replace(/^::ffff:/, "") !== config.dockerGateway,
  });

  const notifier = createNotifier({
    db,
    senders: deps.push ?? {},
    log: (e) => app.log.warn({ err: e }, "notification failed"),
    ...deps.pushTiming,
  });
  app.addHook("onClose", async () => notifier.close());
  app.decorate("notificationsSettled", () => notifier.settled());

  await app.register(cors, { origin: false });
  await app.register(jwt, { secret: config.jwtSecret, sign: { expiresIn: `${SIGN_IN_DAYS}d` } });
  // How many keys each limit remembers. With the default (5,000) requests from many addresses could push someone's out.
  // Set on each route: the plugin doesn't pass its own on to them. It has to come before the plugin.
  app.addHook("onRoute", (route) => {
    const limit = route.config?.rateLimit;
    if (limit) route.config = { ...route.config, rateLimit: { ...REMEMBERED, ...limit } };
  });
  await app.register(rateLimit, {
    global: false,
    keyGenerator: (req) => rateLimitKey(req.ip),
    // Same shape as our other errors; the apps show "try again later" for it.
    errorResponseBuilder: (_req, ctx) => ({ statusCode: ctx.statusCode, message: "try_later" }),
  });

  // Accept POSTs that declare JSON but send no body (common in HTTP clients) as `{}`.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, body === "" ? {} : JSON.parse(body as string));
    } catch (e) {
      (e as { statusCode?: number }).statusCode = 400;
      done(e as Error, undefined);
    }
  });

  // Plain HTML forms (the website's sign-up and the buttons on our own pages) post this.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 4096 }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      return reply.code(400).send({ error: "invalid_request", issues: err.issues.map((i) => i.message) });
    }
    // The other person deleted their account between the check and the write.
    if ((err as { code?: string }).code === "23503") return reply.code(404).send({ error: "not_found" });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? "server_error" : (err as Error).message });
  });

  /**
   * Rate-limit key for signed-in routes: the account, so people behind one router or mobile
   * carrier don't share a limit. The signature is checked here: the limit runs before the route's
   * own check, and a forged token naming someone else must not use up their limit. Nor may a token
   * that no longer works (from a lost phone, say).
   */
  async function perAccount(req: FastifyRequest): Promise<string> {
    // Read the way @fastify/jwt reads it ("bearer" in any case), or one spelling would skip the limit.
    const token = /^Bearer\s/i.test(req.headers.authorization ?? "") ? req.headers.authorization!.split(" ")[1] : undefined;
    if (token) {
      try {
        const payload = app.jwt.verify<{ sub: string; iat?: number }>(token);
        const who = await whose(payload);
        if (who) return `user:${who}`;
      } catch {
        // fall through to the IP
      }
    }
    return rateLimitKey(req.ip);
  }

  const known = new Map<string, { until: number; who: Promise<string | null> }>();
  /** signedIn, up to WHO_MS old. Only for counting: whether someone may do something is always asked anew. */
  function whose(token: { sub: string; iat?: number }): Promise<string | null> {
    const key = `${token.sub} ${token.iat}`;
    const before = known.get(key);
    if (before && before.until > Date.now()) return before.who;
    if (known.size >= REMEMBERED.cache) known.clear();
    const who = signedIn(token);
    known.set(key, { until: Date.now() + WHO_MS, who });
    who.catch(() => known.delete(key));
    return who;
  }

  // The apps' routes without a limit of their own share this one: far more than the apps ever ask for, but
  // nobody can keep the database busy for everyone else. Not /internal: all of the chat server's calls come from one address.
  const overall = app.createRateLimit({ ...REMEMBERED, max: REQUESTS_PER_MINUTE, timeWindow: "1 minute", keyGenerator: perAccount });
  app.addHook("onRequest", async (req, reply) => {
    if (!req.routeOptions.url?.startsWith("/v1/") || req.routeOptions.config.rateLimit) return;
    const asked = await overall(req);
    if (!asked.isAllowed && asked.isExceeded) return reply.code(429).header("retry-after", asked.ttlInSeconds).send({ error: "try_later" });
  });

  /** Whether a correctly signed token still counts: the account exists, isn't banned, and hasn't moved phones since. */
  const tokenWorks = async (token: { sub: string; iat?: number }) => (await signedIn(token)) !== null;

  /** Who that is (see `person` above), or null if the token doesn't count. */
  const signedIn = async (token: { sub: string; iat?: number }) => (await account(token))?.person ?? null;

  /** The same, and whether it's their first request today (see last_used in db.ts). */
  async function account(token: { sub: string; iat?: number }): Promise<{ person: string; newDay: boolean } | null> {
    const [user] = await db.query<{ email: string | null; banned: boolean; valid_after: number | null; new_day: boolean | null }>(
      `SELECT u.email, u.banned, extract(epoch FROM u.tokens_valid_after)::float AS valid_after, p.last_used < CURRENT_DATE AS new_day
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [token.sub],
    );
    if (!user || user.banned) return null;
    // Signed in before the account moved to another phone: the old phone may be lost or stolen.
    if (user.valid_after !== null && (token.iat ?? 0) < user.valid_after) return null;
    return { person: user.email ? leftHash(user.email) : token.sub, newDay: user.new_day === true };
  }

  async function authenticate(req: FastifyRequest, reply: FastifyReply) {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "unauthorized" });
    }
    const found = await account(req.user);
    if (!found) return reply.code(401).send({ error: "unauthorized" });
    req.person = found.person;
    req.uid = req.user.sub;
    // Not when a phone reports a new address for notifications: it does that by itself, without anyone using the app.
    if (found.newDay && req.routeOptions.url !== "/v1/me/notifications") {
      await db.query("UPDATE profiles SET last_used = CURRENT_DATE WHERE user_id = $1 AND last_used < CURRENT_DATE", [req.uid])
        .catch((e: unknown) => req.log.warn({ err: e }, "noting the day the app was used failed"));
    }
    notifier.active(req.uid);
  }

  /**
   * Runs one account's chat setup steps one after another (the API is a single process). Otherwise
   * two sign-ins setting up at the same moment could undo each other half way.
   */
  const chatSetups = new Map<string, Promise<unknown>>();
  async function inTurn<T>(uid: string, work: () => Promise<T>): Promise<T> {
    const before = chatSetups.get(uid) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(work);
    chatSetups.set(uid, mine);
    try {
      return await mine;
    } finally {
      if (chatSetups.get(uid) === mine) chatSetups.delete(uid);
    }
  }

  /**
   * Interests, matches and blocks between two people, one change at a time. Otherwise an accept could
   * land in the middle of a withdrawal or a block, and leave a match one of them had just turned down.
   */
  const pairTurn = <T>(a: string, b: string, work: () => Promise<T>) => inTurn(a < b ? `${a} ${b}` : `${b} ${a}`, work);

  /** Hidden name of `owner` is visible to `viewer` once both have shared (or the viewer's name is public). */
  function revealed(ownerHidden: boolean, ownerShared: boolean, viewerHidden: boolean, viewerShared: boolean): boolean {
    return !ownerHidden || (ownerShared && (viewerShared || !viewerHidden));
  }

  async function nameVisibleTo(owner: string, viewer: string): Promise<boolean> {
    const rows = await db.query<{ owner_hidden: boolean; viewer_hidden: boolean; owner_shared: boolean; viewer_shared: boolean }>(
      `SELECT
         (SELECT name_hidden FROM profiles WHERE user_id = $1) AS owner_hidden,
         COALESCE((SELECT name_hidden FROM profiles WHERE user_id = $2), false) AS viewer_hidden,
         EXISTS (SELECT 1 FROM name_shares WHERE user_id = $1 AND to_user = $2) AS owner_shared,
         EXISTS (SELECT 1 FROM name_shares WHERE user_id = $2 AND to_user = $1) AS viewer_shared,
         EXISTS (SELECT 1 FROM matches WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)) AS matched`,
      [owner, viewer],
    );
    const r = rows[0] as typeof rows[0] & { matched: boolean };
    if (!r.matched) return !r.owner_hidden;
    return revealed(r.owner_hidden, r.owner_shared, r.viewer_hidden, r.viewer_shared);
  }

  async function myProfile(uid: string): Promise<ProfileRow | null> {
    const rows = await db.query<ProfileRow>(`SELECT ${PROFILE_COLS} FROM profiles p WHERE p.user_id = $1`, [uid]);
    return rows[0] ?? null;
  }

  async function isBlockedEitherWay(a: string, b: string): Promise<boolean> {
    const rows = await db.query(
      "SELECT 1 FROM blocks WHERE (blocker = $1 AND blocked = $2) OR (blocker = $2 AND blocked = $1)",
      [a, b],
    );
    return rows.length > 0;
  }

  /** Whether the two can meet (see canMeet), or are matched already: changing what you look for doesn't end a chat. */
  async function mayMeet(a: string, b: string): Promise<boolean> {
    const rows = await db.query(
      `SELECT 1 FROM profiles a JOIN profiles b ON b.user_id = $2 WHERE a.user_id = $1
         AND (${canMeet("a", "b")} OR EXISTS (SELECT 1 FROM matches m WHERE m.user_a = LEAST(a.user_id, b.user_id) AND m.user_b = GREATEST(a.user_id, b.user_id)))`,
      [a, b],
    );
    return rows.length > 0;
  }

  async function isBanned(uid: string): Promise<boolean> {
    const rows = await db.query<{ banned: boolean }>("SELECT banned FROM users WHERE id = $1", [uid]);
    return rows.length === 0 || rows[0].banned;
  }

  /**
   * Ends the chat room of a match (both people are removed). Failure doesn't stop the unmatch: the
   * room is queued and the sweep below keeps trying until the homeserver no longer has it.
   */
  /**
   * With REVIEW_CONTACTS set, the store review account may only contact these accounts' emails: it
   * sees everyone Discover would show it, but its interests and reports about anyone else go nowhere.
   * Null when it isn't the review account or there is no limit.
   */
  async function reviewerLimit(uid: string): Promise<string[] | null> {
    if (!config.reviewEmail || !config.reviewContacts?.length) return null;
    const [u] = await db.query<{ email: string | null }>("SELECT email FROM users WHERE id = $1", [uid]);
    return u?.email === config.reviewEmail ? config.reviewContacts : null;
  }

  async function reviewerMayReach(uid: string, target: string): Promise<boolean> {
    const limit = await reviewerLimit(uid);
    if (!limit) return true;
    const [t] = await db.query<{ email: string | null }>("SELECT email FROM users WHERE id = $1", [target]);
    return limit.includes(t?.email ?? "");
  }

  /**
   * Whether `target` is one of our own test accounts or the store review account, which people don't
   * get to see (Discover leaves them out too), unless there is already something between the two:
   * such an account may contact someone, who then has to be able to answer.
   */
  async function outOfSight(viewer: string, target: string): Promise<boolean> {
    const own = [...(config.hiddenEmails ?? []), ...(config.reviewEmail ? [config.reviewEmail] : [])];
    if (own.length === 0 || viewer === target) return false;
    const rows = await db.query(
      `SELECT 1 FROM users t WHERE t.id = $2 AND t.email = ANY($3)
         AND NOT EXISTS (SELECT 1 FROM users v WHERE v.id = $1 AND v.email = ANY($3))
         AND NOT EXISTS (SELECT 1 FROM interests i WHERE (i.from_user = $1 AND i.to_user = $2) OR (i.from_user = $2 AND i.to_user = $1))
         AND NOT EXISTS (SELECT 1 FROM matches m WHERE (m.user_a = $1 AND m.user_b = $2) OR (m.user_a = $2 AND m.user_b = $1))
         AND NOT EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = $1 AND f.target_id = $2)`,
      [viewer, target, own],
    );
    return rows.length > 0;
  }

  /**
   * Whether profile `p` isn't shown to anyone new: they're taking a break, or haven't used the app for a while.
   * Our own test accounts (`$own`, their emails) are never away: the store reviewers need them.
   */
  const neverAway = [...(config.hiddenEmails ?? []), ...(config.reviewContacts ?? []), ...(config.reviewEmail ? [config.reviewEmail] : [])];
  const away = (p: string, own: string) => `(${p}.paused OR (${p}.last_used < CURRENT_DATE - ${AWAY_DAYS}
    AND NOT EXISTS (SELECT 1 FROM users o WHERE o.id = ${p}.user_id AND o.email = ANY(${own}::text[]))))`;

  /**
   * Whether `target` isn't there for `viewer`: they're away (see above), or one of the two only wants
   * verified people and the other isn't. Only while there's nothing between the two yet. Someone they're matched with, or who has or gets their interest, still sees them.
   * So does someone who just declined them, for as long as that can be undone.
   */
  async function keptApart(viewer: string, target: string): Promise<boolean> {
    if (viewer === target) return false;
    const rows = await db.query(
      `SELECT 1 FROM profiles t LEFT JOIN profiles v ON v.user_id = $1
       WHERE t.user_id = $2 AND (${away("t", "$3")} OR (t.checked_only AND v.id_checked_at IS NULL) OR (v.checked_only AND t.id_checked_at IS NULL))
         AND NOT EXISTS (SELECT 1 FROM interests i WHERE (i.status = 'pending' AND i.from_user = $1 AND i.to_user = $2)
           OR (i.from_user = $2 AND i.to_user = $1 AND (i.status = 'pending' OR (i.status = 'declined' AND i.declined_at > now() - interval '5 minutes'))))
         AND NOT EXISTS (SELECT 1 FROM matches m WHERE (m.user_a = $1 AND m.user_b = $2) OR (m.user_a = $2 AND m.user_b = $1))`,
      [viewer, target, neverAway],
    );
    return rows.length > 0;
  }

  /**
   * Ends every chat room the two share, not only the one recorded on the match: a room opened
   * before the chat was recorded (or a second one) must not outlive an unmatch or block. Queued
   * first, so it's retried until it works even if the homeserver is down right now.
   */
  async function endSharedRooms(a: string, b: string, recorded: string | null) {
    await endRoom(recorded);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    await db.query(
      `INSERT INTO pair_cleanups (user_a, user_b, tries, next_at) VALUES ($1, $2, 1, now() + interval '2 minutes')
       ON CONFLICT (user_a, user_b) DO UPDATE SET next_at = EXCLUDED.next_at`,
      [lo, hi],
    );
    // Stays queued for one more look: a join that was under way just now may only show up after this.
    try {
      await endPairRooms(lo, hi);
    } catch (e) {
      app.log.warn({ err: e }, "ending shared chat rooms failed; will retry");
    }
  }

  /**
   * Ends the rooms both people are still in. Two lookups however many rooms either has: someone
   * who left can't be reached there, and someone only invited can't join any more (the match gate
   * asks again at the join). Does nothing if they've matched again since.
   */
  async function endPairRooms(lo: string, hi: string) {
    if ((await db.query("SELECT 1 FROM matches WHERE user_a = $1 AND user_b = $2", [lo, hi])).length === 0) {
      const mine = new Set(await matrix.joinedRooms(matrixUserId(lo, config.matrix.serverName)));
      const shared = (await matrix.joinedRooms(matrixUserId(hi, config.matrix.serverName))).filter((r) => mine.has(r));
      for (const room of shared) await endRoom(room);
    }
  }

  async function sweepPairCleanups() {
    const due = await db.query<{ user_a: string; user_b: string; tries: number }>(
      "SELECT user_a, user_b, tries FROM pair_cleanups WHERE next_at <= now() ORDER BY next_at LIMIT 20",
    );
    for (const { user_a, user_b, tries } of due) {
      try {
        await endPairRooms(user_a, user_b);
        await db.query("DELETE FROM pair_cleanups WHERE user_a = $1 AND user_b = $2 AND next_at <= now()", [user_a, user_b]);
      } catch (e) {
        app.log.warn({ err: e }, "ending shared chat rooms failed; will retry");
        await db.query(
          "UPDATE pair_cleanups SET tries = tries + 1, next_at = now() + make_interval(mins => $3) WHERE user_a = $1 AND user_b = $2",
          [user_a, user_b, Math.min(24 * 60, 2 ** Math.min(tries, 11))],
        );
      }
    }
  }

  async function endRoom(roomId: string | null) {
    if (!roomId) return;
    await db.query(
      `INSERT INTO room_deletions (room_id, tries, next_at) VALUES ($1, 1, now() + interval '2 minutes')
       ON CONFLICT (room_id) DO UPDATE SET next_at = EXCLUDED.next_at`,
      [roomId],
    );
    try {
      await matrix.deleteRoom(roomId);
    } catch (e) {
      app.log.warn({ err: e, roomId }, "matrix room delete failed; will retry");
    }
  }

  /**
   * Checks queued room deletions. Synapse deletes rooms in the background, so a room only leaves
   * the queue once its state can no longer be read; until then the delete is asked for again,
   * waiting longer each time (up to a day).
   */
  async function sweepRoomDeletions() {
    await sweepQueuedRooms();
    await sweepPairCleanups();
    await forgetEndedMatches();
    await db.query("DELETE FROM left_people WHERE left_at <= now() - make_interval(days => $1)", [LEFT_DAYS]);
    await db.query("DELETE FROM withdrawn_interests WHERE withdrawn_at <= now() - make_interval(days => $1)", [ENDED_MATCH_DAYS]);
  }

  /** Leaves out what an account deletion is taking away right now: waiting for it could hold up both. */
  const forgetEndedMatches = () => db.query(
    `DELETE FROM ended_matches WHERE (user_a, user_b) IN (
       SELECT user_a, user_b FROM ended_matches WHERE ended_at <= now() - make_interval(days => $1) FOR UPDATE SKIP LOCKED)`,
    [ENDED_MATCH_DAYS],
  );

  async function sweepQueuedRooms() {
    const due = await db.query<{ room_id: string; tries: number }>(
      "SELECT room_id, tries FROM room_deletions WHERE next_at <= now() ORDER BY next_at LIMIT 20",
    );
    for (const { room_id, tries } of due) {
      try {
        if ((await matrix.roomState(room_id)) === null) {
          await db.query("DELETE FROM room_deletions WHERE room_id = $1", [room_id]);
          continue;
        }
        await matrix.deleteRoom(room_id);
      } catch (e) {
        app.log.warn({ err: e, roomId: room_id, tries }, "queued room delete failed");
      }
      const waitMinutes = Math.min(24 * 60, 2 ** Math.min(tries, 11));
      await db.query(
        `UPDATE room_deletions SET tries = tries + 1, next_at = now() + make_interval(mins => $2) WHERE room_id = $1`,
        [room_id, waitMinutes],
      );
      if (tries === 10) app.log.error({ roomId: room_id }, "a match's chat room still exists after 10 delete attempts");
    }
  }
  const idChecks = createIdChecks({
    db, config, mailer, matrix, inTurn, checker: deps.idChecker, recognised: meetAgain, leftHash: (email) => leftHash(email),
    inbox: async (uid) => {
      const [u] = await db.query<{ email: string | null }>("SELECT email FROM users WHERE id = $1", [uid]);
      return u?.email ? createHmac("sha256", config.otpPepper).update(`id-checks:${codeKey(u.email)}`).digest("hex") : null;
    },
    warn: (e, message) => app.log.warn(e === undefined ? {} : { err: e }, message),
    alarm: (message) => app.log.error(message),
  });
  app.decorate("sweepIdChecks", idChecks.sweep);
  let sweepingIdChecks = false;
  let sweeping = false;
  /** Addresses of phones whose sign-in has run out. They get nothing any more; this forgets them too. */
  const forgetOldPhones = () => db.query("DELETE FROM push_devices WHERE signed_in_at < now() - make_interval(days => $1)", [SIGN_IN_DAYS]);
  const forgetOldFeedback = () => db.query("DELETE FROM feedback WHERE done_at < now() - make_interval(days => $1)", [FEEDBACK_DAYS]);
  const sweepTimer = setInterval(() => {
    forgetOldPhones().catch((e) => app.log.warn({ err: e }, "old phones sweep failed"));
    forgetOldFeedback().catch((e) => app.log.warn({ err: e }, "old feedback sweep failed"));
    if (!sweepingIdChecks) {
      sweepingIdChecks = true;
      idChecks.sweep().catch((e) => app.log.warn({ err: e }, "ID check sweep failed")).finally(() => (sweepingIdChecks = false));
    }
    if (sweeping) return;
    sweeping = true;
    sweepRoomDeletions()
      .catch((e) => app.log.warn({ err: e }, "room deletion sweep failed"))
      .finally(() => (sweeping = false));
  }, 60_000);
  sweepTimer.unref();
  app.addHook("onClose", async () => clearInterval(sweepTimer));
  app.decorate("sweepRoomDeletions", sweepRoomDeletions);
  app.decorate("forgetOldFeedback", forgetOldFeedback);

  /** `a` is the one who said yes just now. */
  async function createMatch(a: string, b: string): Promise<string> {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const rows = await db.query<{ id: string }>(
      `INSERT INTO matches (user_a, user_b) VALUES ($1, $2)
       ON CONFLICT (user_a, user_b) DO UPDATE SET user_a = EXCLUDED.user_a RETURNING id`,
      [lo, hi],
    );
    // Now it's a yes both ways: an earlier no, or a "Not for me" by the one who just said yes, doesn't come back.
    await db.query(
      // Nor does what was asked with an interest that was declined.
      `UPDATE interests SET status = 'accepted', declined_at = NULL, question = CASE WHEN status = 'declined' THEN NULL ELSE question END
       WHERE ((from_user = $1 AND to_user = $2) OR (from_user = $2 AND to_user = $1)) AND status <> 'accepted'`,
      [a, b],
    );
    await db.query("DELETE FROM hides WHERE user_id = $1 AND target_id = $2", [a, b]);
    // Whoever has a public name has shown it to this match already: record that as shared, so
    // hiding it later doesn't take it back (see PUT /v1/me/profile).
    await db.query(
      `INSERT INTO name_shares (user_id, to_user)
       SELECT p.user_id, CASE WHEN p.user_id = $1 THEN $2::uuid ELSE $1::uuid END
       FROM profiles p WHERE p.user_id IN ($1, $2) AND NOT p.name_hidden
       ON CONFLICT DO NOTHING`,
      [lo, hi],
    );
    return rows[0].id;
  }

  /**
   * Ends the match between two people if `only` (about `m`) holds, and notes the pair for reports (see
   * ended_matches). One statement, so there's no moment when a report finds neither. The accounts are
   * locked before the match, as when one of them is deleted: the other way round, the two could wait
   * for each other.
   */
  const endMatch = (a: string, b: string, only = "true", params: unknown[] = []) => db.query<{ room_id: string | null }>(
    `WITH held AS MATERIALIZED (
       SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR KEY SHARE
     ), ended AS (
       DELETE FROM matches m
       WHERE (SELECT count(*) FROM held) = 2 AND m.user_a = LEAST($1::uuid, $2::uuid) AND m.user_b = GREATEST($1::uuid, $2::uuid) AND ${only}
       RETURNING user_a, user_b, room_id
     ), noted AS (
       INSERT INTO ended_matches (user_a, user_b) SELECT user_a, user_b FROM ended
       ON CONFLICT (user_a, user_b) DO UPDATE SET ended_at = EXCLUDED.ended_at
     )
     SELECT room_id FROM ended`,
    [a, b, ...params],
  );

  // Also asks the database, because without it nothing works. Anyone may call this, so one question
  // serves everyone for some seconds.
  let database: Promise<boolean> | null = null;
  const databaseAnswers = () =>
    (database ??= new Promise<boolean>((resolve) => {
      setTimeout(() => (database = null), 5000).unref();
      setTimeout(() => resolve(false), 3000).unref();
      db.query("SELECT 1").then(() => resolve(true), () => resolve(false));
    }));
  app.get("/health", async (_req, reply) => ((await databaseAnswers()) ? { ok: true } : reply.code(503).send({ ok: false })));

  registerAdmin(app, { db, config, mailer, matrix, inTurn, leftHash: (email) => leftHash(email), idChecks });

  /** For an UPDATE of `reports r`: opens the report again if [what] holds. */
  const reopenIf = (what: string) => `status = CASE WHEN ${what} THEN 'open' ELSE r.status END, closed_gone = r.closed_gone AND NOT ${what},
         closed_at = CASE WHEN ${what} THEN NULL ELSE r.closed_at END, closed_by = CASE WHEN ${what} THEN NULL ELSE r.closed_by END`;
  /** About a report that opened again. */
  function tellModerators() {
    const log = (e: unknown) => app.log.error({ err: e }, "telling the moderators about a reopened report failed");
    void notifyModerators({ db, config, mailer, log }).catch(log);
  }

  // ---- Auth ---------------------------------------------------------------

  /**
   * Refuses a sign-in step because of a per-address limit. Says when to try again, unless this
   * address keeps getting refused, which looks like abuse rather than a person.
   */
  async function refuse(reply: FastifyReply, email: string, error: string, retryAfterSeconds: number) {
    await db.query("INSERT INTO email_code_events (email, kind) VALUES ($1, 'refused')", [email]);
    const [r] = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM email_code_events WHERE email = $1 AND kind = 'refused' AND at > now() - interval '1 hour'",
      [email],
    );
    if (r.n > OTP_REFUSALS_BEFORE_SILENT) return reply.code(429).send({ error: "try_later" });
    const retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
    return reply.code(429).header("retry-after", String(retryAfter)).send({ error, retryAfter });
  }

  // What one IP address has used of an email address's hourly limits.
  const sendsByIp = windowLimiter(OTP_SENDS_PER_HOUR_PER_IP, 60 * 60_000);
  const failsByIp = windowLimiter(OTP_FAILS_PER_HOUR_PER_IP, 60 * 60_000);

  /** Not counted as a refusal of the address itself: that would let one IP silence it for its owner. */
  function refuseIp(reply: FastifyReply, error: string, waitMs: number) {
    const retryAfter = Math.max(1, Math.ceil(waitMs / 1000));
    return reply.code(429).header("retry-after", String(retryAfter)).send({ error, retryAfter });
  }

  /**
   * This clock hour's ceiling for emails past the global limit (see OTP_MEMBER_SENDS_SPREAD). They
   * are counted by the same clock hour: with a sliding one, places under the ceiling would free up
   * one at a time, which is what the spread is there to prevent.
   */
  function memberSendCeiling(hour: number): number {
    const n = createHmac("sha256", config.otpPepper).update(`member-send-ceiling:${hour}`).digest().readUInt32BE(0);
    return OTP_MEMBER_SENDS_PER_HOUR_OVER_LIMIT - (n % OTP_MEMBER_SENDS_SPREAD);
  }

  // Test accounts and the store reviewer's account sign in without reading an inbox, so they are
  // only ever that exact address: a code for one must not open another account of the same inbox.
  const exactOnly = [...config.testEmails, ...(config.reviewEmail ? [config.reviewEmail] : [])];
  /** Whose code and limits these are: the inbox's, so other spellings of an address don't get their own. */
  const codeKey = (email: string) => (exactOnly.includes(email) ? `only:${email}` : inboxKey(email));
  const cursors = cursorBox(config.otpPepper);
  /** What stays of a deleted account's address on blocks and reports about it (see left_blocks in db.ts), and whose limits these are. */
  const leftHash = (email: string) => createHmac("sha256", config.otpPepper).update(`left:${codeKey(email)}`).digest("hex");

  // Sign-in: a one-time code sent by email.
  app.post(
    "/v1/auth/email/request",
    { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      const { email: raw } = z.object({ email: z.string().max(320) }).parse(req.body);
      const email = normalizeEmail(raw);
      if (!email) return reply.code(400).send({ error: "invalid_email" });
      const inbox = codeKey(email);
      const isReview = config.reviewEmail !== null && config.reviewCode !== null && email === config.reviewEmail;
      const isTest = config.devOtp || config.testEmails.includes(email);
      const ipAndEmail = `${rateLimitKey(req.ip)}|${inbox}`;
      let overCap = false;
      let deliver = true;
      // Housekeeping: expired codes and old counters aren't kept.
      await db.query("DELETE FROM email_codes WHERE expires_at < now() - interval '1 hour'");
      await db.query("DELETE FROM email_code_events WHERE at < now() - interval '1 day'");
      if (!isTest) {
        const clockHour = Math.floor(Date.now() / 3_600_000);
        const [c] = await db.query<{
          hour: number; fails: number; global: number; over_cap: number; last_sent_age: number | null; oldest_sent_age: number | null; oldest_fail_age: number | null;
        }>(
          `SELECT
             count(*) FILTER (WHERE email = $1 AND kind IN ('sent', 'suppressed', 'sent_over_cap'))::int AS hour,
             count(*) FILTER (WHERE email = $1 AND kind = 'failed')::int AS fails,
             count(*) FILTER (WHERE kind = 'sent' AND email NOT LIKE 'admin:%')::int AS global,
             count(*) FILTER (WHERE kind = 'sent_over_cap' AND at >= to_timestamp($2))::int AS over_cap,
             extract(epoch FROM now() - max(at) FILTER (WHERE email = $1 AND kind IN ('sent', 'suppressed', 'sent_over_cap')))::float AS last_sent_age,
             extract(epoch FROM now() - min(at) FILTER (WHERE email = $1 AND kind IN ('sent', 'suppressed', 'sent_over_cap')))::float AS oldest_sent_age,
             extract(epoch FROM now() - min(at) FILTER (WHERE email = $1 AND kind = 'failed'))::float AS oldest_fail_age
           FROM email_code_events WHERE at > now() - interval '1 hour'`,
          [inbox, clockHour * 3600],
        );
        // Our own mail limit for new sign-ups. Past it, every address gets the same answer (so the
        // answer never tells anyone whether an address has an account), but only people who
        // already have one get an email: a flood of made-up addresses can't lock them out.
        if (c.global >= OTP_SENDS_PER_HOUR_GLOBAL) {
          overCap = true;
          deliver =
            (await db.query("SELECT 1 FROM users WHERE email = $1 OR email_key = $2", [email, inbox])).length > 0 &&
            // Not an exact number: with one, someone holding many accounts could fill it to the last
            // place and tell from their own inbox whether another address used that place.
            c.over_cap < memberSendCeiling(clockHour);
        }
        // This visitor's own limit first: past it, nothing here depends on what others did with the address.
        const ipWait = sendsByIp.wait(ipAndEmail);
        if (ipWait > 0) return refuseIp(reply, "too_many_requests", ipWait);
        if (c.fails >= OTP_FAILS_PER_HOUR) return refuse(reply, inbox, "too_many_attempts", 3600 - (c.oldest_fail_age ?? 0));
        if (c.hour >= OTP_SENDS_PER_HOUR) return refuse(reply, inbox, "too_many_requests", 3600 - (c.oldest_sent_age ?? 0));
        if (c.last_sent_age !== null && c.last_sent_age < 30) return refuse(reply, inbox, "too_many_requests", 30 - c.last_sent_age);
      }
      const code = isReview ? config.reviewCode! : String(randomInt(0, 1_000_000)).padStart(6, "0");
      const codeHash = hashOtp(config.otpPepper, `email:${inbox}`, code);
      // The 30-second wait, made atomic: two requests at once can't both get through the checks
      // above and send two codes.
      const issued = await db.query(
        `INSERT INTO email_codes (email, code_hash, expires_at, attempts)
         VALUES ($1, $2, now() + interval '${OTP_TTL_MINUTES} minutes', 0)
         ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0
         ${isTest ? "" : `WHERE email_codes.expires_at < now() + interval '${OTP_TTL_MINUTES * 60 - 30} seconds'`}
         RETURNING 1`,
        [inbox, codeHash],
      );
      if (issued.length === 0) return refuse(reply, inbox, "too_many_requests", 30);
      // Recorded only once this request has won the upsert, so a request that lost the race (and
      // sent nothing) doesn't count against the address's hourly limit or the global mail limit.
      // Past the mail limit every request counts against its own address's limits (so the limits
      // don't tell anyone which addresses have accounts) and none against the mail limit: if
      // emails to existing accounts still counted, the limit would stay full for longer after
      // probing an address that has one, and a later probe could tell. The emails that do go out
      // are counted on their own ('sent_over_cap'), against a ceiling nobody can see.
      let event: { kind: string; at: string } | undefined;
      if (!isTest) {
        [event] = await db.query<{ kind: string; at: string }>(
          "INSERT INTO email_code_events (email, kind) VALUES ($1, $2) RETURNING kind, at::text AS at",
          [inbox, !overCap ? "sent" : deliver ? "sent_over_cap" : "suppressed"],
        );
        sendsByIp.take(ipAndEmail);
      }
      if (isTest) return { sent: true, devCode: code };
      if (isReview) return { sent: true }; // the reviewer already has the code from the store listing
      if (overCap) {
        // Sent in the background: waiting for the mail server only for some addresses would show
        // which ones have accounts.
        // The email is made either way, so both take the same time.
        const message = signInEmail(code, OTP_TTL_MINUTES, config.siteUrl);
        if (deliver) {
          mailer.send(email, message.subject, message.text, message.html).catch((e) => app.log.error({ err: e }, "sending sign-in email failed"));
        }
        return { sent: true };
      }
      try {
        const message = signInEmail(code, OTP_TTL_MINUTES, config.siteUrl);
        await mailer.send(email, message.subject, message.text, message.html);
      } catch (e) {
        app.log.error({ err: e }, "sending sign-in email failed");
        // Nothing went out: the request doesn't count against the limits or start the 30-second
        // wait, so the person can try again at once. (The new code replaced the old one, though.)
        // Only this request's own code: a send that took over 30 seconds to fail mustn't expire a
        // newer code that a retry meanwhile sent.
        if (event) {
          sendsByIp.refund(ipAndEmail);
          await db.query("DELETE FROM email_code_events WHERE email = $1 AND kind = $2 AND at = $3::timestamptz", [inbox, event.kind, event.at]);
        }
        await db.query("UPDATE email_codes SET expires_at = now() - interval '1 second' WHERE email = $1 AND code_hash = $2", [inbox, codeHash]);
        return reply.code(502).send({ error: "email_failed" });
      }
      return { sent: true };
    },
  );

  app.post(
    "/v1/auth/email/verify",
    { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      const body = z.object({ email: z.string().max(320), code: z.string().regex(/^\d{6}$/) }).parse(req.body);
      const email = normalizeEmail(body.email);
      if (!email) return reply.code(400).send({ error: "invalid_email" });
      const inbox = codeKey(email);
      const isTest = config.devOtp || config.testEmails.includes(email);
      const ipAndEmail = `${rateLimitKey(req.ip)}|${inbox}`;
      if (!isTest) {
        const [f] = await db.query<{ fails: number; oldest_fail_age: number | null }>(
          `SELECT count(*)::int AS fails, extract(epoch FROM now() - min(at))::float AS oldest_fail_age
           FROM email_code_events WHERE email = $1 AND kind = 'failed' AND at > now() - interval '1 hour'`,
          [inbox],
        );
        const ipWait = failsByIp.wait(ipAndEmail);
        if (ipWait > 0) return refuseIp(reply, "too_many_attempts", ipWait);
        if (f.fails >= OTP_FAILS_PER_HOUR) return refuse(reply, inbox, "too_many_attempts", 3600 - (f.oldest_fail_age ?? 0));
        // Counted before anything is awaited, so parallel guesses can't all slip in under the limit.
        // Given back below if it wasn't a wrong code.
        if (!failsByIp.take(ipAndEmail)) return refuseIp(reply, "too_many_attempts", failsByIp.wait(ipAndEmail));
      }
      // The attempt is counted before comparing, in one statement, so parallel guesses can't
      // all slip in under the limit.
      const rows = await db.query<{ code_hash: string }>(
        `UPDATE email_codes SET attempts = attempts + 1
         WHERE email = $1 AND attempts < $2 AND expires_at > now() RETURNING code_hash`,
        [inbox, OTP_MAX_ATTEMPTS],
      );
      const expected = hashOtp(config.otpPepper, `email:${inbox}`, body.code);
      if (rows.length === 0) {
        // No usable code. Why is only said to someone who has the code that was sent, so the app can
        // offer a new one. For anyone else it's a wrong guess like any other: otherwise asking again
        // and again would show when somebody is signing in.
        const [state] = await db.query<{ code_hash: string; used_up: boolean; expired: boolean }>(
          "SELECT code_hash, attempts >= $2 AS used_up, expires_at <= now() AS expired FROM email_codes WHERE email = $1",
          [inbox, OTP_MAX_ATTEMPTS],
        );
        if (!state || !safeEqual(state.code_hash, expected)) return reply.code(401).send({ error: "invalid_code" });
        if (!isTest) failsByIp.refund(ipAndEmail);
        return reply.code(401).send({ error: state.expired ? "code_expired" : state.used_up ? "code_used_up" : "invalid_code" });
      }
      if (!safeEqual(rows[0].code_hash, expected)) {
        if (!isTest) await db.query("INSERT INTO email_code_events (email, kind) VALUES ($1, 'failed')", [inbox]);
        return reply.code(401).send({ error: "invalid_code" });
      }
      if (!isTest) failsByIp.refund(ipAndEmail);
      // Single use, even if two correct requests race.
      const used = await db.query("DELETE FROM email_codes WHERE email = $1 AND code_hash = $2 RETURNING 1", [inbox, expected]);
      if (used.length === 0) return reply.code(401).send({ error: "invalid_code" });
      let users = await db.query<{ id: string; banned: boolean }>(
        `SELECT id, banned FROM users WHERE email = $1 OR (email_key = $2 AND email <> ALL($3::text[]))
         ORDER BY banned DESC, (email = $1) DESC, created_at LIMIT 1`,
        [email, inbox, exactOnly],
      );
      if (users.length === 0) {
        // Only now, to someone who has shown the inbox is theirs: saying it any earlier would tell
        // anyone whether an address from another provider has an account.
        if (!isTest && email !== config.reviewEmail && !acceptsProvider(email, config.emailProviders)) {
          return reply.code(403).send({ error: "email_provider_not_accepted" });
        }
        // Someone who deleted their account and comes back meets the blocks and reports they left behind
        // (not listed to the blocker: that would tell them who came back, and which account is theirs now),
        // and has the card that came with them. If another account has that card by now, it's the same
        // person's: then it meets them as well (see meetAgain).
        const signUp = () => db.query<{ id: string; banned: boolean; reopened: boolean; has_card: boolean }>(
          `WITH u AS (
             INSERT INTO users (email, email_key, card_hash)
             SELECT $1, $2, max(left_card) FROM (
               SELECT left_card FROM left_blocks WHERE left_hash = $3 UNION ALL SELECT left_card FROM reports WHERE left_hash = $3
               UNION ALL SELECT left_card FROM left_people WHERE left_hash = $3 AND left_at > now() - make_interval(days => $4)
             ) AS known WHERE NOT EXISTS (SELECT 1 FROM users h WHERE h.card_hash = known.left_card)
             ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id, banned, card_hash IS NOT NULL AS has_card
           ), back AS (
             SELECT blocker, created_at FROM left_blocks WHERE left_hash = $3
           ), gone AS (
             DELETE FROM left_blocks l WHERE l.left_hash = $3 AND NOT EXISTS (SELECT 1 FROM users h WHERE h.card_hash = l.left_card)
           ), blocked AS (
             INSERT INTO blocks (blocker, blocked, listed, created_at)
             SELECT back.blocker, u.id, false, back.created_at FROM back CROSS JOIN u ON CONFLICT DO NOTHING
           ), reported AS (
             UPDATE reports r SET reported = u.id, left_hash = NULL, left_card = NULL, returned_at = now(), ${reopenIf("was.reopen")}
             FROM u CROSS JOIN (SELECT id, closed_gone AS reopen FROM reports WHERE left_hash = $3) was
             WHERE was.id = r.id AND NOT EXISTS (SELECT 1 FROM users h WHERE h.card_hash = r.left_card) RETURNING was.reopen
           ), met AS (
             SELECT l.user_id, bool_or(l.declined) AS declined, max(l.hidden_at) AS hidden_at FROM left_people l JOIN users x ON x.id = l.user_id
             WHERE l.left_hash = $3 AND l.left_at > now() - make_interval(days => $4) GROUP BY l.user_id
           ), declined AS (
             INSERT INTO interests (from_user, to_user, status) SELECT u.id, met.user_id, 'declined' FROM met CROSS JOIN u WHERE met.declined ON CONFLICT DO NOTHING
           ), hidden AS (
             INSERT INTO hides (user_id, target_id, created_at) SELECT met.user_id, u.id, met.hidden_at FROM met CROSS JOIN u WHERE met.hidden_at IS NOT NULL ON CONFLICT DO NOTHING
           ), noted AS (
             -- From here on the new account has the answers, and they may change.
             UPDATE left_people SET back_as = u.id, declined = false, hidden_at = NULL FROM u WHERE left_hash = $3
           )
           SELECT id, banned, has_card, EXISTS (SELECT 1 FROM reported WHERE reopen) AS reopened FROM u`,
          [email, inbox, leftHash(email), LEFT_DAYS],
        );
        // The card can go to another account at this very moment. The error isn't logged: it has the hash.
        const back = await signUp().catch((e: { code?: string }) => {
          if (e.code !== "23505") throw e;
          return signUp();
        });
        users = back;
        if (back[0]!.reopened) tellModerators();
        // The card came back with them: whoever blocked it on another account of theirs is kept apart from the first moment.
        if (back[0]!.has_card) await meetAgain().catch((e: unknown) => app.log.warn({ err: e }, "blocks by ID card failed; the sweep will do them"));
      }
      const user = users[0];
      if (user.banned) return reply.code(403).send({ error: "banned" });
      const token = app.jwt.sign({ sub: user.id });
      return { token, userId: user.id, hasProfile: (await myProfile(user.id)) !== null };
    },
  );

  // Public pages the stores link to. They only mention ID checks where there are any.
  const idChecksBy = deps.idChecker?.by;
  app.get("/privacy", async (_req, reply) => reply.type("text/html; charset=utf-8").send(privacyPage(config.contactEmail, config.siteUrl, idChecksBy, deps.idChecker?.notice)));
  app.get("/terms", async (_req, reply) => reply.type("text/html; charset=utf-8").send(termsPage(config.contactEmail, config.siteUrl, idChecksBy)));
  app.get("/delete-account", async (_req, reply) =>
    reply.type("text/html; charset=utf-8").send(deleteAccountPage(config.contactEmail, config.siteUrl, idChecksBy)),
  );

  // ---- Me -----------------------------------------------------------------

  app.get("/v1/me", { preHandler: authenticate }, async (req) => {
    const p = await myProfile(req.uid);
    const [user] = await db.query<{ terms_version: string | null }>("SELECT terms_version FROM users WHERE id = $1", [req.uid]);
    return {
      userId: req.uid,
      profile: p ? ownProfile(p) : null,
      matrixUserId: matrixUserId(req.uid, config.matrix.serverName),
      // False sends the apps to their "agree to the terms" screen. Not enforced here: apps from
      // before that screen can't agree, and must keep working.
      termsAccepted: user?.terms_version === TERMS_VERSION,
      // The platforms this server can send notifications to. The apps only offer them if theirs is here.
      notifications: Object.keys(deps.push ?? {}),
      // Who does the ID check, with which card, and what to agree to before one. Null: not offered here.
      // The apps only suggest one while there are checks `left` this month.
      idCheck: idChecks.offer && { ...idChecks.offer, left: await idChecks.left() },
    };
  });

  /**
   * This phone wants notifications, at this address (Apple's device token, or Google's installation
   * ID). The apps ask first, and say it again at every start: addresses change. One per sign-in, and
   * whoever signed in last on a phone is the only one it's for.
   */
  const phoneAddress = z.discriminatedUnion("platform", [
    z.object({ platform: z.literal("ios"), address: z.string().regex(/^[0-9a-fA-F]{64,200}$/).toLowerCase() }),
    z.object({ platform: z.literal("android"), address: z.string().regex(/^[\w-]{16,200}$/) }),
  ]);
  const MAX_PHONES = 5;
  app.put(
    "/v1/me/notifications",
    { preHandler: authenticate, config: { rateLimit: { max: 60, timeWindow: "1 hour", keyGenerator: perAccount } } },
    (req, reply) => inTurn(req.uid, async () => {
      const { platform, address } = phoneAddress.parse(req.body);
      if (!(await tokenWorks(req.user))) return reply.code(401).send({ error: "unauthorized" });
      const signedInAt = req.user.iat ?? 0;
      await db.query("DELETE FROM push_devices WHERE user_id = $1 AND signed_in_at = to_timestamp($2::float8)", [req.uid, signedInAt]);
      await db.query(
        `INSERT INTO push_devices (user_id, platform, address, signed_in_at) VALUES ($1, $2, $3, to_timestamp($4::float8))
         ON CONFLICT (platform, address) DO UPDATE
           SET user_id = EXCLUDED.user_id, signed_in_at = EXCLUDED.signed_in_at, told_at = now()`,
        [req.uid, platform, address, signedInAt],
      );
      // Every one of them costs a request each time something happens, so not without an end.
      await db.query(
        `DELETE FROM push_devices WHERE user_id = $1 AND (platform, address) NOT IN (
           SELECT platform, address FROM push_devices WHERE user_id = $1 ORDER BY told_at DESC, signed_in_at DESC LIMIT $2)`,
        [req.uid, MAX_PHONES],
      );
      return { on: true };
    }),
  );

  /**
   * Turned off on this phone, or signed out of it. Needs no sign-in: the app may only get through
   * after it has forgotten its own. Only the phone itself knows its address, and all this can do is
   * stop notifications to it. In the body, so the address stays out of the request logs.
   */
  app.post("/v1/notifications/off", { config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (req) => {
    const { platform, address } = phoneAddress.parse(req.body);
    await db.query("DELETE FROM push_devices WHERE platform = $1 AND address = $2", [platform, address]);
    return { on: false };
  });

  /** "I agree" to the current terms of use. */
  app.post("/v1/me/terms", { preHandler: authenticate }, async (req) => {
    await db.query(
      "UPDATE users SET terms_version = $2, terms_accepted_at = now() WHERE id = $1 AND terms_version IS DISTINCT FROM $2",
      [req.uid, TERMS_VERSION],
    );
    return { termsAccepted: true };
  });

  // Limited: a save can put someone among other people (friends or not), and on top in Discover.
  app.put("/v1/me/profile", { preHandler: authenticate, config: { rateLimit: { max: 60, timeWindow: "1 hour", keyGenerator: perAccount } } }, async (req, reply) => {
    const p = profileInput.parse(req.body);
    // Letters of other scripts are dropped, and rude text is saved as something silly instead. Only
    // text that changed is checked: the apps send the whole profile with every save, and a word
    // blocked later must not rewrite older text.
    const saved = await myProfile(req.uid);
    const swap = (text: string, before: string | undefined, standIn: string) => {
      if (text === before) return text;
      const english = englishLetters(text);
      return isRude(english) ? standIn : english;
    };
    if (saved?.id_checked) {
      // With the badge it's any part of the full name, which was on their card: so never swapped either.
      if (p.displayName !== saved.display_name && !nameFits(p.displayName, saved.full_name ?? saved.display_name)) {
        return reply.code(400).send({ error: "name_not_in_full_name" });
      }
    } else p.displayName = swap(p.displayName, saved?.display_name, STAND_INS.name[randomInt(STAND_INS.name.length)]!);
    if (!p.displayName) return reply.code(400).send({ error: "english_letters_only" });
    p.job = swap(p.job, saved?.job, STAND_INS.job);
    p.education = swap(p.education, saved?.education, STAND_INS.education);
    p.atoll = swap(p.atoll, saved?.atoll, "");
    p.island = swap(p.island, saved?.island, "");
    if (p.about !== saved?.about) p.about = cleanAbout(englishLetters(p.about), isRude);
    p.answers = p.answers?.map((a) => {
      const before = saved?.answers.find((b) => b.question === a.question)?.answer;
      return a.answer === before ? a : { ...a, answer: cleanAbout(englishLetters(a.answer), isRude, MAX_ANSWER) };
    }).filter((a) => a.answer);
    await db.query(
      `INSERT INTO profiles (user_id, display_name, gender, birth_date, atoll, island, job, education, height_cm, marital_status, about, looking_for, name_hidden, art, art_hue, details, interests, friends, answers)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
         CASE WHEN $3::text = 'female' AND $10::text = 'married' THEN 'friendship' ELSE $12::text END, $13, $14, $15, COALESCE($16::jsonb, '{}'), COALESCE($17::text[], '{}'),
         ($3::text = 'female' AND $10::text = 'married') OR ($12::text = 'friendship' AND $19::boolean), COALESCE($20::jsonb, '[]'))
       ON CONFLICT (user_id) DO UPDATE SET
         -- The badge says the birth date is on their ID card, so it stays, and the name only becomes one
         -- compared with the full name above.
         display_name = CASE WHEN profiles.id_checked_at IS NULL OR profiles.full_name = $18 THEN EXCLUDED.display_name ELSE profiles.display_name END,
         birth_date = CASE WHEN profiles.id_checked_at IS NULL THEN EXCLUDED.birth_date ELSE profiles.birth_date END,
         atoll = EXCLUDED.atoll, island = EXCLUDED.island, job = EXCLUDED.job, education = EXCLUDED.education,
         height_cm = EXCLUDED.height_cm, marital_status = EXCLUDED.marital_status, about = EXCLUDED.about,
         name_hidden = EXCLUDED.name_hidden, art = EXCLUDED.art, art_hue = EXCLUDED.art_hue,
         details = COALESCE($16::jsonb, profiles.details), interests = COALESCE($17::text[], profiles.interests),
         answers = COALESCE($20::jsonb, profiles.answers),
         -- Both stay tied to the gender fixed at first save: wife options are only for men, and a married
         -- woman can only look for friends (see friends in db.ts). $12 is what was asked for.
         looking_for = CASE WHEN profiles.gender = 'female' AND EXCLUDED.marital_status = 'married' THEN 'friendship'
                            WHEN profiles.gender = 'female' AND $12::text IN ('second_wife', 'third_wife', 'fourth_wife') THEN profiles.looking_for
                            ELSE $12::text END,
         friends = CASE WHEN profiles.gender = 'female' AND EXCLUDED.marital_status = 'married' THEN true
                        WHEN profiles.gender = 'female' AND $12::text IN ('second_wife', 'third_wife', 'fourth_wife') THEN profiles.friends
                        -- Not chosen by a woman who was married until now: an older app only sends back what it was given.
                        ELSE $12::text = 'friendship' AND ($19::boolean
                          OR (profiles.friends AND NOT (profiles.gender = 'female' AND profiles.marital_status = 'married'))) END,
         updated_at = now()`,
      [req.uid, p.displayName, p.gender, p.birthDate, p.atoll, p.island, p.job, p.education, p.heightCm ?? null, p.maritalStatus, p.about, p.lookingFor, p.nameHidden, p.art, p.artHue,
        p.details ? JSON.stringify(p.details) : null, p.interests ?? null, saved?.id_checked ? saved.full_name : null, p.friendsOwnGender,
        p.answers ? JSON.stringify(p.answers) : null],
    );
    // A public name is shown to every match, so it counts as shared with them for good. Otherwise
    // someone could turn their name public for a moment to read a match's shared name, then hide
    // theirs again without ever having shared it.
    if (!p.nameHidden) {
      await db.query(
        `INSERT INTO name_shares (user_id, to_user)
         SELECT $1, CASE WHEN user_a = $1 THEN user_b ELSE user_a END FROM matches WHERE user_a = $1 OR user_b = $1
         ON CONFLICT DO NOTHING`,
        [req.uid],
      );
    }
    // Gender is fixed after the first save so people can't hop between pools.
    const row = (await myProfile(req.uid))!;
    return ownProfile(row);
  });

  /** Take a break, or come back. Leaves updated_at alone, or coming back would jump to the front of Discover. */
  app.put(
    "/v1/me/break",
    { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: "1 hour", keyGenerator: perAccount } } },
    async (req, reply) => {
      const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
      const rows = await db.query("UPDATE profiles SET paused = $2 WHERE user_id = $1 RETURNING 1", [req.uid, paused]);
      if (rows.length === 0) return reply.code(409).send({ error: "profile_required" });
      return { paused };
    },
  );

  /**
   * The "Verified" badge. Starting needs a yes to what /v1/me says about it and the full name on the
   * card, and gives the page to open; the app asks for the state when it's back in front. Someone who already has one open goes on
   * with that. What comes back from the page itself is never believed: the server asks for the result.
   */
  app.get(
    "/v1/me/id-check",
    { preHandler: authenticate, config: { rateLimit: { max: 120, timeWindow: "1 hour", keyGenerator: perAccount } } },
    (req) => idChecks.status(req.uid),
  );

  app.post(
    "/v1/me/id-check",
    { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: perAccount } } },
    async (req, reply) => {
      const { fullName } = z.object({ agreed: z.literal(true), fullName: line(100).optional() }).parse(req.body);
      if (!idChecks.offer) return reply.code(404).send({ error: "not_offered" });
      if (!(await myProfile(req.uid))) return reply.code(409).send({ error: "profile_required" });
      const started = await idChecks.start(req.uid, { at: req.user.iat ?? 0, works: () => tokenWorks(req.user) }, fullName);
      if (!("error" in started)) return started;
      return reply.code({ full_name_invalid: 400, name_not_in_full_name: 400, unauthorized: 401, already_checked: 409, too_many_tries: 429, none_left: 503, try_later: 503 }[started.error]).send(started);
    },
  );

  /** Where the check's page sends people when they're done. */
  app.get("/id-check-done", async (_req, reply) => reply.type("text/html; charset=utf-8").send(idCheckDonePage(config.siteUrl)));

  /** See and be seen by verified people only. For people with the badge themselves. */
  app.put(
    "/v1/me/checked-only",
    { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: "1 hour", keyGenerator: perAccount } } },
    async (req, reply) => {
      const { on } = z.object({ on: z.boolean() }).parse(req.body);
      const rows = await db.query("UPDATE profiles SET checked_only = $2 WHERE user_id = $1 AND (NOT $2 OR id_checked_at IS NOT NULL) RETURNING 1", [req.uid, on]);
      if (rows.length === 0) return reply.code(409).send({ error: "id_check_required" });
      return { on };
    },
  );

  // In turn with chat setup: a setup under way would otherwise make a chat account after this
  // looked for one to erase, and nothing would ever remove it.
  app.delete("/v1/me", { preHandler: authenticate }, (req, reply) => inTurn(req.uid, async () => {
    if (!(await tokenWorks(req.user))) return reply.code(401).send({ error: "unauthorized" });
    // The chat account and its uploads are erased first. If that fails, nothing is deleted and the
    // person can try again: deleting only our side would leave the chat account behind for good.
    const mxid = matrixUserId(req.uid, config.matrix.serverName);
    let rooms: string[];
    try {
      // Looked up before the erase, which takes the account out of its rooms.
      const recorded = await db.query<{ room_id: string }>(
        "SELECT room_id FROM matches WHERE (user_a = $1 OR user_b = $1) AND room_id IS NOT NULL",
        [req.uid],
      );
      rooms = [...new Set([...recorded.map((m) => m.room_id), ...(await matrix.joinedRooms(mxid))])];
      await matrix.deactivateUser(mxid);
    } catch (e) {
      app.log.error({ err: e }, "matrix deactivate failed; account not deleted");
      return reply.code(503).send({ error: "try_again" });
    }
    // Blocks against them and reports about them stay, under a hash of the address: otherwise
    // deleting the account and signing up again would get someone past every block.
    // Their chats go too, as they do after an unmatch: queued in the same step, so none is forgotten.
    // Along with the hash of their ID card, if one was checked. For a few days, whoever they had
    // something to do with can still do both (see left_people).
    const [me] = await db.query<{ email: string | null; card: string | null }>(
      "SELECT email, card_hash AS card FROM users WHERE id = $1", [req.uid]);
    const erase = () => db.query(
      `WITH kept AS (
         INSERT INTO left_blocks (blocker, left_hash, left_card, listed, created_at)
         SELECT blocker, $2, $4, listed, created_at FROM blocks WHERE blocked = $1 AND $2::text IS NOT NULL
           -- Nothing is kept for a block by the store reviewers.
           AND blocker NOT IN (SELECT id FROM users WHERE email = $6)
         ON CONFLICT (blocker, left_hash) DO UPDATE SET left_card = COALESCE(left_blocks.left_card, EXCLUDED.left_card)
       ), reported AS (
         UPDATE reports SET left_hash = $2, left_card = COALESCE(left_card, $4) WHERE reported = $1
       ), withdrawn AS (
         DELETE FROM withdrawn_interests WHERE from_user = $1 OR to_user = $1 RETURNING from_user, to_user, withdrawn_at
       ), met AS (
         INSERT INTO left_people (left_id, user_id, left_hash, left_card, matched, declined, hidden_at)
         SELECT $1, m.other, $2, $4, bool_or(m.matched), bool_or(m.declined), max(h.created_at) FROM (
           SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS other, true AS matched, false AS declined
             FROM matches WHERE user_a = $1 OR user_b = $1
           UNION ALL SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END, true, false
             FROM ended_matches WHERE (user_a = $1 OR user_b = $1) AND ended_at > now() - make_interval(days => $5)
           UNION ALL SELECT to_user, false, status = 'declined' FROM interests WHERE from_user = $1
           UNION ALL SELECT to_user, false, false FROM withdrawn WHERE from_user = $1 AND withdrawn_at > now() - make_interval(days => $5)
         ) m LEFT JOIN hides h ON h.user_id = m.other AND h.target_id = $1
         WHERE $2::text IS NOT NULL GROUP BY m.other
         ON CONFLICT DO NOTHING
       ), again AS (
         -- Came back before, and leaves again: a "Not for me" that came with them waits for the next time, and
         -- a card that was checked in between counts for the people from before too.
         UPDATE left_people l SET left_card = COALESCE(l.left_card, $4),
           hidden_at = COALESCE((SELECT h.created_at FROM hides h WHERE h.user_id = l.user_id AND h.target_id = $1), l.hidden_at)
         WHERE l.back_as = $1 AND l.user_id <> $1
       ), mine AS (
         DELETE FROM left_people WHERE user_id = $1
       ), chats AS (
         INSERT INTO room_deletions (room_id, tries, next_at)
         SELECT room_id, 1, now() + interval '2 minutes' FROM unnest($3::text[]) AS room_id
         ON CONFLICT (room_id) DO NOTHING
       ), checks AS (
         UPDATE id_checks SET result = COALESCE(result, 'dropped'), url = NULL, delete_at = now()
         WHERE user_id = $1 AND delete_at IS NOT NULL
       )
       DELETE FROM users WHERE id = $1`,
      [req.uid, me?.email ? leftHash(me.email) : null, rooms, me?.card ?? null, ENDED_MATCH_DAYS, config.reviewEmail],
    );
    // Two people who leave at the same moment can wait for each other: then the database stops one of them.
    await erase().catch((e: { code?: string }) => {
      if (e.code !== "40P01") throw e;
      return erase();
    });
    for (const room of rooms) await endRoom(room);
    return { deleted: true };
  }));

  /**
   * Issues a random, single-use Matrix password. The app logs in with it, replaces it with a
   * password only the phone knows, then calls /matrix-claimed. After that the API refuses to
   * issue credentials again, except as an explicit reset right after a fresh sign-in
   * (new phone). The same goes for a setup another sign-in started and never finished: only the one
   * that started it may simply ask again. A reset signs out every chat device, and the user's
   * matches see a changed identity they must accept before any message is sent to it. Whenever a
   * sign-in takes over chat, first time or reset, older sign-ins stop working.
   * See docs/THREAT_MODEL.md.
   */
  app.post(
    "/v1/me/matrix-credentials",
    { preHandler: authenticate, config: { rateLimit: { max: 20, timeWindow: "1 hour", keyGenerator: perAccount } } },
    (req, reply) => inTurn(req.uid, async () => {
      const { reset } = z.object({ reset: z.boolean().default(false) }).parse(req.body ?? {});
      // Checked again: another sign-in may have taken over chat while this one waited its turn.
      if (!(await tokenWorks(req.user))) return reply.code(401).send({ error: "unauthorized" });
      const p = await myProfile(req.uid);
      if (!p) return reply.code(409).send({ error: "profile_required" });
      const [chat] = await db.query<{ claimed: boolean; moved: boolean; setup_by: number | null }>(
        `SELECT matrix_claimed AS claimed, matrix_reset_at IS NOT NULL AS moved, matrix_setup_iat AS setup_by
         FROM users WHERE id = $1`,
        [req.uid],
      );
      const issuedAt = req.user.iat ?? 0;
      const first = !chat.claimed && !chat.moved && chat.setup_by === null;
      const retry = !chat.claimed && chat.setup_by === issuedAt;
      if (!first && !retry && !reset) return reply.code(409).send({ error: "chat_already_set_up" });
      // Trying a first setup again is always fine; trying a move again needs the same fresh sign-in.
      if ((retry ? chat.moved : !first) && Date.now() / 1000 - issuedAt > FRESH_SIGN_IN_SECONDS) {
        return reply.code(403).send({ error: "fresh_sign_in_required" });
      }
      const localpart = matrixLocalpart(req.uid);
      const password = oneTimePassword();
      await matrix.setPassword(localpart, password, CHAT_DISPLAY_NAME);
      await db.query(
        `UPDATE users SET matrix_claimed = false, matrix_setup_iat = $2::float8,
           matrix_reset_at = CASE WHEN $3 THEN now() ELSE matrix_reset_at END,
           tokens_valid_after = GREATEST(tokens_valid_after, to_timestamp($2::float8))
         WHERE id = $1`,
        [req.uid, issuedAt, !first && !retry],
      );
      // The phones whose sign-in just stopped working don't hear from us again.
      await db.query("DELETE FROM push_devices WHERE user_id = $1 AND signed_in_at < to_timestamp($2::float8)", [req.uid, issuedAt]);
      return {
        homeserverUrl: config.matrix.publicUrl,
        userId: matrixUserId(req.uid, config.matrix.serverName),
        username: localpart,
        password,
      };
    }),
  );

  /** The app calls this once it has replaced the one-time password with its own. */
  app.post("/v1/me/matrix-claimed", { preHandler: authenticate }, (req, reply) => inTurn(req.uid, async () => {
    // Only the sign-in that set chat up may say it's done (none was noted for setups before that was recorded).
    const done = await db.query(
      `UPDATE users SET matrix_claimed = true
       WHERE id = $1 AND (matrix_setup_iat IS NULL OR matrix_setup_iat = $2::float8) RETURNING id`,
      [req.uid, req.user.iat ?? 0],
    );
    if (!done.length) return reply.code(409).send({ error: "chat_already_set_up" });
    return { claimed: true };
  }));

  // ---- Discover & profiles ---------------------------------------------------

  // Read limits: generous for a person scrolling, low enough that one account can't copy every profile.
  app.get("/v1/discover", { preHandler: authenticate, config: { rateLimit: { max: 60, timeWindow: "1 minute", keyGenerator: perAccount } } }, async (req, reply) => {
    const q = z
      .object({
        minAge: z.coerce.number().int().min(18).default(18),
        maxAge: z.coerce.number().int().max(100).default(100),
        atoll: line(40).optional(),
        maritalStatus: oneOrMore(MARITAL_STATUS),
        lookingFor: oneOrMore(LOOKING_FOR),
        limit: z.coerce.number().int().min(1).max(50).default(20),
        /** nextCursor from the previous page: where to continue. */
        cursor: z.string().max(200).transform((c) => cursors.open(c) ?? "").pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}\|[0-9a-f-]{36}$/)).optional(),
      })
      .parse(req.query);
    const me = await myProfile(req.uid);
    if (!me) return reply.code(409).send({ error: "profile_required" });
    // Everyone looking for friends is looking for just that. Older apps still offer it as a filter for the
    // rest, where nobody is left to find with it: a saved one must not leave Discover empty for good.
    const looking = me.friends ? [] : (q.lookingFor ?? []).filter((l) => l !== "friendship");
    const [afterTime, afterId] = q.cursor ? q.cursor.split("|") : [null, null];
    const rows = await db.query<ProfileRow & { cursor: string }>(
      `SELECT ${PROFILE_COLS},
         EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = $1 AND f.target_id = p.user_id) AS favorite,
         to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '|' || p.user_id AS cursor
       FROM profiles p JOIN users u ON u.id = p.user_id JOIN profiles me ON me.user_id = $1
       WHERE p.user_id <> $1 AND NOT u.banned AND NOT ${away("p", "$12")} AND ${canMeet("p", "me")}
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker = $1 AND b.blocked = p.user_id) OR (b.blocker = p.user_id AND b.blocked = $1))
         AND NOT EXISTS (SELECT 1 FROM interests i WHERE (i.from_user = $1 AND i.to_user = p.user_id) OR (i.from_user = p.user_id AND i.to_user = $1 AND i.status = 'pending'))
         AND NOT EXISTS (SELECT 1 FROM matches m WHERE (m.user_a = $1 AND m.user_b = p.user_id) OR (m.user_b = $1 AND m.user_a = p.user_id))
         -- "Not for me" and declined people stay away for a while, not forever.
         AND NOT EXISTS (SELECT 1 FROM hides h WHERE h.user_id = $1 AND h.target_id = p.user_id AND h.created_at > now() - interval '90 days')
         AND date_part('year', age(p.birth_date)) BETWEEN $3 AND $4
         AND ($5::text IS NULL OR p.atoll = $5)
         AND ($10::text[] IS NULL OR p.marital_status = ANY($10))
         AND ($11::text[] IS NULL OR p.looking_for = ANY($11))
         -- One of us only wants verified people: then only if the other is.
         AND (NOT p.checked_only OR me.id_checked_at IS NOT NULL) AND (NOT me.checked_only OR p.id_checked_at IS NOT NULL)
         -- The store reviewers' account never shows up for real users.
         AND ($7::text IS NULL OR u.email IS DISTINCT FROM $7)
         -- Our own test accounts show up only for each other and the store reviewers.
         AND (u.email IS NULL OR u.email <> ALL($2::text[])
           OR EXISTS (SELECT 1 FROM users v WHERE v.id = $1 AND (v.email = ANY($2) OR v.email = $7)))
         -- Keyset paging: everything after the last profile of the previous page.
         AND ($8::timestamp IS NULL OR (p.updated_at AT TIME ZONE 'UTC', p.user_id) < ($8::timestamp, $9::uuid))
       ORDER BY p.updated_at DESC, p.user_id DESC
       LIMIT $6`,
      [req.uid, config.hiddenEmails ?? [], q.minAge, q.maxAge, q.atoll ?? null, q.limit, config.reviewEmail, afterTime, afterId,
        q.maritalStatus ?? null, looking.length ? looking : null, neverAway],
    );
    const last = rows.length === q.limit ? cursors.seal(rows[rows.length - 1].cursor) : null;
    return { profiles: rows.map((r) => publicProfile(r)), nextCursor: last };
  });

  app.get("/v1/profiles/:id", { preHandler: authenticate, config: { rateLimit: { max: 120, timeWindow: "1 minute", keyGenerator: perAccount } } }, async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const me = await myProfile(req.uid);
    if (!me) return reply.code(409).send({ error: "profile_required" });
    if (await isBlockedEitherWay(req.uid, id)) return reply.code(404).send({ error: "not_found" });
    const p = await myProfile(id);
    // Like Discover: only profiles you could be shown there (or your own).
    if (!p || (id !== req.uid && !(await mayMeet(req.uid, id))) || (await isBanned(id)) || (await outOfSight(req.uid, id)) || (await keptApart(req.uid, id))) {
      return reply.code(404).send({ error: "not_found" });
    }
    return publicProfile(p, await nameVisibleTo(id, req.uid), id === req.uid ? p.friends : p.gender === me.gender);
  });

  // ---- Interests ------------------------------------------------------------

  /** Notes the interests in `gone` that were taken back before an answer (see withdrawn_interests in db.ts). */
  const NOTE_WITHDRAWN = `INSERT INTO withdrawn_interests (from_user, to_user) SELECT from_user, to_user FROM gone
    ON CONFLICT (from_user, to_user) DO UPDATE SET withdrawn_at = EXCLUDED.withdrawn_at`;

  const interestNews = windowLimiter(1, 24 * 60 * 60_000);

  // Interests are the only way to reach a stranger, so one account can't spray them at everyone.
  app.post("/v1/interests/:id", { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: "1 day", keyGenerator: perAccount } } }, async (req, reply) => {
    const target = uuid.parse((req.params as { id: string }).id);
    if (target === req.uid) return reply.code(400).send({ error: "self" });
    // Older apps send none. The interest goes without one that isn't in the list (any more).
    const asked = z.object({ question: z.string() }).safeParse(req.body).data?.question;
    return pairTurn(req.uid, target, async () => {
      const me = await myProfile(req.uid);
      if (!me) return reply.code(409).send({ error: "profile_required" });
      const them = await myProfile(target);
      if (!them || !(await mayMeet(req.uid, target)) || (await isBanned(target))) return reply.code(404).send({ error: "not_found" });
      // The store review account only reaches our own test accounts once REVIEW_CONTACTS is set, and they alone
      // reach it. That comes before looking at blocks: nobody else notices one of its own.
      if (!(await reviewerMayReach(target, req.uid))) return { status: "sent" };
      if ((await isBlockedEitherWay(req.uid, target)) || (await outOfSight(req.uid, target)) || (await keptApart(req.uid, target))) return reply.code(404).send({ error: "not_found" });
      if (!(await reviewerMayReach(req.uid, target))) return { status: "sent" };
      const [already] = await db.query<{ id: string }>("SELECT id FROM matches WHERE user_a = LEAST($1::uuid, $2::uuid) AND user_b = GREATEST($1::uuid, $2::uuid)", [req.uid, target]);
      if (already) return { status: "matched", matchId: already.id };
      const question = asked && QUESTIONS[me.gender === them.gender ? "friendship" : "marriage"].includes(asked) ? asked : null;
      // Changed their mind about someone they hid or declined.
      await db.query("DELETE FROM hides WHERE user_id = $1 AND target_id = $2", [req.uid, target]);
      const reverse = await db.query(
        "SELECT 1 FROM interests WHERE from_user = $1 AND to_user = $2 AND status = 'pending'",
        [target, req.uid],
      );
      if (reverse.length > 0) {
        await db.query("UPDATE interests SET status = 'accepted' WHERE from_user = $1 AND to_user = $2", [target, req.uid]);
        await db.query(
          `INSERT INTO interests (from_user, to_user, status, question) VALUES ($1, $2, 'accepted', $3)
           ON CONFLICT (from_user, to_user) DO UPDATE SET status = 'accepted', question = EXCLUDED.question`,
          [req.uid, target, question],
        );
        const matchId = await createMatch(req.uid, target);
        notifier.news(target, req.uid);
        return { status: "matched", matchId };
      }
      const added = await db.query(
        "INSERT INTO interests (from_user, to_user, question) VALUES ($1, $2, $3) ON CONFLICT (from_user, to_user) DO NOTHING RETURNING 1",
        [req.uid, target, question],
      );
      // Declined them just before, and asks them now instead: then declining can't be undone any more.
      await db.query("UPDATE interests SET declined_at = NULL WHERE from_user = $1 AND to_user = $2 AND status = 'declined'", [target, req.uid]);
      // Once a day for the same two people: withdrawing (or deleting the account) and sending again must not buzz their phone again.
      if (added.length > 0 && interestNews.take(`${req.person}|${target}`)) notifier.news(target, req.uid);
      return { status: "sent" };
    });
  });

  /** Withdraws an interest I sent that hasn't been answered yet. The other person has seen it, so it's noted for a few days. */
  app.delete("/v1/interests/:id", { preHandler: authenticate }, async (req, reply) => {
    const target = uuid.parse((req.params as { id: string }).id);
    // Someone banned looks the same as someone who left, here and below.
    if (await isBanned(target)) return reply.code(404).send({ error: "not_found" });
    const rows = await pairTurn(req.uid, target, async () => {
      const deleted = await db.query(
        `WITH gone AS (
           DELETE FROM interests WHERE from_user = $1 AND to_user = $2 AND status = 'pending' RETURNING from_user, to_user
         ), noted AS (${NOTE_WITHDRAWN})
         SELECT 1 FROM gone`,
        [req.uid, target],
      );
      // Just declined: then that can't be undone any more, since I don't want it either.
      if (deleted.length === 0) {
        await db.query("UPDATE interests SET declined_at = NULL WHERE from_user = $1 AND to_user = $2", [req.uid, target]);
      }
      return deleted;
    });
    // Taken back, but not said when they can't meet: it's hidden from the list then, and would tell that they
    // look for friends now (or no longer).
    if (rows.length === 0 || !(await mayMeet(req.uid, target))) return reply.code(404).send({ error: "not_found" });
    return { withdrawn: true };
  });

  app.get("/v1/interests", { preHandler: authenticate }, async (req) => {
    const { box } = z.object({ box: z.enum(["received", "sent"]).default("received") }).parse(req.query);
    const [mine, theirs] = box === "received" ? ["to_user", "from_user"] : ["from_user", "to_user"];
    const rows = await db.query<ProfileRow & { status: string; sent_at: Date; question: string | null }>(
      `SELECT ${PROFILE_COLS}, i.status, i.created_at AS sent_at, i.question
       FROM interests i JOIN profiles p ON p.user_id = i.${theirs} JOIN users u ON u.id = p.user_id
         JOIN profiles me ON me.user_id = $1
       -- One of us looks for friends since, and the other doesn't: kept out of the way, until that's changed back.
       WHERE i.${mine} = $1 AND i.status = 'pending' AND NOT u.banned AND ${canMeet("p", "me")}
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker = $1 AND b.blocked = p.user_id) OR (b.blocker = p.user_id AND b.blocked = $1))
       ORDER BY i.created_at DESC`,
      [req.uid],
    );
    return {
      interests: rows.map((r) => ({ profile: publicProfile(r), status: r.status, sentAt: new Date(r.sent_at).toISOString(), ...(r.question ? { question: r.question } : {}) })),
    };
  });

  app.post("/v1/interests/:id/accept", { preHandler: authenticate }, async (req, reply) => {
    const from = uuid.parse((req.params as { id: string }).id);
    return pairTurn(req.uid, from, async () => {
      if ((await isBanned(from)) || (await isBlockedEitherWay(req.uid, from)) || !(await mayMeet(req.uid, from)) || !(await reviewerMayReach(req.uid, from))) {
        return reply.code(404).send({ error: "not_found" });
      }
      const rows = await db.query(
        "UPDATE interests SET status = 'accepted' WHERE from_user = $1 AND to_user = $2 AND status = 'pending' RETURNING 1",
        [from, req.uid],
      );
      if (rows.length === 0) return reply.code(404).send({ error: "not_found" });
      const matchId = await createMatch(req.uid, from);
      notifier.news(from, req.uid);
      return { status: "matched", matchId };
    });
  });

  app.post("/v1/interests/:id/decline", { preHandler: authenticate }, async (req, reply) => {
    const from = uuid.parse((req.params as { id: string }).id);
    // Nor one that's hidden while they can't meet: it would be gone for good.
    if ((await isBanned(from)) || !(await mayMeet(req.uid, from)) || !(await reviewerMayReach(req.uid, from))) return reply.code(404).send({ error: "not_found" });
    const rows = await db.query(
      "UPDATE interests SET status = 'declined', declined_at = now() WHERE from_user = $1 AND to_user = $2 AND status = 'pending' RETURNING 1",
      [from, req.uid],
    );
    if (rows.length === 0) return reply.code(404).send({ error: "not_found" });
    await hide(req.uid, from);
    return { status: "declined" };
  });

  /** Undo, right after declining: their interest waits for an answer again. */
  app.delete("/v1/interests/:id/decline", { preHandler: authenticate }, async (req, reply) => {
    const from = uuid.parse((req.params as { id: string }).id);
    return pairTurn(req.uid, from, async () => {
      if ((await isBanned(from)) || (await isBlockedEitherWay(req.uid, from)) || !(await mayMeet(req.uid, from)) || !(await reviewerMayReach(req.uid, from))) return reply.code(404).send({ error: "not_found" });
      const rows = await db.query(
        `UPDATE interests SET status = 'pending', declined_at = NULL WHERE from_user = $1 AND to_user = $2 AND status = 'declined'
           AND declined_at > now() - interval '5 minutes' RETURNING 1`,
        [from, req.uid],
      );
      if (rows.length === 0) return reply.code(404).send({ error: "not_found" });
      await db.query("DELETE FROM hides WHERE user_id = $1 AND target_id = $2", [req.uid, from]);
      return { status: "pending" };
    });
  });

  // ---- Not for me -------------------------------------------------------------

  /** Leaves [target] out of [uid]'s Discover for a while. Hiding again starts the time over. */
  async function hide(uid: string, target: string) {
    await db.query(
      `INSERT INTO hides (user_id, target_id) SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM users WHERE id = $2)
       ON CONFLICT (user_id, target_id) DO UPDATE SET created_at = now()`,
      [uid, target],
    );
  }

  // The answer is the same whether or not the account exists.
  app.post("/v1/hides/:id", { preHandler: authenticate, config: { rateLimit: { max: 300, timeWindow: "1 hour", keyGenerator: perAccount } } }, async (req, reply) => {
    const target = uuid.parse((req.params as { id: string }).id);
    if (target === req.uid) return reply.code(400).send({ error: "self" });
    await hide(req.uid, target);
    return { hidden: true };
  });

  app.delete("/v1/hides/:id", { preHandler: authenticate }, async (req) => {
    const target = uuid.parse((req.params as { id: string }).id);
    await db.query("DELETE FROM hides WHERE user_id = $1 AND target_id = $2", [req.uid, target]);
    return { hidden: false };
  });

  // ---- Favorites ------------------------------------------------------------

  app.put("/v1/favorites/:id", { preHandler: authenticate, config: { rateLimit: { max: 120, timeWindow: "1 hour", keyGenerator: perAccount } } }, async (req, reply) => {
    const target = uuid.parse((req.params as { id: string }).id);
    if (target === req.uid) return reply.code(400).send({ error: "self" });
    const me = await myProfile(req.uid);
    if (!me) return reply.code(409).send({ error: "profile_required" });
    const them = await myProfile(target);
    if (!them || !(await mayMeet(req.uid, target)) || (await isBanned(target)) || (await isBlockedEitherWay(req.uid, target)) || (await outOfSight(req.uid, target)) || (await keptApart(req.uid, target))) {
      return reply.code(404).send({ error: "not_found" });
    }
    await db.query("INSERT INTO favorites (user_id, target_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [req.uid, target]);
    return { favorite: true };
  });

  app.delete("/v1/favorites/:id", { preHandler: authenticate }, async (req) => {
    const target = uuid.parse((req.params as { id: string }).id);
    await db.query("DELETE FROM favorites WHERE user_id = $1 AND target_id = $2", [req.uid, target]);
    return { favorite: false };
  });

  app.get("/v1/favorites", { preHandler: authenticate }, async (req) => {
    const rows = await db.query<ProfileRow>(
      `SELECT ${PROFILE_COLS}, p.gender = me.gender AS same_gender, true AS favorite,
         CASE WHEN EXISTS (SELECT 1 FROM matches m WHERE (m.user_a = $1 AND m.user_b = p.user_id) OR (m.user_b = $1 AND m.user_a = p.user_id)) THEN 'matched'
              WHEN EXISTS (SELECT 1 FROM interests i WHERE i.from_user = $1 AND i.to_user = p.user_id) THEN 'sent' END AS contact,
         EXISTS (SELECT 1 FROM interests i WHERE i.from_user = p.user_id AND i.to_user = $1 AND i.status = 'pending') AS asked_me
       FROM favorites f JOIN profiles p ON p.user_id = f.target_id
         JOIN users u ON u.id = p.user_id JOIN profiles me ON me.user_id = $1
       WHERE f.user_id = $1 AND NOT u.banned
         -- Someone I can't meet any more (or not yet again) only stays in the list as a match.
         AND (${canMeet("p", "me")} OR EXISTS (SELECT 1 FROM matches m WHERE (m.user_a = $1 AND m.user_b = p.user_id) OR (m.user_b = $1 AND m.user_a = p.user_id)))
         -- Someone who's away is back in the list when they are, unless there's more between us. The
         -- same while one of us only wants verified people and the other isn't.
         AND ((NOT ${away("p", "$2")} AND NOT ((p.checked_only AND me.id_checked_at IS NULL) OR (me.checked_only AND p.id_checked_at IS NULL)))
           -- Also one I declined just now, as in keptApart: leaving them out would tell.
           OR EXISTS (SELECT 1 FROM interests i WHERE (i.status = 'pending' AND i.from_user = $1 AND i.to_user = p.user_id)
             OR (i.from_user = p.user_id AND i.to_user = $1 AND (i.status = 'pending' OR (i.status = 'declined' AND i.declined_at > now() - interval '5 minutes'))))
           OR EXISTS (SELECT 1 FROM matches m WHERE (m.user_a = $1 AND m.user_b = p.user_id) OR (m.user_b = $1 AND m.user_a = p.user_id)))
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker = $1 AND b.blocked = p.user_id) OR (b.blocker = p.user_id AND b.blocked = $1))
       ORDER BY f.created_at DESC`,
      [req.uid, neverAway],
    );
    return { profiles: rows.map((r) => publicProfile(r, false, r.same_gender)) };
  });

  // ---- Matches --------------------------------------------------------------

  app.get("/v1/matches", { preHandler: authenticate }, async (req) => {
    const rows = await db.query<
      ProfileRow & { match_id: string; room_id: string | null; matched_at: Date; shared_by_me: boolean; shared_by_them: boolean; my_name_hidden: boolean; my_question: string | null; their_question: string | null }
    >(
      `SELECT ${PROFILE_COLS}, p.gender = (SELECT me.gender FROM profiles me WHERE me.user_id = $1) AS same_gender, m.id AS match_id, m.room_id, m.created_at AS matched_at,
         EXISTS (SELECT 1 FROM name_shares s WHERE s.user_id = $1 AND s.to_user = p.user_id) AS shared_by_me,
         EXISTS (SELECT 1 FROM name_shares s WHERE s.user_id = p.user_id AND s.to_user = $1) AS shared_by_them,
         (SELECT me.name_hidden FROM profiles me WHERE me.user_id = $1) AS my_name_hidden,
         (SELECT i.question FROM interests i WHERE i.from_user = $1 AND i.to_user = p.user_id AND i.status = 'accepted') AS my_question,
         (SELECT i.question FROM interests i WHERE i.from_user = p.user_id AND i.to_user = $1 AND i.status = 'accepted') AS their_question
       FROM matches m JOIN profiles p ON p.user_id = CASE WHEN m.user_a = $1 THEN m.user_b ELSE m.user_a END
       JOIN users u ON u.id = p.user_id AND NOT u.banned
       WHERE (m.user_a = $1 OR m.user_b = $1)
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker = $1 AND b.blocked = p.user_id) OR (b.blocker = p.user_id AND b.blocked = $1))
       ORDER BY m.created_at DESC`,
      [req.uid],
    );
    return {
      matches: rows.map((r) => ({
        id: r.match_id,
        profile: publicProfile(r, revealed(r.name_hidden, r.shared_by_them, r.my_name_hidden, r.shared_by_me), r.same_gender),
        nameSharedByMe: r.shared_by_me,
        nameSharedByThem: r.shared_by_them,
        matrixUserId: matrixUserId(r.user_id, config.matrix.serverName),
        roomId: r.room_id,
        matchedAt: new Date(r.matched_at).toISOString(),
        ...(r.my_question ? { myQuestion: r.my_question } : {}),
        ...(r.their_question ? { theirQuestion: r.their_question } : {}),
      })),
    };
  });

  /**
   * The first app to open a chat creates the encrypted room and records it here.
   * If both race, the second gets the first room back and should use that one.
   */
  // Each call asks Synapse for the room's state, so it's limited (an app calls it once per new chat).
  app.put("/v1/matches/:id/room", { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: "1 hour", keyGenerator: perAccount } } }, async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { roomId } = z.object({ roomId: z.string().regex(/^![^\s]{1,254}$/) }).parse(req.body);
    const match = await db.query<{ other: string; room_id: string | null }>(
      "SELECT CASE WHEN user_a = $2 THEN user_b ELSE user_a END AS other, room_id FROM matches WHERE id = $1 AND (user_a = $2 OR user_b = $2)",
      [id, req.uid],
    );
    if (match.length === 0 || (await isBanned(match[0].other))) return reply.code(404).send({ error: "not_found" });
    if (match[0].room_id) return { roomId: match[0].room_id };
    if ((await db.query("SELECT 1 FROM room_deletions WHERE room_id = $1", [roomId])).length > 0) {
      return reply.code(409).send({ error: "bad_room" });
    }
    // Only a private, encrypted room the caller created, holding nobody but the two of them,
    // can become the chat. Otherwise the other app could be steered into any room.
    const me = matrixUserId(req.uid, config.matrix.serverName);
    const state = await matrix.roomState(roomId);
    const problem = state ? roomProblem(state, me, matrixUserId(match[0].other, config.matrix.serverName)) : "no_room";
    if (problem) {
      app.log.warn({ roomId, problem }, "rejected match room");
      return reply.code(409).send({ error: "bad_room" });
    }
    await db.query("UPDATE matches SET room_id = $2 WHERE id = $1 AND room_id IS NULL", [id, roomId]);
    const rows = await db.query<{ room_id: string | null }>("SELECT room_id FROM matches WHERE id = $1", [id]);
    return { roomId: rows[0]?.room_id ?? null };
  });

  /**
   * Shares my real name with this match. A hidden name only becomes visible once the other
   * person has shared theirs too (or never hid it), so nobody reveals themselves alone.
   */
  app.post("/v1/matches/:id/share-name", { preHandler: authenticate }, async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const rows = await db.query<{ other: string }>(
      "SELECT CASE WHEN user_a = $2 THEN user_b ELSE user_a END AS other FROM matches WHERE id = $1 AND (user_a = $2 OR user_b = $2)",
      [id, req.uid],
    );
    if (rows.length === 0 || (await isBanned(rows[0].other))) return reply.code(404).send({ error: "not_found" });
    // Only while they're still matched: an unmatch or block at the same moment takes back what was shared.
    const shared = await pairTurn(req.uid, rows[0].other, () => db.query(
      `INSERT INTO name_shares (user_id, to_user) SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM matches WHERE id = $3)
       ON CONFLICT (user_id, to_user) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING 1`,
      [req.uid, rows[0].other, id],
    ));
    if (shared.length === 0) return reply.code(404).send({ error: "not_found" });
    return { shared: true };
  });

  app.delete("/v1/matches/:id", { preHandler: authenticate }, async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const [pair] = await db.query<{ user_a: string; user_b: string }>(
      "SELECT user_a, user_b FROM matches WHERE id = $1 AND (user_a = $2 OR user_b = $2)",
      [id, req.uid],
    );
    if (!pair) return reply.code(404).send({ error: "not_found" });
    const { user_a, user_b } = pair;
    const rows = await pairTurn(user_a, user_b, async () => {
      const ended = await endMatch(
        user_a, user_b,
        "m.id = $3 AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id IN (m.user_a, m.user_b) AND u.banned)",
        [id],
      );
      if (ended.length === 0) return ended;
      await db.query(
        "DELETE FROM interests WHERE (from_user = $1 AND to_user = $2) OR (from_user = $2 AND to_user = $1)",
        [user_a, user_b],
      );
      await db.query(
        "DELETE FROM name_shares WHERE (user_id = $1 AND to_user = $2) OR (user_id = $2 AND to_user = $1)",
        [user_a, user_b],
      );
      return ended;
    });
    if (rows.length === 0) return reply.code(404).send({ error: "not_found" });
    await endSharedRooms(user_a, user_b, rows[0].room_id);
    return { deleted: true };
  });

  // ---- Safety ---------------------------------------------------------------

  /** What a block ends between two people. In their turn; the rooms they share come after it. */
  async function part(blocker: string, blocked: string) {
    const matches = await endMatch(blocker, blocked);
    // A declined interest stays on record: otherwise blocking and unblocking someone who said no
    // would let the blocker ask them again.
    await db.query(
      `WITH ended AS (
         DELETE FROM interests WHERE ((from_user = $1 AND to_user = $2) OR (from_user = $2 AND to_user = $1)) AND status <> 'declined'
         RETURNING from_user, to_user, status
       ), gone AS (SELECT * FROM ended WHERE status = 'pending')
       ${NOTE_WITHDRAWN}`,
      [blocker, blocked],
    );
    // And it can't be undone any more, not even after unblocking.
    await db.query(
      "UPDATE interests SET declined_at = NULL WHERE (from_user = $1 AND to_user = $2) OR (from_user = $2 AND to_user = $1)",
      [blocker, blocked],
    );
    await db.query(
      "DELETE FROM name_shares WHERE (user_id = $1 AND to_user = $2) OR (user_id = $2 AND to_user = $1)",
      [blocker, blocked],
    );
    return matches;
  }

  /**
   * People who deleted their account and had the same ID card checked again, with another address:
   * the blocks and reports they left behind count again. They may have met since, so that ends too.
   * A report can be waiting for the card while it's about the account that has the old address. If that one was
   * banned, the report was closed for it: it opens again, so that a moderator looks at the other account.
   * So does one that was resolved while there was no account to look at. One that was dismissed stays closed.
   */
  async function meetAgain() {
    const moved = await db.query<{ reopen: boolean }>(
      `WITH due AS (
         SELECT r.id, u.id AS now_about, NOT u.banned AND (r.closed_gone OR (r.status = 'resolved' AND COALESCE(before.banned, false))) AS reopen
         FROM reports r JOIN users u ON u.card_hash = r.left_card LEFT JOIN users before ON before.id = r.reported
         WHERE r.reported IS DISTINCT FROM u.id
       )
       UPDATE reports r SET reported = due.now_about, left_hash = NULL, left_card = NULL, returned_at = now(), ${reopenIf("due.reopen")}
       FROM due WHERE r.id = due.id RETURNING due.reopen`,
    );
    if (moved.some((r) => r.reopen)) tellModerators();
    const back = await db.query<{ blocker: string; blocked: string; card: string }>(
      "SELECT l.blocker, u.id AS blocked, l.left_card AS card FROM left_blocks l JOIN users u ON u.card_hash = l.left_card WHERE l.given_to IS DISTINCT FROM u.id",
    );
    for (const { blocker, blocked, card } of back) {
      const ended = await pairTurn(blocker, blocked, async () => {
        const [still] = await db.query("SELECT 1 FROM left_blocks WHERE blocker = $1 AND left_card = $2 AND given_to IS DISTINCT FROM $3::uuid", [blocker, card, blocked]);
        if (!still) return null;
        const matches = blocker === blocked ? [] : await part(blocker, blocked);
        await db.query(
          `WITH back AS (UPDATE left_blocks SET given_to = $2 WHERE blocker = $1 AND left_card = $3 AND given_to IS DISTINCT FROM $2::uuid RETURNING created_at)
           INSERT INTO blocks (blocker, blocked, listed, created_at)
           SELECT $1, $2, false, min(created_at) FROM back WHERE $1::uuid <> $2::uuid HAVING count(*) > 0 ON CONFLICT DO NOTHING`,
          [blocker, blocked, card],
        );
        return matches;
        // One of them may be deleting their account right now. The others still get theirs.
      }).catch((e: unknown) => void app.log.warn({ err: e }, "bringing back a block failed; will retry"));
      // Not waited for: with many of them, or a slow chat server, whoever just got the badge would wait for all.
      if (ended && blocker !== blocked) {
        void endSharedRooms(blocker, blocked, ended[0]?.room_id ?? null).catch((e: unknown) => app.log.warn({ err: e }, "ending a chat failed"));
      }
    }
  }

  /** Someone who had a match with `uid` or sent them an interest, and has deleted that account: what's kept of it, and the accounts they
   *  have now, if any: the one with the same address, and the one with the same ID card. It can be one account, or two. */
  async function whoLeft(uid: string, target: string) {
    const [left] = await db.query<{ left_hash: string; left_card: string | null; matched: boolean; by_address: string | null; by_card: string | null }>(
      `SELECT l.left_hash, l.left_card, l.matched, b.id AS by_address, c.id AS by_card
       FROM left_people l LEFT JOIN users b ON b.id = l.back_as LEFT JOIN users c ON c.card_hash = l.left_card
       WHERE l.left_id = $2 AND l.user_id = $1 AND l.left_at > now() - make_interval(days => $3)`,
      [uid, target, LEFT_DAYS],
    );
    return left;
  }

  app.post("/v1/blocks/:id", { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: "1 hour", keyGenerator: perAccount } } }, async (req, reply) => {
    const target = uuid.parse((req.params as { id: string }).id);
    if (target === req.uid) return reply.code(400).send({ error: "self" });
    // The same answer whether or not the account exists.
    const ended = await pairTurn(req.uid, target, async () => {
      // Listed only if I could open their profile at this moment. Otherwise blocking someone back would
      // show their name and card now, and that they're still here: so that it was they who blocked me.
      await db.query(
        `INSERT INTO blocks (blocker, blocked, listed, shown_name, shown_art, shown_art_hue)
         SELECT $1, u.id, v.visible,
           CASE WHEN v.visible THEN CASE WHEN $4 THEN p.display_name ELSE $3 END END,
           CASE WHEN v.visible THEN p.art END, CASE WHEN v.visible THEN p.art_hue END
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id
         CROSS JOIN LATERAL (SELECT p.user_id IS NOT NULL AND NOT u.banned AND u.email IS DISTINCT FROM $5 AND NOT $6::boolean
           AND NOT EXISTS (SELECT 1 FROM blocks r WHERE r.blocker = u.id AND r.blocked = $1) AS visible) v
         WHERE u.id = $2 ON CONFLICT DO NOTHING`,
        // The name as I saw it: a hidden one only if we had shared names.
        [req.uid, target, ANONYMOUS, await nameVisibleTo(target, req.uid), config.reviewEmail,
          !(await mayMeet(req.uid, target)) || (await outOfSight(req.uid, target)) || (await keptApart(req.uid, target))],
      );
      return part(req.uid, target);
    });
    // The blocked person must not be able to keep messaging from the old chat (or any other room).
    await endSharedRooms(req.uid, target, ended[0]?.room_id ?? null);
    // They deleted their account just before: the block meets them if they're back, and is kept for
    // when they come back in the way they haven't yet (the same address, or the same ID card).
    const left = await whoLeft(req.uid, target);
    if (left && (!left.by_address || (left.left_card && !left.by_card))) {
      await db.query(
        `INSERT INTO left_blocks (blocker, left_hash, left_card, listed, created_at, given_to)
         VALUES ($1, $2, $3, false, now(), (SELECT id FROM users WHERE id = $4))
         ON CONFLICT (blocker, left_hash) DO UPDATE SET left_card = COALESCE(left_blocks.left_card, EXCLUDED.left_card),
           given_to = COALESCE(EXCLUDED.given_to, left_blocks.given_to)`,
        [req.uid, left.left_hash, left.left_card, left.by_card ?? left.by_address],
      );
    }
    for (const now of new Set([left?.by_address, left?.by_card])) {
      if (!now || now === req.uid) continue;
      const again = await pairTurn(req.uid, now, async () => {
        await db.query("INSERT INTO blocks (blocker, blocked, listed) SELECT $1, id, false FROM users WHERE id = $2 ON CONFLICT DO NOTHING", [req.uid, now]);
        return part(req.uid, now);
      });
      await endSharedRooms(req.uid, now, again[0]?.room_id ?? null);
    }
    return { blocked: true };
  });

  /**
   * People I've blocked, so I can change my mind. Nobody can see who blocked them, and nothing of
   * their profile is read here: only what was noted at the time (see `blocks` in db.ts).
   */
  app.get("/v1/blocks", { preHandler: authenticate }, async (req) => {
    const rows = await db.query<{ id: string; name: string | null; art: number | null; hue: number | null }>(
      `SELECT b.blocked AS id, b.shown_name AS name, b.shown_art AS art, b.shown_art_hue AS hue
       FROM blocks b JOIN users u ON u.id = b.blocked
       WHERE b.blocker = $1 AND b.listed AND NOT u.banned
       ORDER BY b.created_at DESC`,
      [req.uid],
    );
    return { blocked: rows.map((r) => ({ id: r.id, displayName: r.name ?? ANONYMOUS, art: r.art, artHue: r.hue })) };
  });

  /**
   * Takes back my own block. The match and its chat don't come back. Only one that's on the list: trying
   * it on people out of my reach would tell which of them is someone I blocked who came back.
   */
  app.delete("/v1/blocks/:id", { preHandler: authenticate }, async (req) => {
    const target = uuid.parse((req.params as { id: string }).id);
    // Along with what was kept of it from an account they had before.
    await pairTurn(req.uid, target, () => db.query(
      `WITH taken AS (DELETE FROM blocks WHERE blocker = $1 AND blocked = $2 AND listed RETURNING blocked)
       DELETE FROM left_blocks WHERE blocker = $1 AND EXISTS (SELECT 1 FROM taken)
         AND (given_to = $2 OR left_card = (SELECT card_hash FROM users WHERE id = $2))`, [req.uid, target]));
    return { blocked: false };
  });

  // Room for long messages: they are cut below.
  app.post("/v1/reports", { preHandler: authenticate, bodyLimit: 4 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: perAccount } } }, async (req, reply) => {
    const r = z
      .object({
        userId: uuid,
        reason: z.enum(["fake_profile", "hides_marriage", "harassment", "inappropriate", "scam", "underage", "other"]),
        details: z.string().transform((s) => reportText(s, 2000)).default(""),
        // Messages the reporter's own app decrypted and chose to include.
        evidence: z
          .array(z.object({
            sender: line(255),
            body: z.string().transform((s) => reportText(s, 4000)),
            timestamp: z.number(),
            /** Changed after it was sent; only a changed app can do that. */
            edited: z.boolean().optional(),
          }))
          .max(50)
          .optional(),
      })
      .parse(req.body);
    // Nobody sees anyone, or can be seen, without a profile.
    if (r.userId === req.uid) return reply.code(400).send({ error: "self" });
    if (!(await myProfile(req.uid))) return reply.code(409).send({ error: "profile_required" });
    // The account may have been deleted since the reporter saw it: then it's about the one they have
    // now (of two, the one with their ID card), or kept for when they come back. The answer is the same in any case, so reports can't be
    // used to tell which accounts exist.
    const left = (await db.query("SELECT 1 FROM users WHERE id = $1", [r.userId])).length === 0 ? await whoLeft(req.uid, r.userId) : null;
    if (left === undefined) return { reported: true };
    const about = left ? left.by_card ?? left.by_address : r.userId;
    // The store review account's reports about anyone but our test accounts go nowhere.
    if (about === req.uid || !(await reviewerMayReach(req.uid, about ?? r.userId))) return { reported: true };
    // Chat messages can only be real if the two were matched, or had been until a few days ago: the
    // other person may have ended the match first, to keep them out of the report.
    // Without that, attached "messages" can't be from a chat, so they aren't kept.
    const other = about ?? r.userId;
    const [lo, hi] = req.uid < other ? [req.uid, other] : [other, req.uid];
    const matched = left?.matched || (await db.query(
      `SELECT 1 FROM matches WHERE user_a = $1 AND user_b = $2
       UNION ALL
       SELECT 1 FROM ended_matches WHERE user_a = $1 AND user_b = $2 AND ended_at > now() - make_interval(days => $3)`,
      [lo, hi, ENDED_MATCH_DAYS],
    )).length > 0;
    const evidence = matched && r.evidence?.length ? JSON.stringify(r.evidence) : null;
    await db.query(
      `INSERT INTO reports (reporter, reported, reason, details, evidence, matched, left_hash, left_card, returned_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $9 THEN now() END)`,
      [req.uid, about, r.reason, r.details, evidence, matched, about ? null : left?.left_hash ?? null, left?.by_card ? null : left?.left_card ?? null, left !== null && about !== null],
    );
    // In the background: waiting for the email would make reports about real accounts slower
    // than the instant answer for deleted ones, and a slow mail server would hold the request.
    const log = (e: unknown) => app.log.warn({ err: e }, "report notice email failed");
    void notifyModerators({ db, config, mailer, log }).catch(log);
    return { reported: true };
  });

  // ---- Feedback ---------------------------------------------------------------

  // Only what we take counts: a mistyped address doesn't use one up.
  const feedbackByPerson = windowLimiter(FEEDBACK_PER_DAY, 24 * 60 * 60_000);

  app.post("/v1/feedback", { preHandler: authenticate, config: { rateLimit: { max: 10 * FEEDBACK_PER_DAY, timeWindow: "1 day", keyGenerator: perAccount } } }, async (req, reply) => {
    const f = z
      .object({
        message: z.string().max(20_000).transform((s) => reportText(cleanText(s), 2000)).pipe(z.string().min(1)),
        /** Where to answer, if they want an answer. */
        email: z.string().max(320).nullish().transform((s) => s?.trim() || null),
        platform: z.enum(["ios", "android"]),
        // For finding out what went wrong. Cut rather than refused: some phones have long names.
        appVersion: z.string().max(500).transform((s) => oneLine(s).slice(0, 40)),
        device: z.string().max(500).transform((s) => oneLine(s).slice(0, 80)),
        system: z.string().max(500).transform((s) => oneLine(s).slice(0, 40)),
      })
      .parse(req.body);
    const email = f.email && normalizeEmail(f.email);
    if (f.email && !email) return reply.code(400).send({ error: "email_invalid" });
    if (!feedbackByPerson.take(req.person)) return reply.code(429).send({ error: "try_later" });
    const added = await db.query(
      `INSERT INTO feedback (user_id, message, email, platform, app_version, device, system)
       SELECT $1, $2, $3, $4, $5, $6, $7 WHERE (SELECT count(*) FROM feedback WHERE created_at > now() - interval '1 day') < $8 RETURNING 1`,
      [req.uid, f.message, email, f.platform, f.appVersion, f.device, f.system, FEEDBACK_PER_DAY_GLOBAL],
    );
    if (added.length === 0) {
      feedbackByPerson.refund(req.person);
      return reply.code(429).send({ error: "try_later" });
    }
    const log = (e: unknown) => app.log.warn({ err: e }, "feedback notice failed");
    void notifyFeedback({ db, config, mailer, log }).catch(log);
    return { sent: true };
  });

  // ---- Internal (Synapse match-gate module) -----------------------------------

  const roomCreations = windowLimiter(10, 60 * 60_000);

  app.get("/internal/may-invite", async (req, reply) => {
    const auth = req.headers.authorization ?? "";
    if (!safeEqual(auth, `Bearer ${config.internalToken}`)) return reply.code(401).send({ error: "unauthorized" });
    const q = z.object({ inviter: z.string(), invitee: z.string(), room: z.string().optional() }).parse(req.query);
    const a = userIdFromMxid(q.inviter, config.matrix.serverName);
    const b = userIdFromMxid(q.invitee, config.matrix.serverName);
    if (!a || !b) return { allowed: false };
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const matched = await db.query<{ room_id: string | null }>("SELECT room_id FROM matches WHERE user_a = $1 AND user_b = $2", [lo, hi]);
    if (matched.length === 0) return { allowed: false };
    // A match has one chat. Once it's recorded, no other room can bring the two together; before
    // that, a room is only allowed if no other match has it.
    const recorded = matched[0].room_id;
    // No room yet: the homeserver asks before creating one. Once the match has its chat, a new
    // room would only be an extra one.
    if (q.room === undefined && recorded !== null) return { allowed: false };
    // Before then, a few new rooms are fine (both phones may open the chat at once, or an attempt
    // may fail), but not an endless stream of invites.
    if (q.room === undefined && !roomCreations.take(`${lo}|${hi}`)) return { allowed: false };
    if (q.room !== undefined) {
      if (recorded !== null && recorded !== q.room) return { allowed: false };
      if (recorded === null && (await db.query("SELECT 1 FROM matches WHERE room_id = $1", [q.room])).length > 0) {
        return { allowed: false };
      }
    }
    return { allowed: !(await isBlockedEitherWay(a, b)) && !(await isBanned(a)) && !(await isBanned(b)) };
  });

  /** The homeserver has passed on a chat message. All it says is in which room, and from whom. */
  app.post("/internal/new-message", async (req, reply) => {
    const auth = req.headers.authorization ?? "";
    if (!safeEqual(auth, `Bearer ${config.internalToken}`)) return reply.code(401).send({ error: "unauthorized" });
    const { room, sender } = z.object({ room: z.string().max(255), sender: z.string().max(255) }).parse(req.body);
    const from = userIdFromMxid(sender, config.matrix.serverName);
    if (!from) return { ok: true };
    const [match] = await db.query<{ other: string }>(
      `SELECT CASE WHEN user_a = $2 THEN user_b ELSE user_a END AS other
       FROM matches WHERE room_id = $1 AND (user_a = $2 OR user_b = $2)`,
      [room, from],
    );
    if (match && !(await isBanned(from)) && !(await isBlockedEitherWay(from, match.other))) notifier.news(match.other, from);
    return { ok: true };
  });

  return app;
}
