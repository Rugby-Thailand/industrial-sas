"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const RADIUS = 27;

/**
 * How many people are finished, out of all: a ring with the number inside.
 * The picture says the same in words. While anybody is left the ring keeps a
 * gap that can be seen, so 499 of 500 never looks finished.
 */
export function Ring({
  done,
  total,
  label,
  children,
  className,
}: {
  readonly done: number;
  readonly total: number;
  /** Other words for the picture; `null` when the words beside it say it. */
  readonly label?: string | null;
  /** A mark in the middle in place of the number, such as a tick. */
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  const t = useTranslations("Hr.ring");
  const share = total > 0 ? Math.max(0, done / total) : 0;
  const drawn = share >= 1 ? 100 : Math.min(share * 100, 97);
  return (
    <span
      {...(label === null
        ? { "aria-hidden": true }
        : {
            role: "img",
            "aria-label": label ?? t("finished", { done, total }),
          })}
      className={cn(
        "relative inline-grid size-16 shrink-0 place-items-center",
        className,
      )}
    >
      <svg
        viewBox="0 0 64 64"
        aria-hidden="true"
        className="absolute inset-0 size-full -rotate-90"
        fill="none"
        strokeWidth="7"
      >
        <circle
          cx="32"
          cy="32"
          r={RADIUS}
          className="stroke-data-track forced-colors:stroke-[GrayText]"
        />
        {drawn > 0 ? (
          <circle
            cx="32"
            cy="32"
            r={RADIUS}
            data-share={drawn}
            pathLength="100"
            // A dash that closes on itself leaves a hairline, so none is drawn.
            strokeDasharray={drawn === 100 ? undefined : `${drawn} 100`}
            className="stroke-data-1 transition-[stroke-dasharray] duration-300 motion-reduce:transition-none forced-colors:stroke-[CanvasText]"
          />
        ) : null}
      </svg>
      <span
        aria-hidden="true"
        className="relative text-sm font-semibold text-text tabular-nums [&_svg]:size-5"
      >
        {children ?? done}
      </span>
    </span>
  );
}
