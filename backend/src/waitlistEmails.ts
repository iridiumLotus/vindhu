import { LOGO_CID, type EmailContent } from "./emails.js";

/** Emails for the "tell me when it's out" list on the website. */

export type Platform = "android" | "ios";

export const PLATFORMS: readonly Platform[] = ["android", "ios"];
export const PLATFORM_NAMES: Record<Platform, string> = { android: "Android", ios: "iPhone" };

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** "Android", "iPhone" or "Android and iPhone". */
export function platformList(platforms: readonly Platform[]): string {
  return PLATFORMS.filter((p) => platforms.includes(p)).map((p) => PLATFORM_NAMES[p]).join(" and ");
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans',Helvetica,Arial,sans-serif";

/**
 * The branded frame shared by the list emails: logo, title, text, a big button, small print.
 * Table layout and inline styles so it looks the same in Gmail, Outlook, Apple Mail and Proton;
 * the <style> block only adds dark mode for the apps that support it.
 */
function brandedEmail(o: {
  subject: string;
  preheader: string;
  title: string;
  /** Paragraphs above the button (plain text, escaped here). */
  intro: string[];
  button: { label: string; url: string };
  /** Small print under the button (HTML, already safe). */
  smallHtml: string[];
  /** The website named at the bottom. */
  site: string;
}): string {
  const url = escapeHtml(o.button.url);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(o.subject)}</title>
<style>
  @media (prefers-color-scheme: dark) {
    .bg { background: #120A1A !important; }
    .card { background: #1F1429 !important; border-color: #3A2A4A !important; }
    .title { color: #FFFFFF !important; }
    .body { color: #E9DFF2 !important; }
    .muted { color: #CBB9DA !important; }
    .link { color: #D9A7FF !important; }
    .rule { border-color: #3A2A4A !important; }
  }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:#F6F0FA;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(o.preheader)}</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6F0FA;">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:460px;background:#FFFFFF;border:1px solid #EADCF5;border-radius:24px;">
  <tr><td align="center" style="padding:36px 28px 30px;font-family:${FONT};">
    <img src="cid:${LOGO_CID}" width="64" height="64" alt="Vindhu" style="display:block;width:64px;height:64px;border:0;border-radius:15px;">
    <h1 class="title" style="margin:20px 0 12px;font-size:23px;line-height:30px;font-weight:700;color:#22102F;">${escapeHtml(o.title)}</h1>
    ${o.intro.map((p) => `<p class="body" style="margin:0 0 12px;font-size:16px;line-height:24px;color:#3D2A4D;">${escapeHtml(p)}</p>`).join("\n    ")}
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px auto 4px;">
    <tr><td align="center" bgcolor="#7E3CC0" style="border-radius:999px;background:#7E3CC0;background-image:linear-gradient(135deg,#7E3CC0,#B3428A);">
      <a href="${url}" target="_blank" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;">${escapeHtml(o.button.label)}</a>
    </td></tr>
    </table>
    <p class="muted" style="margin:16px 0 0;font-size:12px;line-height:18px;color:#8A7A96;">Button not working? Copy this link into your browser:<br><a class="link" href="${url}" style="color:#6E2FA6;word-break:break-all;">${url}</a></p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 0;"><tr><td class="rule" style="border-top:1px solid #EADCF5;font-size:0;line-height:0;">&nbsp;</td></tr></table>
    ${o.smallHtml.map((p) => `<p class="muted" style="margin:16px 0 0;font-size:13px;line-height:20px;color:#6B5A78;">${p}</p>`).join("\n    ")}
  </td></tr>
  </table>
  <p class="muted" style="margin:20px 0 0;font-family:${FONT};font-size:12px;line-height:18px;color:#8A7A96;">
    Vindhu · Find a life partner, privately. · <a class="link" href="${escapeHtml(o.site)}" style="color:#6E2FA6;text-decoration:none;">${escapeHtml(new URL(o.site).host)}</a>
  </p>
</td></tr>
</table>
</body>
</html>`;
}

/** Sent after someone leaves their email on the website: one tap to confirm it's really theirs. */
export function waitlistConfirmEmail(platforms: readonly Platform[], confirmUrl: string, site = "https://vindhu.date"): EmailContent {
  const host = new URL(site).host;
  const which = platformList(platforms);
  const subject = "Confirm your email for Vindhu";
  const text =
    `Confirm your email\n\n` +
    `You asked to hear when the Vindhu beta opens on ${which}. Open this link to confirm it's your email:\n\n` +
    `${confirmUrl}\n\n` +
    `We'll send you one email when it opens, and that's it. No newsletters.\n\n` +
    `Didn't sign up on ${host}? Ignore this email and you won't hear from us again. ` +
    `Unconfirmed addresses are deleted after 7 days.\n\n` +
    `Vindhu · ${site}`;
  const html = brandedEmail({
    site,
    subject,
    preheader: `One tap and we'll tell you when Vindhu opens on ${which}.`,
    title: "Confirm your email",
    intro: [`You asked to hear when the Vindhu beta opens on ${which}.`, "Tap the button to confirm it's your email."],
    button: { label: "Confirm my email", url: confirmUrl },
    smallHtml: [
      "We'll send you one email when it opens, and that's it. No newsletters.",
      `Didn't sign up on ${escapeHtml(host)}? Ignore this email and you won't hear from us again. Unconfirmed addresses are deleted after 7 days.`,
    ],
  });
  return { subject, text, html };
}

/**
 * The one announcement: the beta is open on `platform`. `stillWaitingFor` is the other platform
 * when the person asked about both (they stay on that list and get a way off it).
 */
export function waitlistLaunchEmail(
  platform: Platform,
  link: string,
  unsubscribeUrl: string,
  stillWaitingFor: Platform | null,
  site = "https://vindhu.date",
): EmailContent {
  const name = PLATFORM_NAMES[platform];
  const subject = `Vindhu is ready on ${name}`;
  const how =
    platform === "android"
      ? "Join the beta on your phone, with the same Google account you use for Google Play."
      : "You'll need Apple's free TestFlight app. The link shows you how to get it.";
  const after = stillWaitingFor
    ? `This was your one email about ${name}. We'll email you once more when Vindhu opens on ${PLATFORM_NAMES[stillWaitingFor]}.`
    : "This was your one email from us, and your address is now deleted from our list.";
  const text =
    `Vindhu is ready on ${name}\n\n` +
    `You asked us to tell you when the Vindhu beta opens on ${name}. It's open now, and it's free.\n\n` +
    `${how}\n\n` +
    `Get Vindhu: ${link}\n\n` +
    `${after}\n` +
    (stillWaitingFor ? `Don't want that email? Remove yourself from the list: ${unsubscribeUrl}\n` : "") +
    `\nVindhu · ${site}`;
  const html = brandedEmail({
    site,
    subject,
    preheader: "The beta is open. Free to chat once you match, and your chats are end-to-end encrypted.",
    title: `Vindhu is ready on ${name}`,
    intro: [`You asked us to tell you when the Vindhu beta opens on ${name}. It's open now, and it's free.`, how],
    button: { label: "Get Vindhu", url: link },
    smallHtml: [
      escapeHtml(after) +
        (stillWaitingFor
          ? ` <a class="link" href="${escapeHtml(unsubscribeUrl)}" style="color:#6E2FA6;">Remove me from the list</a>`
          : ""),
    ],
  });
  return { subject, text, html };
}
