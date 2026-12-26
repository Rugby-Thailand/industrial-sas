"use client";

import { useLocale } from "next-intl";

import { intlLocale } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";

export interface Amount {
  readonly key: string;
  readonly name: string;
  /** Below zero when it is taken away. */
  readonly satang: number;
}
/** Room at the end, so the longest bar never touches its number. */
const ROOM = 1.04;

/** “18,000” or “−875.50”: the page already says these are baht. */
export function plainBaht(satang: number, locale: string): string {
  const text = new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: satang % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(satang) / 100);
  return satang < 0 ? `−${text}` : text;
}

/**
 * How a sum comes about: each amount starts where the one before it ended,
 * what is taken away goes back in another colour, and the last bar is what
 * remains.
 */
export function AmountBars({
  label,
  amounts,
  total,
  className,
}: {
  readonly label: string;
  readonly amounts: readonly Amount[];
  readonly total: { readonly name: string; readonly satang: number };
  readonly className?: string;
}) {
  const locale = useLocale();
  const most =
    ROOM * amounts.reduce((sum, { satang }) => sum + Math.max(0, satang), 0);
  const share = (satang: number) =>
    most <= 0 ? 0 : Math.max(0, Math.min(100, (satang / most) * 100));
  const rows = amounts.map((amount, index) => {
    const reached = amounts
      .slice(0, index)
      .reduce((sum, { satang }) => sum + satang, 0);
    return {
      ...amount,
      start: Math.min(reached, reached + amount.satang),
      less: amount.satang < 0,
      last: false,
    };
  });
  return (
    <ul
      aria-label={label}
      className={cn(
        "grid grid-cols-[fit-content(46%)_minmax(2rem,1fr)_max-content] items-center gap-x-3 gap-y-1 text-[0.8125rem] leading-5 text-text",
        className,
      )}
    >
      {[
        ...rows,
        { ...total, key: "total", start: 0, less: false, last: true },
      ].map(({ key, name, satang, start, less, last }) => (
        <li key={key} className="contents">
          <span className={cn("min-w-0 break-words", last && "font-semibold")}>
            {name}
          </span>
          <span aria-hidden="true" className="relative h-4">
            <span
              className={cn(
                "absolute top-[3px] h-2.5 min-w-[3px] rounded-[3px]",
                less ? "bg-data-neutral" : "bg-data-1",
                "forced-colors:bg-[CanvasText]",
              )}
              style={{
                left: `${share(start)}%`,
                width: `${share(Math.abs(satang))}%`,
              }}
            />
          </span>
          <span
            className={cn("text-right tabular-nums", last && "font-semibold")}
          >
            {plainBaht(satang, locale)}
          </span>
        </li>
      ))}
    </ul>
  );
}
