import nodemailer from "nodemailer";
import { EMAIL_LOGO_PNG_BASE64 } from "./emailLogo.js";
import { LOGO_CID } from "./emails.js";

/** An image attached to the email and shown in its HTML part as `cid:<cid>`. */
export interface InlineImage {
  cid: string;
  filename: string;
  contentType: string;
  content: Buffer;
}

/**
 * Sends email. `html` is optional; `text` is always sent as the plain-text part. `headers` are
 * extra headers we set ourselves (e.g. List-Unsubscribe), never user input.
 * `images` are shown by the HTML part; the logo is always added to it.
 */
export interface Mailer {
  send(to: string, subject: string, text: string, html?: string, headers?: Record<string, string>, images?: InlineImage[]): Promise<void>;
}

/** Local development: prints the email instead of sending it. */
export class LogMailer implements Mailer {
  async send(to: string, subject: string, text: string): Promise<void> {
    console.log(`[mail] to ${to}: ${subject} | ${text}`);
  }
}

const logo = Buffer.from(EMAIL_LOGO_PNG_BASE64, "base64");

/**
 * Any SMTP server, configured with one URL, e.g. an account with an app password:
 * smtps://user%40example.com:APP_PASSWORD@smtp.example.com:465
 */
type TransportSettings = {
  secure?: unknown;
  port?: unknown;
  requireTLS?: boolean;
  ignoreTLS?: boolean;
  opportunisticTLS?: boolean;
  tls?: Record<string, unknown>;
};

export class SmtpMailer implements Mailer {
  private readonly transport: ReturnType<typeof nodemailer.createTransport>;

  constructor(url: string, private readonly from: string) {
    this.transport = nodemailer.createTransport(url);
    // Sign-in codes and the SMTP password must never go out unencrypted. A session that doesn't
    // start in TLS (smtp://, or a ?service= preset with secure off) only switches to TLS when the
    // server's EHLO reply lists STARTTLS, so anyone on the path who removes that line would get the
    // password and the mail in plaintext. requireTLS makes such a session use STARTTLS or fail.
    // These are the transport's final options (URL and preset merged), the object every connection
    // is opened with, and "starts in TLS" is decided the way the connection decides it: secure set,
    // or secure unset and port 465. Sessions that start in TLS are left as they were.
    // ignoreTLS and opportunisticTLS (from the URL or a preset) are cleared too, so nothing can
    // talk the session out of STARTTLS, whatever the mail library's version does with both set.
    const options = (this.transport.transporter as unknown as { options: TransportSettings }).options;
    const startsInTls = Boolean(options.secure) || (options.secure === undefined && Number(options.port) === 465);
    if (!startsInTls) Object.assign(options, { requireTLS: true, ignoreTLS: false, opportunisticTLS: false });
    // And the TLS itself must be real: a checked certificate (whatever the URL says) and TLS 1.2 or later.
    options.tls = { ...(options.tls ?? {}), rejectUnauthorized: true, minVersion: "TLSv1.2" };
    // Sign-in and report requests wait for the mail server: a stalled one mustn't hold them for
    // minutes (the library's defaults are 2 and 10).
    Object.assign(options, { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 });
  }

  async send(to: string, subject: string, text: string, html?: string, headers?: Record<string, string>, images: InlineImage[] = []): Promise<void> {
    // The recipient is a single address that already passed normalizeEmail. Images are attached
    // inline (cid:) so mail apps show them without loading remote content.
    await this.transport.sendMail({
      from: this.from,
      to,
      subject,
      text,
      ...(headers ? { headers } : {}),
      ...(html
        ? {
            html,
            attachments: [{ filename: "vindhu.png", content: logo, contentType: "image/png", cid: LOGO_CID }, ...images].map((image) => ({
              ...image,
              contentDisposition: "inline" as const,
            })),
          }
        : {}),
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }
}

/**
 * Lowercases and checks a plain address (name@domain.tld). Deliberately strict: no quoted
 * local parts, comments or display names, so nothing unusual ever reaches the mail library.
 */
export function normalizeEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  if (email.length > 254) return null;
  return /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(email) ? email : null;
}
