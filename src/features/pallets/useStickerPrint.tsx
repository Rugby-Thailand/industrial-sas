"use client";

import { Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { lazy, Suspense, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

// The sticker and its code come with the first one that is printed, not with
// the pages that only offer it.
const StickerFetch = lazy(() => import("./StickerFetch"));

/** What happened to the last stickers that were asked for. */
export interface StickerAsked {
  /** The first of them, and the only one where a row was tapped. */
  readonly palletId: string;
  readonly palletIds: readonly string[];
  readonly state: "sending" | "sent" | "failed";
  /** Each tap prints anew, also when the last window never closed. */
  readonly turn: number;
}

/**
 * Prints one pallet's sticker again, or those of several one after another.
 * Put `sheet` anywhere on the page. A browser does not say whether paper came
 * out, so it is only ever "sent".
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
          palletIds={asked.palletIds}
          onSent={end("sent")}
          onFail={end("failed")}
        />
      </Suspense>
    ) : null;
  return {
    asked,
    sheet,
    print: (palletId: string, ...others: readonly string[]) =>
      setAsked((last) => ({
        palletId,
        palletIds: [palletId, ...others],
        state: "sending",
        turn: (last?.turn ?? 0) + 1,
      })),
  };
}

/** Waiting, sent or not possible, for the sticker that was asked for. */
export function StickerSaid({
  asked,
  code,
  className,
}: {
  readonly asked: StickerAsked | null;
  /** Said with it where the row is not the one tapped. */
  readonly code?: string | undefined;
  readonly className?: string;
}) {
  const t = useTranslations("PalletsFloor.said");
  return (
    <p
      role="status"
      className={cn(
        "text-xs empty:hidden",
        asked?.state === "failed"
          ? "text-danger"
          : asked?.state === "sent"
            ? "text-success"
            : "text-muted",
        className,
      )}
    >
      {asked?.state === "sent" ? (
        <span
          key={asked.turn}
          aria-hidden="true"
          className="relative mr-1 inline-block align-middle print:hidden"
        >
          <Printer className="size-5" />
          <span className="sent-label absolute inset-x-1 bottom-0 h-2 rounded-xs border border-current bg-background" />
        </span>
      ) : null}
      {asked ? [code, t(asked.state)].filter(Boolean).join(": ") : null}
    </p>
  );
}
