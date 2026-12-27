"use client";

import type { LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, type Key, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import type { Paged } from "@/features/storageKit";

/**
 * A list of what is over, such as what was shipped. It is rarely needed, so
 * it starts closed, with how many there are.
 */
export function PagedFold<Item>({
  title,
  icon,
  empty,
  paged: { items, loading, denied, more },
  keyOf,
  children,
}: {
  readonly title: string;
  readonly icon: LucideIcon;
  readonly empty?: ReactNode;
  readonly paged: Pick<Paged<Item>, "items"> & Partial<Paged<Item>>;
  readonly keyOf: (item: Item) => Key;
  /** One `ListRow`. */
  readonly children: (item: Item) => ReactNode;
}) {
  const t = useTranslations("StockMap.paged");
  if (denied)
    return <LedgerPanelStatus state={{ kind: "DENIED", requestId: denied }} />;
  if (!loading && items.length === 0)
    return empty ? <p className="text-sm text-muted">{empty}</p> : null;
  return (
    <Disclosure
      level={3}
      icon={icon}
      label={title}
      badge={loading ? undefined : `${items.length}${more ? "+" : ""}`}
      contentClassName="p-0"
    >
      <ul className="divide-y divide-border">
        {items.map((item) => (
          <Fragment key={keyOf(item)}>{children(item)}</Fragment>
        ))}
      </ul>
      {loading ? (
        <p role="status" className="px-3 py-2 text-xs text-muted">
          {t("loading")}
        </p>
      ) : more ? (
        <Button type="button" variant="ghost" size="sm" onClick={more}>
          {t("more")}
        </Button>
      ) : null}
    </Disclosure>
  );
}
