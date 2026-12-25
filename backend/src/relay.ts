/**
 * The relay in deploy/relay/worker.js: requests to Apple, Google, Discord and Didit go through it, so
 * they see its address and not this server's.
 */
export type RelayPlace = "apple" | "google" | "google-auth" | "discord" | "didit";

/** On every answer that really comes from the place it was for. */
export const RELAY_MARK = "x-relay-answer";
const SAY_AGAIN_MS = 60 * 60_000;

class RelayError extends Error {}

export class Relay {
  private saidAt = -Infinity;

  constructor(readonly url: string, private readonly secret: string, private readonly warn: (message: string) => void = console.warn) {}

  get headers(): Record<string, string> {
    return { "x-relay-secret": this.secret, "user-agent": "vindhu" };
  }

  /** Throws unless this is the place's own answer: the relay or Cloudflare may have answered instead. */
  check(place: RelayPlace, mark: unknown, status: number): void {
    if (mark === place) return;
    this.say(`The relay didn't pass a request on to ${place}: ${status}${status === 404 ? " (is RELAY_SECRET the one it knows?)" : ""}`);
    throw new RelayError(`relay ${status}`);
  }

  /** A request that got no answer at all. Only the error's code: its message can hold the address. */
  failed(place: RelayPlace, e: unknown): void {
    if (e instanceof RelayError) return;
    const { code, name, cause } = (e ?? {}) as { code?: string; name?: string; cause?: { code?: string } };
    this.say(`The relay gave no answer for ${place}: ${cause?.code ?? code ?? name ?? "unknown error"}`);
  }

  private say(message: string): void {
    const now = Date.now();
    if (now - this.saidAt <= SAY_AGAIN_MS) return;
    this.saidAt = now;
    this.warn(message);
  }
}

/**
 * null: no relay is set up. "unusable": one is meant to be, but the settings are wrong. Then nothing
 * is sent at all, rather than straight from this server.
 */
export function parseRelay(env: Record<string, string | undefined>): Relay | "unusable" | null {
  const url = env.RELAY_URL?.trim() ?? "";
  const secret = env.RELAY_SECRET?.trim() ?? "";
  if (!url && !secret) return null;
  if (!URL.canParse(url) || !/^(?:https:\/\/[a-z0-9.-]+|http:\/\/127\.0\.0\.1)(?::\d+)?\/?$/i.test(url) || !/^[\w-]{32,200}$/.test(secret)) return "unusable";
  return new Relay(url.replace(/\/$/, ""), secret);
}
