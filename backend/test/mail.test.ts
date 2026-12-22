import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SmtpMailer } from "../src/mail.js";

const from = "Test <noreply@example.test>";
// Made up: no real account.
const auth = "user%40example.test:not-a-real-password";
const repoRoot = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

// Every outside call a test makes is recorded here; a test fails if there is any.
let unexpected: string[] = [];

function forbid(target: object, method: string, label: string): void {
  vi.spyOn(target as Record<string, (...args: unknown[]) => unknown>, method).mockImplementation(() => {
    unexpected.push(label);
    throw new Error(`unexpected ${label}`);
  });
}

beforeEach(() => {
  unexpected = [];
  // Only the loopback server a test starts itself may be reached, and no name is ever looked up
  // (the ?service= presets below swap in real provider host names, but nothing is sent to them).
  const realConnect = net.connect;
  vi.spyOn(net, "connect").mockImplementation(((...args: unknown[]) => {
    const opts = args[0];
    if (opts && typeof opts === "object" && (opts as { host?: unknown }).host === "127.0.0.1") {
      return (realConnect as (...a: unknown[]) => net.Socket).apply(net, args);
    }
    unexpected.push(`connect ${JSON.stringify(opts)}`);
    throw new Error("unexpected connection");
  }) as typeof net.connect);
  forbid(tls, "connect", "TLS connection");
  // server.listen("127.0.0.1") goes through dns.lookup with the IP literal; any name is refused.
  const realLookup = dns.lookup;
  vi.spyOn(dns, "lookup").mockImplementation(((...args: unknown[]) => {
    if (typeof args[0] === "string" && net.isIP(args[0])) return (realLookup as (...a: unknown[]) => void).apply(dns, args);
    unexpected.push(`dns.lookup ${String(args[0])}`);
    throw new Error("unexpected name lookup");
  }) as typeof dns.lookup);
  forbid(dns.Resolver.prototype, "resolve4", "Resolver.resolve4");
  forbid(dns.Resolver.prototype, "resolve6", "Resolver.resolve6");
  // The mail library only opens files through createReadStream; nothing outside the repo may be read.
  const realCreateReadStream = fs.createReadStream;
  vi.spyOn(fs, "createReadStream").mockImplementation(((file: fs.PathLike, ...rest: unknown[]) => {
    const target = path.resolve(file instanceof URL ? fileURLToPath(file) : String(file));
    if (target === repoRoot || target.startsWith(repoRoot + path.sep)) {
      return (realCreateReadStream as (...a: unknown[]) => fs.ReadStream)(file, ...rest);
    }
    unexpected.push(`open ${target}`);
    throw new Error("unexpected file open");
  }) as typeof fs.createReadStream);
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});

type Settings = { secure?: unknown; port?: unknown; requireTLS?: boolean; ignoreTLS?: boolean; opportunisticTLS?: boolean };

/** The transport's final options, the ones each SMTP connection is opened with. */
function settingsOf(mailer: SmtpMailer): Settings {
  return (mailer as unknown as { transport: { transporter: { options: Settings } } }).transport.transporter.options;
}

interface FakeSmtp {
  port: number;
  lines: string[];
  close(): Promise<void>;
}

