/** The value of an authorized outcome; a denial fails the operation as DENIED. */
export function valueOf<Value>(
  outcome:
    { readonly ok: true; readonly value: Value } | { readonly ok: false },
): Value {
  if (!outcome.ok) throw new Error("DENIED");
  return outcome.value;
}

const ADMIN_ERRORS = [
  "LINE_CREDENTIALS_INVALID",
  "LINE_STORAGE_UNAVAILABLE",
  "LINE_PROVIDER_UNAVAILABLE",
  "LINE_BOT_VERIFICATION_FAILED",
  "LINE_CONNECTION_UNAVAILABLE",
  "LINE_OA_IN_USE",
  "DENIED",
] as const;
const LINK_ERRORS = [
  "LINK_UNAVAILABLE",
  "LINKED_ELSEWHERE",
  "REPLACEMENT_CHANGED",
] as const;

const known =
  <Code extends string>(codes: readonly Code[]) =>
  (code: string): Code | "UNKNOWN" =>
    (codes as readonly string[]).includes(code) ? (code as Code) : "UNKNOWN";

/** The message key under `StaffLine.errors` for an admin write failure. */
export const adminErrorKey = known(ADMIN_ERRORS);
/** The message key under `StaffLine.link.errors` for a link failure. */
export const linkErrorKey = known(LINK_ERRORS);

/** LINE's add-friend link for a basic ID such as `@abc1234x`. */
export function addFriendUrl(basicId: string): string {
  return `https://line.me/R/ti/p/%40${encodeURIComponent(basicId.replace(/^@/u, ""))}`;
}

/** LINE's link that opens the chat with a basic ID such as `@abc1234x`. */
export function oaChatUrl(basicId: string): string {
  return `https://line.me/R/oaMessage/%40${encodeURIComponent(basicId.replace(/^@/u, ""))}`;
}

/** LINE's in-app browser names itself `Line/<version>` in its user agent. */
export function isLineInAppBrowser(userAgent: string | null | undefined) {
  return typeof userAgent === "string" && /\bLine\//u.test(userAgent);
}

/**
 * The same page with `openExternalBrowser=1`, which makes LINE open it in the
 * phone's own browser. `path` is a same-origin path with its query.
 */
export function externalBrowserHref(path: string): string {
  const url = new URL(path, "https://app.invalid");
  url.searchParams.set("openExternalBrowser", "1");
  return `${url.pathname}${url.search}`;
}

/** Page exits the link page takes; tests replace them. */
export const lineBrowser = {
  /** Leave for LINE's account-link page; Back must not reopen a used link. */
  replace: (url: string) => window.location.replace(url),
  close: () => window.close(),
};
