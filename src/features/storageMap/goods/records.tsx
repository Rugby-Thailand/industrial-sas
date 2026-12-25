"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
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
import type { DeskPage } from "../desk/pages";
import { COMING_IN } from "../parts/address";
import { Elsewhere, NO_RECORD, OneRecord } from "../parts/OneRecord";

export const PRODUCTS: DeskPage = { at: "stock", tab: "products" };
export const LOTS: DeskPage = { at: "stock", tab: "lots" };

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
  const { warehouseId, today, building } = useDesk();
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
          <Elsewhere
            title={title}
            parent={COMING_IN}
            text={t("elsewhere", { building: delivery.building.name })}
            buildingId={delivery.buildingId}
          />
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