/** A plaintext SMTP server on 127.0.0.1 that answers each command with `reply(VERB)`. */
async function fakeSmtp(reply: (verb: string) => string): Promise<FakeSmtp> {
  const lines: string[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setEncoding("utf8");
    socket.write("220 127.0.0.1 ESMTP test\r\n");
    let buffered = "";
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      let end: number;
      while ((end = buffered.indexOf("\r\n")) >= 0) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        lines.push(line);
        if (!socket.destroyed) socket.write(reply(line.split(" ")[0].toUpperCase()));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    lines,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

describe("SmtpMailer never sends without TLS", () => {
  it.each([
    `smtp://${auth}@127.0.0.1:587`,
    `smtp://${auth}@127.0.0.1:465`,
    `smtp://${auth}@127.0.0.1:587?requireTLS=false&ignoreTLS=true`,
    `smtp://${auth}@127.0.0.1:587?opportunisticTLS=true`,
    `smtp://${auth}@127.0.0.1:2525?pool=true`,
    `smtps://${auth}@127.0.0.1?service=Outlook365`,
    `smtps://${auth}@127.0.0.1:465?url=${encodeURIComponent("smtp://127.0.0.1:25")}`,
    "direct:",
  ])("requires STARTTLS for a session that starts in plaintext: %s", (url) => {
    const settings = settingsOf(new SmtpMailer(url, from));
    expect(settings.requireTLS).toBe(true);
    expect(settings.ignoreTLS).toBe(false);
    expect(settings.opportunisticTLS).toBe(false);
  });

  it.each([
    `smtp://${auth}@127.0.0.1:587`,
    `smtps://${auth}@127.0.0.1:465`,
    `smtp://${auth}@127.0.0.1:587?tls.rejectUnauthorized=false`,
    `smtps://${auth}@127.0.0.1:465?tls.rejectUnauthorized=false&tls.minVersion=TLSv1`,
    `smtps://${auth}@127.0.0.1?service=Outlook365`,
  ])("always checks the certificate and needs TLS 1.2 or later: %s", (url) => {
    const settings = settingsOf(new SmtpMailer(url, from)) as { tls?: Record<string, unknown> };
    expect(settings.tls?.rejectUnauthorized).toBe(true);
    expect(settings.tls?.minVersion).toBe("TLSv1.2");
  });

  it.each([
    `smtps://${auth}@127.0.0.1:465`,
    `smtps://${auth}@127.0.0.1:2465`,
    `smtp://${auth}@127.0.0.1?service=Gmail`,
  ])("leaves a session that starts in TLS as it was: %s", (url) => {
    const settings = settingsOf(new SmtpMailer(url, from));
    expect(Boolean(settings.secure) || (settings.secure === undefined && Number(settings.port) === 465)).toBe(true);
    expect(settings.requireTLS).toBeUndefined();
  });

  it.each(["smtp.example.test:587", "http://127.0.0.1:587", " smtp://127.0.0.1:587", "127.0.0.1", ""])(
    "still refuses an SMTP_URL that is not an SMTP URL: %j",
    (url) => {
      expect(() => new SmtpMailer(url, from)).toThrow();
    },
  );

  it("does not log in or send when the server's EHLO reply leaves out STARTTLS", async () => {
    const server = await fakeSmtp((verb) => {
      if (verb === "EHLO") return "250-127.0.0.1\r\n250 AUTH PLAIN LOGIN\r\n";
      if (verb === "STARTTLS") return "502 5.5.1 Not available\r\n";
      if (verb === "QUIT") return "221 Bye\r\n";
      return "250 OK\r\n";
    });
    try {
      const mailer = new SmtpMailer(`smtp://${auth}@127.0.0.1:${server.port}`, from);
      await expect(mailer.send("someone@example.test", "Your code: 123456", "Your code is 123456")).rejects.toThrow();
    } finally {
      await server.close();
    }
    expect(server.lines.filter((line) => /^(HELO|AUTH|MAIL|RCPT|DATA)\b/i.test(line))).toEqual([]);
    expect(server.lines.some((line) => line.includes("123456"))).toBe(false);
  });

  it("does not fall back to a plaintext HELO session when the server rejects EHLO", async () => {
    const server = await fakeSmtp((verb) => {
      if (verb === "EHLO") return "502 5.5.2 Not supported\r\n";
      if (verb === "HELO") return "250 127.0.0.1\r\n";
      if (verb === "QUIT") return "221 Bye\r\n";
      return "250 OK\r\n";
    });
    try {
      const mailer = new SmtpMailer(`smtp://${auth}@127.0.0.1:${server.port}`, from);
      await expect(mailer.send("someone@example.test", "Your code: 123456", "Your code is 123456")).rejects.toThrow();
    } finally {
      await server.close();
    }
    expect(server.lines.filter((line) => /^(HELO|AUTH|MAIL|RCPT|DATA)\b/i.test(line))).toEqual([]);
    expect(server.lines.some((line) => line.includes("123456"))).toBe(false);
  });
});
