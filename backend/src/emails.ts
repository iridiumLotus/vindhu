import { escapeHtml } from "./pages.js";

/** An email: a plain-text part plus a branded HTML part. The logo is added when it is sent. */
export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

/** Content-ID of the inline logo (see SmtpMailer). */
export const LOGO_CID = "logo@vindhu.date";

/** `site` is the website named at the bottom (each server its own). */
export function signInEmail(code: string, ttlMinutes: number, site = "https://vindhu.date"): EmailContent {
  if (!/^\d{6}$/.test(code)) throw new Error("sign-in codes are six digits");
  const subject = `Your Vindhu code is ${code}`;
  const text =
    `Your Vindhu sign-in code is ${code}\n\n` +
    `Enter it in the Vindhu app. It expires in ${ttlMinutes} minutes.\n\n` +
    `Never give this code to anyone. Only use it in the Vindhu app.\n\n` +
    `If you didn't ask for this code, you can ignore this email. Someone may have typed your address by mistake.\n\n` +
    `Vindhu · ${site}`;

  // The code is text, not a picture, so it shows at once and can be copied.
  // Table layout and inline styles, so it looks the same in Gmail, Outlook, Apple Mail and Proton.
  // The <style> block only adds dark mode for the apps that support it.
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${subject}</title>
<style>
  @media (prefers-color-scheme: dark) {
    .bg { background: #120A1A !important; }
    .card { background: #1F1429 !important; border-color: #3A2A4A !important; }
    .title { color: #FFFFFF !important; }
    .muted { color: #CBB9DA !important; }
    .link { color: #D9A7FF !important; }
  }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:#F6F0FA;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your code is ${code}. It expires in ${ttlMinutes} minutes.</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6F0FA;">
<tr><td align="center" style="padding:20px 16px;">
  <table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:400px;background:#FFFFFF;border:1px solid #EADCF5;border-radius:20px;">
  <tr><td align="center" style="padding:24px 20px 22px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans',Helvetica,Arial,sans-serif;">
    <img src="cid:${LOGO_CID}" width="48" height="48" alt="Vindhu" style="display:block;width:48px;height:48px;border:0;border-radius:12px;">
    <h1 class="title" style="margin:12px 0 4px;font-size:20px;line-height:26px;font-weight:700;color:#22102F;">Your sign-in code</h1>
    <p class="muted" style="margin:0 0 14px;font-size:15px;line-height:22px;color:#6B5A78;">Enter it in the Vindhu app.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;">
    <tr><td align="center" bgcolor="#6E2FA6" style="padding:12px 22px 12px 28px;border-radius:14px;background:#6E2FA6;font-family:'SF Mono',Menlo,Consolas,'Roboto Mono',monospace;font-size:32px;line-height:40px;font-weight:700;letter-spacing:6px;white-space:nowrap;color:#FFFFFF;-webkit-user-select:all;user-select:all;">${code}</td></tr>
    </table>
    <p class="muted" style="margin:14px 0 0;font-size:14px;line-height:21px;color:#6B5A78;">It expires in ${ttlMinutes} minutes.</p>
    <p class="muted" style="margin:10px 0 0;font-size:14px;line-height:21px;color:#6B5A78;">Never give this code to anyone. Only use it in the Vindhu app.</p>
    <p class="muted" style="margin:10px 0 0;font-size:13px;line-height:20px;color:#8A7A96;">If you didn't ask for this code, you can ignore this email. Someone may have typed your address by mistake.</p>
  </td></tr>
  </table>
  <p class="muted" style="margin:14px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:18px;color:#8A7A96;">
    Vindhu · Find a life partner, privately. · <a class="link" href="${escapeHtml(site)}" style="color:#6E2FA6;text-decoration:none;">${escapeHtml(new URL(site).host)}</a>
  </p>
</td></tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}
