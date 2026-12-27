"use client";

import { useTranslations } from "next-intl";
import { Fragment, useId, type Key, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import type { Paged } from "@/features/storageKit";

/** A titled list from `usePaged`. `empty` is shown when nothing is there. */
export function PagedGroup<Item>({
  title,
  paged,
  keyOf,
  empty,
  actions,
  children,
}: {
  readonly title: string;
  readonly paged: Paged<Item>;
  readonly keyOf: (item: Item) => Key;
  readonly empty?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: (item: Item) => ReactNode;
}) {
  const t = useTranslations("StockMap.paged");
  const id = useId();
  const { items, loading, denied, more } = paged;
  if (denied)
    return <LedgerPanelStatus state={{ kind: "DENIED", requestId: denied }} />;
  if (!loading && items.length === 0 && !empty) return null;
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <SectionHeader id={id} level={3} title={title} actions={actions} />
      {items.length ? (
        <RowList>
          {items.map((item) => (
            <Fragment key={keyOf(item)}>{children(item)}</Fragment>
          ))}
        </RowList>
      ) : loading ? null : (
        <p className="text-sm text-muted">{empty}</p>
      )}
      {loading ? (
        <p role="status" className="text-xs text-muted">
          {t("loading")}
        </p>
      ) : more ? (
        <Button type="button" variant="ghost" size="sm" onClick={more}>
          {t("more")}
        </Button>
      ) : null}
    </section>
  );
}
