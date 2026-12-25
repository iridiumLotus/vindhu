import { readFileSync } from "node:fs";
import { parseEmailProviders } from "./emailProviders.js";
import { readHashKey } from "./hashKey.js";
import { parseIdCheck, type IdCheckConfig } from "./idCheck.js";
import type { PushConfig } from "./push.js";
import { parseRelay, type Relay } from "./relay.js";

export interface Config {
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  /** Prints OTP codes to the log and returns them in the API response. Never enable in production. */
  devOtp: boolean;
  /** Pepper for hashing OTP codes at rest. */
  otpPepper: string;
  /** For hashes of what could be guessed, like ID card numbers. From a file that isn't backed up with the database (see hashKey.ts). */
  hashKey?: Buffer | null;
  matrix: {
    /** URL the API uses to reach Synapse (inside the compose network). */
    internalUrl: string;
    /** URL the apps use to reach Synapse. */
    publicUrl: string;
    serverName: string;
    registrationSharedSecret: string;
    /** Secret for the internal admin bot's password. Users' chat passwords never derive from it. */
    passwordPepper: string;
  };
  /** Shared token the Synapse match-gate module uses to call /internal endpoints. */
  internalToken: string;
  /** Shown on the privacy and account-deletion pages. */
  contactEmail: string;
  /** The public website, for links in emails (e.g. https://example.com, no trailing slash). */
  siteUrl: string;
  /**
   * SMTP server for emailed sign-in codes, as one URL (e.g. Gmail with an app password:
   * smtps://user%40gmail.com:APP_PASSWORD@smtp.gmail.com:465). Unset = codes are only logged.
   */
  smtpUrl: string | null;
  /** Sender shown on sign-in emails, e.g. "Vindhu <noreply@example.com>". */
  mailFrom: string;
  /**
   * App-store review account: signing in with this email accepts this fixed 6-digit code and
   * sends no email, because reviewers can't read our inbox. Both must be set to take effect.
   */
  reviewEmail: string | null;
  reviewCode: string | null;
  /**
   * When set, the review account's interests only reach these accounts (our own test accounts);
   * to anyone else they look sent but go nowhere, so a reviewer never contacts real people.
   * Empty = no limit.
   */
  reviewContacts?: string[];
  /**
   * Our own test accounts, by email: Discover shows them only to each other and to the review
   * account, never to anyone else. They see everyone and otherwise work like any account.
   */
  hiddenEmails?: string[];
  /**
   * Test accounts for our own end-to-end testing: these emails get their sign-in code back in the
   * API response (and the apps fill it in) instead of by email. Leave empty in normal operation.
   */
  testEmails: string[];
  /**
   * More words or phrases to keep off profiles, on top of the built-in list (see
   * wordFilter.ts), for example in the local language.
   */
  blockedWords?: string[];
  /** Mail domains new accounts may use; existing accounts always keep working. Null or unset = any. */
  emailProviders?: string[] | null;
  /** Who may sign in to the moderation dashboard (/admin) with an emailed code. Empty = dashboard off. */
  adminEmails: string[];
  /**
   * The dashboard only answers requests from the server's own network (LAN, Docker, loopback) and
   * never through Cloudflare, unless this is true. Default false.
   */
  adminPublic?: boolean;
  /** Dashboard link in report notices. Defaults to the API's public URL + /admin. */
  adminUrl?: string | null;
  /**
   * Discord webhook that gets the notice when a report comes in, instead of the moderators' email.
   * Anyone who has this link can post to the channel, so it's a secret: never log it.
   */
  reportDiscordWebhook?: string | null;
  /** Phone notifications. Without a key for Apple or Google, that app simply doesn't offer them. */
  push?: PushConfig;
  /** The optional "Verified" badge. Unset = not offered. */
  idCheck?: IdCheckConfig | null;
  /** Stands between this server and Apple, Google, Discord and Didit. See relay.ts for "unusable". */
  relay?: Relay | "unusable" | null;
  /**
   * This container's default gateway (Docker's bridge address), read from /proc/net/route. Docker
   * hands some visitors' connections to Caddy from this address (IPv6 visitors to an IPv4-only
   * network, for one), so it never counts as the server's own network. Null when unknown.
   */
  dockerGateway?: string | null;
}

