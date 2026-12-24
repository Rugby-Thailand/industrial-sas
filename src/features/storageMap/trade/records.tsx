"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import {
  shipmentRefs,
  type DeliveryNote,
  type ShipmentPage,
} from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";
import { Elsewhere, NO_RECORD, OneRecord } from "../parts/OneRecord";
import { GOING_OUT } from "../parts/address";

/** One planned shipment of the open building. */
export function WithShipment({
  id,
  title,
  children,
}: {
  readonly id: string | undefined;
  readonly title: string;
  readonly children: (shipment: ShipmentPage) => ReactNode;
}) {
  const t = useTranslations("StockTrade");
  const { warehouseId, today, building, buildings } = useDesk();
  const outcome = useQuery(
    shipmentRefs.get,
    id === undefined ? "skip" : { warehouseId, shipmentId: id, today },
  );
  return (
    <OneRecord
      outcome={id === undefined ? NO_RECORD : outcome}
      title={title}
      gone={t("shipmentGone")}
      parent={GOING_OUT}
    >
      {(shipment) => {
        const other =
          shipment.buildingId === building.id
            ? undefined
            : buildings.find((one) => one.id === shipment.buildingId);
        return other ? (
          <Elsewhere
            title={title}
            parent={GOING_OUT}
            text={t("elsewhere", { building: other.name })}
            buildingId={other.id}
          />
        ) : (
          children(shipment)
        );
      }}
    </OneRecord>
  );
}

/** One thing that left. */
export function WithDispatch({
  id,
  title,
  children,
}: {
  readonly id: string | undefined;
  readonly title: string;
  readonly children: (dispatch: DeliveryNote) => ReactNode;
}) {
  const t = useTranslations("StockTrade");
  const { warehouseId } = useDesk();
  const outcome = useQuery(
    shipmentRefs.dispatch,
    id === undefined ? "skip" : { warehouseId, dispatchId: id },
  );
  return (
    <OneRecord
      outcome={id === undefined ? NO_RECORD : outcome}
      title={title}
      gone={t("shipmentGone")}
      parent={GOING_OUT}
    >
      {children}
    </OneRecord>
  );
}

/** A page that changes something, for somebody who may only look. */
export function MayDo({
  right,
  title,
  parent,
  children,
}: {
  readonly right: "planWork" | "handleGoods";
  readonly title: string;
  readonly parent: DeskPage;
  readonly children: ReactNode;
}) {
  const t = useTranslations("StockTrade");
  return useCan("stock", right) ? (
    children
  ) : (
    <PanelPage title={title} parent={parent}>
      <p className="text-sm text-muted">{t(`noRight.${right}`)}</p>
    </PanelPage>
  );
}
