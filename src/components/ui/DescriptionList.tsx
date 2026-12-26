import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface DescriptionItem {
  /** Stable key; defaults to the label when it is a string. */
  readonly id?: string;
  readonly label: ReactNode;
  readonly value: ReactNode;
  /** Takes a whole row in `grid` and `columns` (e.g. a full address). */
  readonly fullWidth?: boolean;
}

/** Label above value. */
const STACKED = { label: "text-xs leading-4", value: "mt-0.5" } as const;
/** Stacked while the list is narrow, then the label moves beside its value. */
const BESIDE = {
  pair: "@sm:contents",
  label: "text-xs leading-4 @sm:text-sm @sm:leading-5",
  value: "mt-0.5 @sm:mt-0",
  // A long label wraps before it can squeeze the values.
  list: "@sm:grid-cols-[fit-content(45%)_minmax(0,1fr)] @sm:gap-x-6",
} as const;

/**
 * Labelled facts for summaries and inspectors. Every layout follows the width
 * the list has, not the screen's, so it also fits a narrow card on a desktop.
 * - `rows`: one fact a line, label above its value; beside it from 24 rem.
 * - `grid`: short facts two by two while narrow, then as `rows`.
 * - `columns`: label above value in as many columns as fit, for a few short
 *   facts such as sizes and times.
 * - `dense`: label beside value at every width, for narrow evidence cards.
 * - `lines`: a page of facts, a ruled line each with the value at its end.
 * Callers supply the values, including units, already formatted.
 */
export function DescriptionList({
  items,
  layout = "rows",
  className,
  testId,
}: {
  readonly items: readonly DescriptionItem[];
  readonly layout?: "rows" | "grid" | "columns" | "dense" | "lines";
  readonly className?: string;
  readonly testId?: string;
}) {
  const beside = layout === "rows" || layout === "grid";
  const lines = layout === "lines";
  const twoColumns = layout === "grid" && items.length > 1;
  const wide = (item: DescriptionItem) =>
    item.fullWidth && (twoColumns || layout === "columns");
  return (
    <div
      className={cn(
        "min-w-0 text-sm",
        layout !== "dense" && "@container",
        className,
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <dl
        className={cn(
          lines ? "divide-y divide-border" : "grid",
          beside && ["gap-y-2", BESIDE.list],
          beside && (twoColumns ? "grid-cols-2 gap-x-4" : "grid-cols-1"),
          layout === "columns" && [
            "grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-x-4 gap-y-2",
            // Four sit two by two while narrow, not three and one.
            items.length === 4 && "@max-md:grid-cols-2",
          ],
          layout === "dense" &&
            "grid-cols-[minmax(5.5rem,max-content)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5",
        )}
      >
        {items.map((item, index) => (
          // A pair is one grid cell, so the label stays by its value. Beside
          // each other, the pair dissolves into the label and value columns.
          <div
            key={
              item.id ??
              (typeof item.label === "string" ? item.label : String(index))
            }
            className={cn(
              layout === "dense" ? "contents" : "min-w-0",
              lines && "flex min-h-12 items-center gap-3 py-2 leading-6",
              beside && BESIDE.pair,
              wide(item) && "col-span-full",
            )}
          >
            <dt
              className={cn(
                "text-muted",
                lines ? "shrink-0" : "break-words",
                beside && BESIDE.label,
                layout === "columns" && STACKED.label,
              )}
            >
              {item.label}
            </dt>
            <dd
              className={cn(
                "min-w-0 text-text",
                lines
                  ? "ml-auto text-right wrap-anywhere"
                  : "font-medium break-words",
                beside && BESIDE.value,
                layout === "columns" && STACKED.value,
              )}
            >
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