/** The IPv4 default gateway from /proc/net/route (Linux), or null. */
export function readDefaultGateway(routes: string | null = readFileOrNull("/proc/net/route")): string | null {
  for (const line of (routes ?? "").split("\n").slice(1)) {
    const [, destination, gateway] = line.trim().split(/\s+/);
    if (destination !== "00000000" || !gateway || !/^[0-9A-Fa-f]{8}$/.test(gateway)) continue;
    // Little-endian hex: 0100A8C0 is 192.168.0.1.
    const n = parseInt(gateway, 16);
    if (n === 0) continue;
    return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24].join(".");
  }
  return null;
}

function readFileOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export function loadConfig(): Config {
  const devOtp = process.env.DEV_OTP === "true";
  // Dev defaults only apply when DEV_OTP is on, so a production deploy fails fast on missing secrets.
  const dev = (v: string) => (devOtp ? v : undefined);
  return {
    port: Number(process.env.PORT ?? 8080),
    databaseUrl: required("DATABASE_URL", dev("postgres://vindhu:vindhu@localhost:5432/vindhu")),
    jwtSecret: required("JWT_SECRET", dev("dev-jwt-secret-change-me")),
    devOtp,
    otpPepper: required("OTP_PEPPER", dev("dev-otp-pepper")),
    hashKey: readHashKey(process.env.HASH_KEY_FILE),
    matrix: {
      internalUrl: required("MATRIX_INTERNAL_URL", dev("http://localhost:8008")),
      publicUrl: required("MATRIX_PUBLIC_URL", dev("http://localhost:8008")),
      serverName: required("MATRIX_SERVER_NAME", dev("vindhu.local")),
      registrationSharedSecret: required("MATRIX_REGISTRATION_SHARED_SECRET", dev("dev-registration-secret")),
      passwordPepper: required("MATRIX_PASSWORD_PEPPER", dev("dev-matrix-password-pepper")),
    },
    internalToken: required("INTERNAL_TOKEN", dev("dev-internal-token")),
    contactEmail: process.env.CONTACT_EMAIL ?? "privacy@example.com",
    siteUrl: (process.env.SITE_URL ?? "https://vindhu.date").replace(/\/+$/, ""),
    smtpUrl: process.env.SMTP_URL || null,
    mailFrom: process.env.MAIL_FROM ?? `Vindhu <${process.env.CONTACT_EMAIL ?? "noreply@example.com"}>`,
    reviewEmail: process.env.REVIEW_EMAIL?.trim().toLowerCase() || null,
    reviewCode: /^\d{6}$/.test(process.env.REVIEW_CODE ?? "") ? process.env.REVIEW_CODE! : null,
    reviewContacts: (process.env.REVIEW_CONTACTS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
    hiddenEmails: (process.env.HIDDEN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
    testEmails: (process.env.TEST_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
    adminEmails: (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
    blockedWords: (process.env.BLOCKED_WORDS ?? "").split(",").map((w) => w.trim()).filter(Boolean),
    emailProviders: parseEmailProviders(process.env.EMAIL_PROVIDERS),
    adminPublic: process.env.ADMIN_PUBLIC === "true",
    adminUrl: process.env.ADMIN_URL || null,
    reportDiscordWebhook: parseDiscordWebhook(process.env.REPORT_DISCORD_WEBHOOK),
    push: parsePush(process.env),
    idCheck: parseIdCheck(process.env),
    relay: parseRelay(process.env),
    dockerGateway: readDefaultGateway(),
  };
}

/** A Discord webhook link, or null when it's empty or anything else (a report must not go to a wrong address). */
export function parseDiscordWebhook(value: string | undefined): string | null {
  const link = value?.trim() ?? "";
  return /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/.test(link) ? link : null;
}

/** Both keys are files, named here: they never belong in the settings themselves. */
export function parsePush(env: Record<string, string | undefined>): PushConfig {
  const [keyFile, keyId, teamId, serviceAccountFile] = [env.APNS_KEY_FILE, env.APNS_KEY_ID, env.APNS_TEAM_ID, env.FCM_SERVICE_ACCOUNT_FILE].map((v) => v?.trim() ?? "");
  return {
    apns: keyFile && keyId && teamId ? { keyFile, keyId, teamId } : null,
    fcm: serviceAccountFile ? { serviceAccountFile } : null,
    appId: env.APP_ID?.trim() || "org.vindhu.app",
    direct: env.PUSH_DIRECT?.trim() === "true",
  };
}
