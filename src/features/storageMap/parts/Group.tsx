"use client";

import { useTranslations } from "next-intl";
import { Fragment, useId, useState, type Key, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";

const MORE = 100;

/**
 * A titled list that starts short. The rest opens at once when it is small,
 * or a hundred rows at a time.
 */
export function Group<Item>({
  title,
  meta,
  helpText,
  actions,
  items,
  keyOf,
  first = 8,
  quiet = false,
  children,
}: {
  readonly title: string;
  /** The title is for a screen reader only: what is above says it already. */
  readonly quiet?: boolean;
  /** The count when left out; `null` for none. */
  readonly meta?: ReactNode;
  readonly helpText?: ReactNode;
  readonly actions?: ReactNode;
  readonly items: readonly Item[];
  readonly keyOf: (item: Item) => Key;
  /** Rows before "Show all". */
  readonly first?: number;
  /** One `ListRow` or `TickRow`. */
  readonly children: (item: Item) => ReactNode;
}) {
  const t = useTranslations("StockMap");
  const id = useId();
  const [shown, setShown] = useState(first);
  if (items.length === 0) return null;
  const left = items.length - shown;
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      {quiet ? (
        <h3 id={id} className="sr-only">
          {title}
        </h3>
      ) : (
        <SectionHeader
          id={id}
          level={3}
          title={title}
          meta={meta === undefined ? items.length : meta}
          helpText={helpText}
          actions={actions}
        />
      )}
      <RowList>
        {items.slice(0, shown).map((item) => (
          <Fragment key={keyOf(item)}>{children(item)}</Fragment>
        ))}
      </RowList>
      {left > 0 || (quiet && actions) ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {left > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShown(shown + (left > MORE ? MORE : left))}
            >
              {left > MORE
                ? t("showMore", { count: MORE, total: items.length })
                : t("showAll", { count: items.length })}
            </Button>
          ) : null}
          {quiet && actions ? <div className="ml-auto">{actions}</div> : null}
        </div>
      ) : null}
    </section>
  );
}
