"use client";

import { lazy, Suspense, useState, type ReactNode } from "react";

// The sticker and its code come with the first one that is printed, not with
// the pages that only offer it.
const StickerFetch = lazy(() => import("./StickerFetch"));

/** What happened to the last sticker that was asked for. */
export interface StickerAsked {
  readonly palletId: string;
  readonly state: "sending" | "sent" | "failed";
  /** Each tap prints anew, also when the last window never closed. */
  readonly turn: number;
}

/**
 * Prints one pallet's sticker again. Put `sheet` anywhere on the page. A
 * browser does not say whether paper came out, so it is only ever "sent".
 */
export function useStickerPrint(warehouseId: string) {
  const [asked, setAsked] = useState<StickerAsked | null>(null);
  const end = (state: "sent" | "failed") => () =>
    setAsked((last) => last && { ...last, state });
  const sheet: ReactNode =
    asked?.state === "sending" ? (
      <Suspense fallback={null}>
        <StickerFetch
          key={asked.turn}
          warehouseId={warehouseId}
          palletId={asked.palletId}
          onSent={end("sent")}
          onFail={end("failed")}
        />
      </Suspense>
    ) : null;
  return {
    asked,
    sheet,
    print: (palletId: string) =>
      setAsked((last) => ({
        palletId,
        state: "sending",
        turn: (last?.turn ?? 0) + 1,
      })),
  };
}
