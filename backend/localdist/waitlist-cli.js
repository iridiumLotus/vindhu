/**
 * The "tell me when it's out" list, from the server's shell:
 *
 *   node --env-file=api.env dist/waitlist-cli.js count
 *   node --env-file=api.env dist/waitlist-cli.js test-confirm you@example.com
 *   node --env-file=api.env dist/waitlist-cli.js test android|ios you@example.com [--link URL]
 *   node --env-file=api.env dist/waitlist-cli.js send android|ios [--link URL] [--limit N]
 *
 * `test` and `test-confirm` send one sample email to you and don't touch the list. `send` emails
 * everyone confirmed for that platform (one every 2 seconds) and takes them off its list.
 * The link defaults to the website (SITE_URL).
 */
import { loadConfig } from "./config.js";
import { pgDb } from "./db.js";
import { LogMailer, SmtpMailer, normalizeEmail } from "./mail.js";
import { notifyWaitlist, waitlistCounts } from "./waitlist.js";
import { waitlistConfirmEmail, waitlistLaunchEmail } from "./waitlistEmails.js";
const [command, ...rest] = process.argv.slice(2);
function option(name) {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest[i + 1] : undefined;
}
function platformArg(v) {
    if (v === "android" || v === "ios")
        return v;
    throw new Error("platform must be android or ios");
}
function emailArg(v) {
    const email = normalizeEmail(v ?? "");
    if (!email)
        throw new Error("give an email address");
    return email;
}
function mailerFromEnv() {
    const url = process.env.SMTP_URL;
    if (!url) {
        console.warn("SMTP_URL is not set: printing the email instead of sending it.");
        return new LogMailer();
    }
    return new SmtpMailer(url, process.env.MAIL_FROM ?? "Vindhu <noreply@example.com>");
}
const siteUrl = (process.env.SITE_URL ?? "https://vindhu.date").replace(/\/+$/, "");
async function main() {
    switch (command) {
        case "test-confirm": {
            const to = emailArg(rest[0]);
            const m = waitlistConfirmEmail(["android", "ios"], `${siteUrl}/notify/confirm?id=00000000-0000-0000-0000-000000000000&t=sample`, siteUrl);
            await mailerFromEnv().send(to, m.subject, m.text, m.html);
            console.log(`sent a sample confirmation email to ${to} (its link is a sample and won't work)`);
            return;
        }
        case "test": {
            const platform = platformArg(rest[0]);
            const to = emailArg(rest[1]);
            const link = option("link") ?? siteUrl;
            const unsubscribe = `${siteUrl}/notify/unsubscribe?id=00000000-0000-0000-0000-000000000000&t=sample`;
            const m = waitlistLaunchEmail(platform, link, unsubscribe, platform === "android" ? "ios" : null, siteUrl);
            await mailerFromEnv().send(to, m.subject, m.text, m.html, {
                "List-Unsubscribe": `<${unsubscribe}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            });
            console.log(`sent a sample ${platform} launch email to ${to}, linking to ${link}`);
            return;
        }
        case "count":
        case "send": {
            const config = loadConfig();
            const db = pgDb(config.databaseUrl);
            try {
                if (command === "count") {
                    console.log(await waitlistCounts(db));
                    return;
                }
                const platform = platformArg(rest[0]);
                const link = option("link") ?? config.siteUrl;
                const limit = option("limit") ? Number(option("limit")) : undefined;
                const mailer = config.smtpUrl ? new SmtpMailer(config.smtpUrl, config.mailFrom) : new LogMailer();
                const result = await notifyWaitlist({ db, config, mailer }, platform, link, { limit, delayMs: 2000, log: console.log });
                console.log(result);
                if (result.failed)
                    process.exitCode = 1;
            }
            finally {
                await db.close();
            }
            return;
        }
        default:
            console.log("usage: waitlist-cli count | test-confirm EMAIL | test android|ios EMAIL [--link URL] | send android|ios [--link URL] [--limit N]");
            process.exitCode = 2;
    }
}
main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
});
//# sourceMappingURL=waitlist-cli.js.map