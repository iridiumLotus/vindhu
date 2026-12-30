import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { migrate, pgDb } from "./db.js";
import { HashKeyError, useHashKey } from "./hashKey.js";
import { openIdChecker } from "./idCheck.js";
import { SynapseAdmin } from "./matrix.js";
import { LogMailer, SmtpMailer } from "./mail.js";
import { LogPushSender, openPushSenders } from "./push.js";

const config = loadConfig();
const db = pgDb(config.databaseUrl);

for (let attempt = 1; ; attempt++) {
  try {
    await migrate(db);
    break;
  } catch (e) {
    if (attempt >= 30) throw e;
    console.log(`database not ready (${(e as Error).message}), retrying...`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Not among the tries above: without the right key it mustn't start at all.
try {
  await useHashKey(db, config.hashKey ?? null);
} catch (e) {
  if (!(e instanceof HashKeyError)) throw e;
  console.error(`${e.message} Refusing to start.`);
  process.exit(1);
}

if (config.devOtp) console.warn("DEV_OTP is on: OTP codes are returned by the API. Never use this in production.");
if (config.testEmails.length > 0) {
  // Anyone who knows these addresses can sign in as them. Only for our own end-to-end tests.
  console.warn(`TEST_EMAILS is set (${config.testEmails.length} addresses get their sign-in code in the API response). Remove it after testing.`);
}

if (process.env.REPORT_DISCORD_WEBHOOK?.trim()) {
  // Never the link itself: anyone who has it can post to the channel.
  if (config.reportDiscordWebhook) console.log("REPORT_DISCORD_WEBHOOK is set: report notices go to Discord.");
  else console.warn("REPORT_DISCORD_WEBHOOK isn't a Discord webhook link, so report notices go by email.");
}

if (config.hiddenEmails?.length) {
  // A typo would leave a test account in everyone's Discover, so say how many were found.
  const [{ found }] = await db.query<{ found: number }>("SELECT count(*)::int AS found FROM users WHERE email = ANY($1)", [config.hiddenEmails]);
  console.log(`HIDDEN_EMAILS: ${found} of ${config.hiddenEmails.length} addresses have an account.`);
}
const shownContacts = (config.reviewContacts ?? []).filter((e) => !config.hiddenEmails?.includes(e)).length;
// They never count as away, so nothing else would take them out of Discover.
if (shownContacts) console.warn(`REVIEW_CONTACTS: ${shownContacts} of ${config.reviewContacts!.length} addresses aren't in HIDDEN_EMAILS, so everyone sees them in Discover.`);

// Without a mail server, sign-in codes would only be written to the log, where anyone who can read
// the logs could sign in as anyone. Refuse to start unless this is a development setup.
if (!config.smtpUrl && !config.devOtp) {
  console.error("SMTP_URL is not set. Set it (or DEV_OTP=true for local development only); refusing to start.");
  process.exit(1);
}
const mailer = config.smtpUrl ? new SmtpMailer(config.smtpUrl, config.mailFrom) : new LogMailer();

const push = openPushSenders(config.push!, config.relay ?? null);
if (process.env.APNS_KEY_FILE?.trim() && !config.push!.apns) {
  console.warn("APNS_KEY_FILE also needs APNS_KEY_ID and APNS_TEAM_ID, so there are no iOS notifications.");
}
if (config.devOtp) {
  push.ios ??= new LogPushSender("ios");
  push.android ??= new LogPushSender("android");
}
console.log(`Notifications: ${Object.keys(push).join(", ") || "off (no APNS_* or FCM_* settings)"}.`);

const idChecker = openIdChecker(config.idCheck ?? null, config.relay ?? null);
if (idChecker && !config.hashKey) console.warn("ID checks need HASH_KEY_FILE (see docs/SELF_HOSTING.md). Until then no new ones start, and the ones there were are still deleted.");
console.log(`ID checks: ${idChecker && config.hashKey ? `through ${idChecker.by}, at most ${config.idCheck!.monthly} a month` : "off"}.`);

const app = await buildApp({ db, config, matrix: new SynapseAdmin(config.matrix), mailer, push, idChecker, logger: true });
await app.listen({ host: "0.0.0.0", port: config.port });
