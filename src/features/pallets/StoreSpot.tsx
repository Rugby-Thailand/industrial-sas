"use client";

import { Package } from "lucide-react";
import { useTranslations } from "next-intl";
import type { StorePage } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";

type Row = NonNullable<StorePage["row"]>;
/** "20-7" of "F1-L20-7": the row's name is said once above. */
const short = (code: string, row: string) =>
  code.startsWith(`${row}-`) ? code.slice(row.length + 1) : code;

/** The spots of one row, in their order. Another free one is one tap. */
export function RowSpots({
  row,
  current,
  bad,
  disabled,
  onChoose,
}: {
  readonly row: Row;
  readonly current: string;
  /** The current one is in the way of others. */
  readonly bad: boolean;
  readonly disabled: boolean;
  readonly onChoose: (id: string) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  return (
    <div className="grid gap-1">
      <p className="text-sm text-muted">{t("rowTitle", { row: row.name })}</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5">
        {row.spots.map((spot) => {
          const here = spot.id === current;
          const full = spot.free === 0;
          const name = short(spot.code, row.name);
          return (
            <li key={spot.id}>
              <button
                type="button"
                disabled={disabled || (full && !here)}
                aria-current={here || undefined}
                aria-label={t(full ? "spotTaken" : "spotFree", {
                  spot: spot.code,
                })}
                onClick={() => onChoose(spot.id)}
                className={cn(
                  "grid h-11 w-full cursor-pointer place-items-center content-center rounded-md border text-sm font-semibold tabular-nums focus-ring disabled:cursor-default",
                  here
                    ? cn(
                        "border-2",
                        bad
                          ? "border-danger bg-danger-surface text-danger"
                          : "border-text bg-selected",
                      )
                    : full
                      ? "border-border bg-surface text-muted"
                      : "border-dashed border-text/40",
                )}
              >
                {name}
                {spot.held ? (
                  <Package aria-hidden="true" className="size-3.5" />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
