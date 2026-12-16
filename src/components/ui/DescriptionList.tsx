import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface DescriptionItem {
  /** Stable key; defaults to the label when it is a string. */
  readonly id?: string;
  readonly label: ReactNode;
  readonly value: ReactNode;
  /** Span both phone columns in `grid` layout (e.g. a full address). */
  readonly fullWidth?: boolean;
}

/**
 * Labelled facts for summaries and inspectors.
 * - `rows`: label beside value from `sm`; on phones each label sits tight
 *   above its value in a single column so prose, codes and chip lists never
 *   cramp.
 * - `grid`: two-column grid on phones for short key/value facts (falling back
 *   to one column for a single item, or per-item `fullWidth`), then label
 *   beside value from `sm`.
 * - `dense`: label beside value at every width, for narrow evidence cards.
 * Callers supply the values, including units, already formatted.
 */
export function DescriptionList({
  items,
  layout = "rows",
  className,
}: {
  readonly items: readonly DescriptionItem[];
  readonly layout?: "rows" | "grid" | "dense";
  readonly className?: string;
}) {
  const stackedOnPhone = layout === "rows" || layout === "grid";
  const twoColPhone = layout === "grid" && items.length > 1;
  return (
    <dl
      className={cn(
        "min-w-0 text-sm",
        stackedOnPhone &&
          cn(
            "grid gap-y-2 sm:grid-cols-[max-content_minmax(0,1fr)] sm:gap-x-6 sm:gap-y-2",
            twoColPhone ? "grid-cols-2 gap-x-4" : "grid-cols-1",
          ),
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
          // Phones (`rows` / `grid`): each pair is one grid item so the label
          // stays tight above its value. From `sm`, and always for `dense`,
          // the pair dissolves into the label/value grid.
          <div
            key={key}
            className={
              stackedOnPhone
                ? cn(
                    "min-w-0 sm:contents",
                    twoColPhone && item.fullWidth && "col-span-2",
                  )
                : "contents"
            }
          >
            <dt
              className={cn(
                "break-words text-muted",
                stackedOnPhone && "text-xs leading-4 sm:text-sm sm:leading-5",
              )}
            >
              {item.label}
            </dt>
            <dd
              className={cn(
                "min-w-0 font-medium break-words text-text",
                stackedOnPhone && "mt-0.5 sm:mt-0",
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
