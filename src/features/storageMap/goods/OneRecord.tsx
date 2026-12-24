"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import type { TenantOutcome } from "@/lib/convex/ledgerState";
import { useQuery } from "@/lib/convex/react";
import {
  deliveryRefs,
  lotRefs,
  stockProductRefs,
  type DeliveryPage,
  type LotPage,
  type ProductPage,
} from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";

export const COMING_IN: DeskPage = { at: "io", tab: "in" };
export const PRODUCTS: DeskPage = { at: "stock", tab: "products" };
export const LOTS: DeskPage = { at: "stock", tab: "lots" };

/** An address without an id. */
const NO_RECORD = { ok: true, requestId: "", value: null } as const;

/**
 * A page about one record: it waits for it, or says that it is not there. A
 * record that is read again, such as at midnight, stays on the page, and with
 * it what somebody typed.
 */
function OneRecord<Value>({
  outcome,
  title,
  gone,
  parent,
  children,
}: {
  readonly outcome: TenantOutcome<Value | null> | undefined;
  /** While the record itself is not here. */
  readonly title: string;
  readonly gone: string;
  readonly parent: DeskPage;
  readonly children: (value: Value) => ReactNode;
}) {
  const live = outcome?.ok ? outcome.value : null;
  const [last, setLast] = useState(live);
  if (outcome && last !== live) setLast(live);
  const value = outcome ? live : last;
  if (value !== null) return children(value);
  return (
    <PanelPage title={title} parent={parent}>
      <DataGate outcome={outcome}>{() => <EmptyState title={gone} />}</DataGate>
    </PanelPage>
  );
}

interface RecordProps<Value> {
  readonly id: string | undefined;
  readonly title: string;
  readonly children: (value: Value) => ReactNode;
}

/** One delivery or request of the open building. */
export function WithDelivery({
  id,
  title,
  children,
}: RecordProps<DeliveryPage>) {
  const t = useTranslations("StockGoods");
  const { warehouseId, today, building, open, page } = useDesk();
  const outcome = useQuery(
    deliveryRefs.get,
    id === undefined ? "skip" : { warehouseId, deliveryId: id, today },
  );
  return (
    <OneRecord
      outcome={id === undefined ? NO_RECORD : outcome}
      title={title}
      gone={t("deliveryGone")}
      parent={COMING_IN}
    >
      {(delivery) =>
        delivery.buildingId === building.id ? (
          children(delivery)
        ) : (
          // The map and the stock beside this page are of another building.
          <PanelPage title={title} parent={COMING_IN}>
            <Notice
              tone="accent"
              title={t("elsewhere", { building: delivery.building.name })}
              action={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    open(page, {
                      replace: true,
                      buildingId: delivery.buildingId,
                    })
                  }
                >
                  {t("openThere")}
                </Button>
              }
            />
          </PanelPage>
        )
      }
    </OneRecord>
  );
}

/** What the stock of the open building knows about a product. */
export function WithProduct({ id, title, children }: RecordProps<ProductPage>) {
  const t = useTranslations("StockGoods");
  const { warehouseId, building, today } = useDesk();
  const outcome = useQuery(
    stockProductRefs.detail,
    id === undefined
      ? "skip"
      : { warehouseId, buildingId: building.id, productId: id, today },
  );
  return (
    <OneRecord
      // Another building has other figures, and another minimum.
      key={building.id}
      outcome={id === undefined ? NO_RECORD : outcome}
      title={title}
      gone={t("productGone")}
      parent={PRODUCTS}
    >
      {children}
    </OneRecord>
  );
}

export function WithLot({ id, title, children }: RecordProps<LotPage>) {
  const t = useTranslations("StockGoods");
  const { warehouseId, today } = useDesk();
  const outcome = useQuery(
    lotRefs.get,
    id === undefined ? "skip" : { warehouseId, lotId: id, today },
  );
  return (
    <OneRecord
      outcome={id === undefined ? NO_RECORD : outcome}
      title={title}
      gone={t("lotGone")}
      parent={LOTS}
    >
      {children}
    </OneRecord>
  );
}

/**
 * Keeps showing `value` as it was while a change is saved. The stock is live,
 * so what is being booked would look as if somebody else did it.
 */
export function useHeld<Value>(value: Value, hold: boolean): Value {
  const [kept, setKept] = useState(value);
  if (!hold && kept !== value) setKept(value);
  return hold ? kept : value;
}
