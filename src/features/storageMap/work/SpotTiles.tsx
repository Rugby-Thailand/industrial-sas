"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useGo } from "../parts/useGo";
import { useWords } from "../parts/useWords";
import { cn } from "@/lib/utils";
import type { SpotFacts } from "./stockRows";
import { useSay } from "./useSay";

/** Twelve lines of five on a phone. */
const FIRST = 60;
const MORE = 120;
/** More positions than this are one bar. */
const PIPS = 6;

/** The products on a spot, each once. */
export const namesIn = (
  { state }: SpotFacts,
  words: ReturnType<typeof useWords>,
) =>
  [...new Set(state.seats.map(({ pallet }) => pallet.productId))].map(
    words.product,
  );

/**
 * Every spot as a small tile with its positions: filled ones are taken. A
 * rack of them is read at a glance, where rows would take a screen.
 */
export function SpotTiles({ rows }: { readonly rows: readonly SpotFacts[] }) {
  const t = useTranslations("StockWork.stock");
  const map = useTranslations("StockMap");
  const words = useWords();
  const say = useSay();
  const go = useGo();
  const [shown, setShown] = useState(FIRST);
  const left = rows.length - shown;
  return (
    <>
      <ul
        aria-label={t("views.spots")}
        className="grid grid-cols-[repeat(auto-fill,minmax(4.125rem,1fr))] gap-1.5"
      >
        {rows.slice(0, shown).map((row) => {
          const { place, settings } = row.state;
          const names = namesIn(row, words);
          const said = words.line(
            place.code,
            settings.closed === undefined
              ? t("usedOf", { used: row.used, room: row.room })
              : t("closed", { reason: settings.closed }),
            names.length ? say.names(names) : t("empty"),
          );
          return (
            <li key={place.id}>
              <button
                type="button"
                title={said}
                aria-label={said}
                onClick={() => go.spot(place.id)}
                className={cn(
                  "flex min-h-10 w-full min-w-0 cursor-pointer flex-col items-stretch justify-center gap-1 rounded-md border border-border bg-surface px-1.5 focus-ring transition-colors hover:bg-raised",
                  settings.closed !== undefined &&
                    "border-dashed border-border-strong/60 bg-raised text-muted",
                )}
              >
                <span className="truncate text-center text-xs leading-4 font-semibold tabular-nums">
                  {place.code}
                </span>
                <Positions used={row.used} room={row.room} />
              </button>
            </li>
          );
        })}
      </ul>
      {left > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShown(shown + (left > MORE ? MORE : left))}
        >
          {left > MORE
            ? map("showMore", { count: MORE, total: rows.length })
            : map("showAll", { count: rows.length })}
        </Button>
      ) : null}
    </>
  );
}

function Positions({
  used,
  room,
}: {
  readonly used: number;
  readonly room: number;
}) {
  const bar = "h-1.5 rounded-full";
  return (
    <span aria-hidden="true" data-visual="" className="flex gap-0.5">
      {room > PIPS ? (
        <span className={cn("w-full overflow-hidden bg-data-track", bar)}>
          <span
            className="block h-full bg-data-1"
            style={{ width: `${Math.min(1, used / room) * 100}%` }}
          />
        </span>
      ) : (
        Array.from({ length: Math.max(room, 1) }, (_, at) => (
          <span
            key={at}
            className={cn(
              "flex-1",
              bar,
              at < used ? "bg-data-1" : "bg-data-track",
            )}
          />
        ))
      )}
    </span>
  );
}
