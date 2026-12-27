"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import type { DeliveryNote, ShipmentPage } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { GOING_OUT, readShipTab, type ShipStart } from "../parts/address";
import { MayDo, WithDispatch, WithShipment } from "./records";
import { newLine, type ShipDraft } from "./shipDraft";
import { ShipForm } from "./ShipForm";
import { isPlannedHere, ShipmentClosed } from "./ShipmentPage";

/** Plans what leaves: a new shipment, or changes to a planned one. */
export function ShipPage({
  id,
  tab,
}: {
  readonly id: string | undefined;
  readonly tab: string | undefined;
}) {
  const t = useTranslations("StockTrade.ship");
  const { building } = useDesk();
  const start = useMemo(() => readShipTab(tab), [tab]);
  const title = t(id === undefined ? "title" : "changeTitle");
  return (
    <MayDo right="planWork" title={title} parent={GOING_OUT}>
      {id !== undefined ? (
        <WithShipment id={id} title={title}>
          {(shipment) =>
            isPlannedHere(shipment) ? (
              <ChangeShipment shipment={shipment} />
            ) : (
              <ShipmentClosed shipment={shipment} />
            )
          }
        </WithShipment>
      ) : start?.kind === "again" ? (
        <WithDispatch id={start.dispatchId} title={title}>
          {(dispatch) => <SameAgain dispatch={dispatch} />}
        </WithDispatch>
      ) : (
        <NewShipment key={`${building.id}/${tab ?? ""}`} start={start} />
      )}
    </MayDo>
  );
}

function NewShipment({
  start,
}: {
  readonly start: Extract<ShipStart, { kind: "product" }> | null;
}) {
  const { picked, buildings, today } = useDesk();
  // What was ticked when it was opened: saving takes the ticks away.
  const [initial] = useState<ShipDraft>(() => {
    const other = buildings.find(({ id }) => id === start?.toBuildingId);
    return {
      lines:
        start || picked.size === 0
          ? [newLine(0, start?.productId ?? null)]
          : [],
      byHand: start ? [] : [...picked],
      to: other
        ? { kind: "BUILDING", buildingId: other.id, name: other.name }
        : null,
      leavesOn: today,
      reference: "",
    };
  });
  return <ShipForm initial={initial} />;
}

function SameAgain({ dispatch }: { readonly dispatch: DeliveryNote }) {
  const { today } = useDesk();
  const initial = useMemo<ShipDraft>(() => {
    const pallets = new Map<string, number>();
    for (const { product } of dispatch.pallets)
      pallets.set(product.productId, (pallets.get(product.productId) ?? 0) + 1);
    return {
      lines: [...pallets].map(([productId, quantity], key) => ({
        key,
        productId,
        unit: "PALLETS",
        quantity,
      })),
      byHand: [],
      to: dispatch.to,
      leavesOn: today,
      reference: "",
    };
  }, [dispatch, today]);
  return <ShipForm initial={initial} />;
}

function ChangeShipment({ shipment }: { readonly shipment: ShipmentPage }) {
  const initial = useMemo<ShipDraft>(
    () => ({
      lines: shipment.lines.map(({ product, unit, quantity }, key) => ({
        key,
        productId: product.productId,
        unit,
        quantity,
      })),
      byHand: shipment.pallets.flatMap(({ id, byHand }) =>
        byHand ? [id] : [],
      ),
      to: shipment.to,
      leavesOn: shipment.leavesOn,
      reference: shipment.reference ?? "",
      rev: shipment.rev,
    }),
    [shipment],
  );
  return <ShipForm initial={initial} shipment={shipment} />;
}
