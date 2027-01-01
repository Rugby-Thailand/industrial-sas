import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { typedClientRef } from "@/lib/convex/clientRef";
import { convexSiteOrigin } from "@/lib/convex/siteOrigin";
import { api } from "../../../convex/_generated/api";
import {
  QUOTATION_FILE_PATH,
  type LinkRefusal,
} from "../../../convex/model/sales/links";

const refs = {
  open: typedClientRef(api.sales.customerPage.open),
  answer: typedClientRef(api.sales.customerPage.answer),
};
export type OpenedPage = Extract<
  FunctionReturnType<typeof refs.open>,
  { readonly ok: true }
>;
export type PageState = OpenedPage["state"];
export type Answer = Omit<FunctionArgs<typeof refs.answer>, "code">;
export type Refused = {
  readonly ok: false;
  /** `FAILED`: no answer came back, and nobody knows whether it arrived. */
  readonly code: LinkRefusal | "FAILED";
  readonly field?: string | undefined;
};
const FAILED: Refused = { ok: false, code: "FAILED" };

/** A phone that lost its signal can wait for minutes without hearing so. */
const PATIENCE_MS = 25_000;
const timed: typeof fetch = async (input, init) => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PATIENCE_MS);
  try {
    return await fetch(input, {
      ...init,
      credentials: "omit",
      signal: stop.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

const url = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
/**
 * Single calls and no open line: the page asks, and then says one thing.
 * Nobody signs in here, so there is no token to send.
 */
const client = url
  ? new ConvexHttpClient(url, { logger: false, fetch: timed })
  : null;

export async function openQuotation(
  code: string,
): Promise<OpenedPage | Refused> {
  try {
    return (await client?.mutation(refs.open, { code })) ?? FAILED;
  } catch {
    return FAILED;
  }
}

export async function answerQuotation(
  code: string,
  answer: Answer,
): Promise<{ readonly ok: true; readonly state: PageState } | Refused> {
  try {
    return (await client?.mutation(refs.answer, { code, ...answer })) ?? FAILED;
  } catch {
    return FAILED;
  }
}

/** Sent as text: the browser then asks nothing before, and no address has the code. */
export async function fetchFile(
  code: string,
  versionNo: number,
  sentAt: number,
  place: number,
): Promise<{ readonly ok: true; readonly blob: Blob } | Refused> {
  // A large file on a slow phone may take long. Only one that stands still is
  // given up.
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(), PATIENCE_MS);
  };
  try {
    wait();
    const answer = await fetch(`${convexSiteOrigin()}${QUOTATION_FILE_PATH}`, {
      method: "POST",
      body: JSON.stringify({ code, versionNo, sentAt, place }),
      credentials: "omit",
      signal: stop.signal,
    });
    if (!answer.ok)
      return answer.status < 500 ? ((await answer.json()) as Refused) : FAILED;
    const reader = answer.body!.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      wait();
    }
    const type = answer.headers.get("content-type") ?? "";
    return { ok: true, blob: new Blob(parts, { type }) };
  } catch {
    return FAILED;
  } finally {
    clearTimeout(timer);
  }
}
