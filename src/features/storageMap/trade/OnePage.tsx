"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import type { TenantOutcome } from "@/lib/convex/ledgerState";
import { useQuery } from "@/lib/convex/react";
import {
  shipmentRefs,
  type DeliveryNote,
  type ShipmentPage,
} from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";
import { GOING_OUT } from "./address";

/** A page about one record: it waits for it, or says that it is not there. */
export function OnePage<Value>({
  outcome,
  title,
  gone,
  parent,
  children,
}: {
  readonly outcome: TenantOutcome<Value | null> | undefined;
  /** While the record itself is not here yet. */
  readonly title: string;
  readonly gone: string;
  readonly parent: DeskPage;
  readonly children: (value: Value) => ReactNode;
}) {
  if (outcome?.ok && outcome.value !== null) return children(outcome.value);
  return (
    <PanelPage title={title} parent={parent}>
      <DataGate outcome={outcome}>
        {() => <p className="text-sm text-muted">{gone}</p>}
      </DataGate>
    </PanelPage>
  );
}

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
  const { warehouseId, today, building, buildings, open, page } = useDesk();
  const outcome = useQuery(
    shipmentRefs.get,
    id === undefined ? "skip" : { warehouseId, shipmentId: id, today },
  );
  return (
    <OnePage
      outcome={id === undefined ? NOTHING : outcome}
      title={title}
      gone={t("shipmentGone")}
      parent={GOING_OUT}
    >
      {(shipment) => {
        const other =
          shipment.buildingId === building.id
            ? undefined
            : buildings.find((one) => one.id === shipment.buildingId);
        // The map beside this page is the one of another building.
        return other ? (
          <PanelPage title={title} parent={GOING_OUT}>
            <Notice
              tone="accent"
              title={t("elsewhere", { building: other.name })}
              action={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    open(page, { replace: true, buildingId: other.id })
                  }
                >
                  {t("openThere")}
                </Button>
              }
            />
          </PanelPage>
        ) : (
          children(shipment)
        );
      }}
    </OnePage>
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
    <OnePage
      outcome={id === undefined ? NOTHING : outcome}
      title={title}
      gone={t("shipmentGone")}
      parent={GOING_OUT}
    >
      {children}
    </OnePage>
  );
}
/** An address without an id. */
const NOTHING = { ok: true, requestId: "", value: null } as const;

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
