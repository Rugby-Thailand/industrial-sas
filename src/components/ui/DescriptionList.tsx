import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface DescriptionItem {
  /** Stable key; defaults to the label when it is a string. */
  readonly id?: string;
  readonly label: ReactNode;
  readonly value: ReactNode;
}

/**
 * Labelled facts for summaries and inspectors.
 * - `rows`: label beside value from `sm`; on phones each label sits close
 *   above its value and pairs are separated by the larger row gap.
 * - `dense`: label beside value at every width, for narrow evidence cards.
 * Callers supply the values, including units, already formatted.
 */
export function DescriptionList({
  items,
  layout = "rows",
  className,
}: {
  readonly items: readonly DescriptionItem[];
  readonly layout?: "rows" | "dense";
  readonly className?: string;
}) {
  return (
    <dl
      className={cn(
        "min-w-0 text-sm",
        layout === "rows" &&
          "grid grid-cols-1 gap-y-3 sm:grid-cols-[max-content_minmax(0,1fr)] sm:gap-x-6",
        layout === "dense" &&
          "grid grid-cols-[minmax(5.5rem,max-content)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5",
        className,
      )}
    >
      {items.map((item, index) => {
        const key =
          item.id ??
          (typeof item.label === "string" ? item.label : String(index));
        return (
          // Phones (`rows`): the pair is one grid item, so the label stays
          // tight to its value. From `sm`, and always for `dense`, the pair
          // dissolves into the two-column grid.
          <div
            key={key}
            className={layout === "rows" ? "min-w-0 sm:contents" : "contents"}
          >
            <dt className="break-words text-muted">{item.label}</dt>
            <dd
              className={cn(
                "min-w-0 font-medium break-words text-text",
                layout === "rows" && "mt-1 sm:mt-0",
              )}
            >
              {item.value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
