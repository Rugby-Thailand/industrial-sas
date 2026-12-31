/**
 * The customer's link to a quotation. The server and the customer's page both
 * use this file, so it stays small.
 */

/** 32 random bytes in base64url. Anything else is not worth a look. */
const CODE = /^[A-Za-z0-9_-]{43}$/;
export const CODE_BYTES = 32;
export const isLinkCode = (text: string) => CODE.test(text);

/**
 * Where the page is. The code comes after `#`: no server, no log and no other
 * page ever gets it, and a program that opens links for a preview finds a page
 * without a quotation.
 */
export const QUOTATION_PATH = "/quotation";
/** Where the page gets a file, on the site address of Convex. */
export const QUOTATION_FILE_PATH = "/quotation/file";

const TEN_MINUTES = 10 * 60_000;
export const LINK_LIMITS = {
  /** Codes one person makes. */
  make: { key: "sales.quotationLink", limit: 30, windowMs: TEN_MINUTES },
  /** Codes of one open link: on paper, in LINE and in a mail each has its own. */
  codes: 100,
  /** How often one link is opened, its files included: many may share it. */
  looks: { limit: 120, windowMs: TEN_MINUTES },
  answers: { limit: 10, windowMs: TEN_MINUTES },
  /** Codes that open nothing, from one address. An office shares one. */
  wrong: { limit: 30, windowMs: TEN_MINUTES },
  /** What the page sends for a file. */
  fileRequestBytes: 1_000,
} as const;

/**
 * Whom a wrong code counts for. Somebody with IPv6 has a whole /64 for
 * themselves, so its first half is the caller.
 */
export function callerOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  // The same IPv4 address as without the prefix.
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4) return v4;
  const [before = "", after] = ip.toLowerCase().split("%")[0]!.split("::");
  const head = before ? before.split(":") : [];
  const tail = after ? after.split(":") : [];
  const zeros = after === undefined ? 0 : 8 - head.length - tail.length;
  return [...head, ...Array<string>(Math.max(0, zeros)).fill("0"), ...tail]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

/**
 * Programs that open a link by themselves and also run the page. They do not
 * count as the customer opening it. The browser inside LINE is a person, and
 * CUBOT makes phones.
 */
const PROGRAM =
  /(?<!cu)bot\b|whatsapp\/|crawl|spider|preview|facebookexternalhit|line-poker|headless|scanner/i;
export const isProgram = (userAgent: string | null) =>
  userAgent !== null && PROGRAM.test(userAgent);

/** What the customer's page may be told when something does not go. */
export const LINK_REFUSALS = [
  /** Closed or never a code: always this one, and never why. */
  "NOT_FOUND",
  "TOO_OFTEN",
  /** Another version was sent since the page was opened. */
  "VERSION_CONFLICT",
  /** Answered already, or we are working on another price. */
  "STEP_IS_OVER",
  /** After the last day of the price nobody accepts it. */
  "PRICE_ENDED",
  "FIELD_INVALID",
] as const;
export type LinkRefusal = (typeof LINK_REFUSALS)[number];
