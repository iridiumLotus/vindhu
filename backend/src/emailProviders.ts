/**
 * Where new accounts may come from: big mail providers that make throwaway addresses hard to get.
 * It keeps temporary-mail sites out; it doesn't prove who someone is. EMAIL_PROVIDERS replaces it.
 * Apple's Hide My Email addresses on private.icloud.com and privaterelay.appleid.com are left out
 * on purpose: one person can make any number of them.
 */
export const DEFAULT_EMAIL_PROVIDERS = [
  "gmail.com", "googlemail.com",
  "icloud.com", "me.com", "mac.com",
  "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk", "msn.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.co.in", "ymail.com", "rocketmail.com",
  "proton.me", "protonmail.com", "pm.me",
];

/** EMAIL_PROVIDERS: empty = the list above, "any" = every address, otherwise a comma-separated list. */
export function parseEmailProviders(setting: string | undefined): string[] | null {
  const list = (setting ?? "").split(",").map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
  if (list.length === 0) return DEFAULT_EMAIL_PROVIDERS;
  return list.includes("any") ? null : list;
}

/** Whether a new account may use this (normalized) address. The whole domain counts, not its ending. */
export function acceptsProvider(email: string, providers: string[] | null | undefined): boolean {
  return !providers || providers.includes(email.slice(email.lastIndexOf("@") + 1));
}

const GMAIL = new Set(["gmail.com", "googlemail.com"]);
/**
 * Proton ignores dots, hyphens and underscores, and never gives such a spelling of a taken name to
 * anyone else (https://proton.me/support/change-username). It doesn't say the same about one name
 * at two of its domains, so those stay apart.
 */
export const PROTON_DOMAINS = ["proton.me", "protonmail.com", "protonmail.ch", "pm.me"];
const PROTON = new Set(PROTON_DOMAINS);
/** Providers where "name+anything" reaches name's inbox and a name can't contain a plus. */
const PLUS_TAGS = new Set([
  ...GMAIL, "icloud.com", "me.com", "mac.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk", "msn.com",
  ...PROTON,
]);

/**
 * One name for all the spellings of an address that reach the same inbox, so they count as one
 * account. People can sign in to an account with any spelling, so only rules the provider is known
 * to follow belong here: treating two people's addresses as one would let one into the other's account.
 */
export function inboxKey(email: string): string {
  const at = email.lastIndexOf("@");
  let name = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (PLUS_TAGS.has(domain)) name = name.split("+")[0]!;
  if (GMAIL.has(domain)) {
    name = name.replaceAll(".", "");
    domain = "gmail.com";
  }
  if (PROTON.has(domain)) name = name.replace(/[._-]/g, "");
  return name ? `${name}@${domain}` : email;
}
