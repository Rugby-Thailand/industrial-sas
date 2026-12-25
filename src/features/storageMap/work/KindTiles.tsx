"use client";

import {
  ArrowRightLeft,
  CalendarClock,
  Check,
  ClipboardCheck,
  Forklift,
  PackageOpen,
  ShoppingCart,
  TriangleAlert,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useWords } from "../parts/useWords";
import { cn } from "@/lib/utils";
import { JOB_KINDS, jobsOf, type JobCounts, type JobKind } from "./jobs";

const ICONS: Readonly<Record<JobKind, LucideIcon>> = {
  ship: Truck,
  receive: PackageOpen,
  put: Forklift,
  move: ArrowRightLeft,
  count: ClipboardCheck,
  problems: TriangleAlert,
  order: ShoppingCart,
  dates: CalendarClock,
};

/**
 * The kinds of work as pictures with a number, always in the same place.
 * What is finished has a tick, and what is late says so in amber.
 */
export function KindTiles({
  counts,
  late,
  shown,
  onShow,
}: {
  readonly counts: JobCounts;
  readonly late: ReadonlySet<JobKind>;
  readonly shown: JobKind;
  readonly onShow: (kind: JobKind) => void;
}) {
  const t = useTranslations("StockWork.todo");
  const words = useWords();
  return (
    <div
      role="group"
      aria-label={t("show")}
      className="grid grid-cols-4 gap-1.5"
    >
      {JOB_KINDS.map((kind) => {
        const Icon = ICONS[kind];
        const count = jobsOf(counts, kind);
        const isLate = late.has(kind);
        const pressed = kind === shown;
        return (
          <button
            key={kind}
            type="button"
            aria-pressed={pressed}
            disabled={count === 0}
            onClick={() => onShow(kind)}
            className={cn(
              "flex min-h-[3.25rem] min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border px-0.5 py-1 focus-ring transition-colors disabled:cursor-default disabled:border-transparent disabled:bg-raised disabled:text-muted",
              pressed
                ? "border-link bg-selected text-link forced-colors:outline-2"
                : "border-border bg-surface text-text hover:bg-raised",
            )}
          >
            <span className="flex items-center gap-1">
              <Icon
                aria-hidden="true"
                className={cn(
                  "size-[1.125rem] shrink-0",
                  isLate ? "text-warning" : !pressed && "text-muted",
                )}
              />
              {count === 0 ? (
                <Check aria-hidden="true" className="size-4 text-success" />
              ) : (
                <span className="flex items-center gap-0.5">
                  <span
                    className={cn(
                      "text-base leading-5 font-semibold tabular-nums",
                      isLate && "text-warning",
                    )}
                  >
                    {words.number(count)}
                  </span>
                  {isLate ? (
                    <TriangleAlert
                      aria-hidden="true"
                      className="size-3 shrink-0 text-warning"
                    />
                  ) : null}
                </span>
              )}
            </span>
            <span className="max-w-full truncate text-xs leading-4">
              {t(`kinds.${kind}`)}
            </span>
            {isLate ? <span className="sr-only">{t("someLate")}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
