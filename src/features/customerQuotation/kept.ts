import { useSyncExternalStore } from "react";

import { isLinkCode, QUOTATION_PATH } from "../../../convex/model/sales/links";
import { CODE, TYPED } from "./pageScript";

function read(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Another link was opened in this tab. `PAGE_SCRIPT` heard it first. */
function onCode(tell: () => void) {
  window.addEventListener("hashchange", tell);
  return () => window.removeEventListener("hashchange", tell);
}

/** The code of this tab. Null: none that can be one. Undefined: not read yet. */
export function useQuotationCode() {
  const code = useSyncExternalStore<string | null | undefined>(
    onCode,
    () =>
      (window as { readonly quotationCode?: string }).quotationCode ??
      (read(CODE) || window.location.hash.slice(1) || null),
    () => undefined,
  );
  return code && isLinkCode(code) ? code : code === undefined ? code : null;
}

/** Kept in the address when this tab cannot store the code itself. */
export function useKeptHash() {
  return useSyncExternalStore(
    onCode,
    () => window.location.hash,
    () => "",
  );
}

/** What the customer typed, as text: a number is read when it is sent. */
export interface Typed {
  /** The version it was typed on. Numbers are about its prices. */
  readonly versionNo: number;
  /** Of that sending: a re-sent version at another price drops the numbers. */
  readonly sentAt: number;
  readonly name: string;
  readonly poNumber: string;
  readonly message: string;
  /** By the place of the line. */
  readonly wishes: Readonly<
    Record<number, { readonly quantity?: string; readonly each?: string }>
  >;
}
const nothing = (versionNo: number, sentAt: number): Typed => ({
  versionNo,
  sentAt,
  name: "",
  poNumber: "",
  message: "",
  wishes: {},
});

/** Another version or sending has other prices: the words stay, the numbers do not. */
export const typedFor = (
  typed: Typed | null,
  versionNo: number,
  sentAt: number,
): Typed =>
  typed === null
    ? nothing(versionNo, sentAt)
    : typed.versionNo === versionNo && typed.sentAt === sentAt
      ? typed
      : { ...typed, versionNo, sentAt, wishes: {} };

export function keptTyped(versionNo: number, sentAt: number): Typed {
  try {
    return typedFor(
      JSON.parse(read(TYPED) ?? "null") as Typed | null,
      versionNo,
      sentAt,
    );
  } catch {
    return nothing(versionNo, sentAt);
  }
}

export function keepTyped(typed: Typed | null) {
  try {
    if (typed) sessionStorage.setItem(TYPED, JSON.stringify(typed));
    else sessionStorage.removeItem(TYPED);
  } catch {
    // It is only lost when the phone loads the page again.
  }
}

/** The page in a language. Thai needs no word for it: it is the default. */
export const pageHref = (locale: string) =>
  locale === "th" ? QUOTATION_PATH : `${QUOTATION_PATH}/${locale}`;

/**
 * The browser inside another app: it cannot print or save a file. LINE names
 * itself, and opens an address in the phone's own browser when it is asked to.
 */
export function insideApp(
  userAgent = navigator.userAgent,
): "LINE" | "OTHER" | null {
  if (/\bLine\//u.test(userAgent)) return "LINE";
  return /\bFBA[NV]\b|Instagram|MicroMessenger|; wv\)/u.test(userAgent) ||
    typeof window.print !== "function"
    ? "OTHER"
    : null;
}

/** The whole link again, for the phone's own browser. */
export const outsideHref = (locale: string, code: string) =>
  `${pageHref(locale)}?openExternalBrowser=1#${code}`;
