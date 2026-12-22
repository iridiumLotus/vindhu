import { CODE_IMAGE, codeGif } from "./codeImage.js";
import type { InlineImage } from "./mail.js";
import { escapeHtml } from "./pages.js";

/** An email: a plain-text part plus a branded HTML part. The logo is added when it is sent. */
export interface EmailContent {
  subject: string;
  text: string;
  html: string;
  /** Images the HTML shows, besides the logo. */
  images?: InlineImage[];
}

/** Content-ID of the inline logo (see SmtpMailer). */
export const LOGO_CID = "logo@vindhu.date";
/** Content-ID of the animated code in the sign-in email. */
const CODE_CID = "code@vindhu.date";

/** `site` is the website named at the bottom (each server its own). */
export function signInEmail(code: string, ttlMinutes: number, site = "https://vindhu.date"): EmailContent {
  if (!/^\d{6}$/.test(code)) throw new Error("sign-in codes are six digits");
  const subject = `Your Vindhu code is ${code}`;
  const text =
    `Your Vindhu sign-in code is ${code}\n\n` +
    `Enter it in the Vindhu app. It expires in ${ttlMinutes} minutes.\n\n` +
    `If you didn't ask for this code, you can ignore this email. Someone may have typed your address by mistake.\n\n` +
    `Vindhu · ${site}`;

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
    .code { color: #E3BEFF !important; }
    .link { color: #D9A7FF !important; }
  }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:#F6F0FA;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your code is ${code}. It expires in ${ttlMinutes} minutes.</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6F0FA;">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:440px;background:#FFFFFF;border:1px solid #EADCF5;border-radius:24px;">
  <tr><td align="center" style="padding:36px 24px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans',Helvetica,Arial,sans-serif;">
    <img src="cid:${LOGO_CID}" width="64" height="64" alt="Vindhu" style="display:block;width:64px;height:64px;border:0;border-radius:15px;">
    <h1 class="title" style="margin:20px 0 6px;font-size:22px;line-height:28px;font-weight:700;color:#22102F;">Your sign-in code</h1>
    <p class="muted" style="margin:0 0 22px;font-size:15px;line-height:22px;color:#6B5A78;">Enter it in the Vindhu app.</p>
    <img src="cid:${CODE_CID}" width="${CODE_IMAGE.width}" height="${CODE_IMAGE.height}" alt="${code}" style="display:block;width:${CODE_IMAGE.width}px;height:${CODE_IMAGE.height}px;border:0;border-radius:16px;background:#6E2FA6;color:#FFFFFF;font-size:34px;line-height:64px;font-weight:700;">
    <p class="muted" style="margin:16px 0 2px;font-size:13px;line-height:20px;color:#6B5A78;">To copy it, use this one:</p>
    <p class="code" style="margin:0;font-family:'SF Mono',Menlo,Consolas,'Roboto Mono',monospace;font-size:22px;line-height:30px;font-weight:700;color:#6E2FA6;-webkit-user-select:all;user-select:all;">${code}</p>
    <p class="muted" style="margin:22px 0 0;font-size:14px;line-height:21px;color:#6B5A78;">It expires in ${ttlMinutes} minutes.</p>
    <p class="muted" style="margin:18px 0 0;font-size:13px;line-height:20px;color:#8A7A96;">If you didn't ask for this code, you can ignore this email. Someone may have typed your address by mistake.</p>
  </td></tr>
  </table>
  <p class="muted" style="margin:20px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:18px;color:#8A7A96;">
    Vindhu · Find a life partner, privately. · <a class="link" href="${escapeHtml(site)}" style="color:#6E2FA6;text-decoration:none;">${escapeHtml(new URL(site).host)}</a>
  </p>
</td></tr>
</table>
</body>
</html>`;
  const images = [{ cid: CODE_CID, filename: "code.gif", contentType: "image/gif", content: codeGif(code) }];
  return { subject, text, html, images };
}
