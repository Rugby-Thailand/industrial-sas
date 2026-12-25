"use client";

import { useTranslations } from "next-intl";
import { Group } from "../../parts/Group";
import { ShipmentRow } from "../../parts/ShipmentRow";
import type { WaitingItem } from "../useWaiting";

/** Planned shipments, the first to leave first. */
export function Shipments({
  items,
}: {
  readonly items: readonly WaitingItem<"shipments">[];
}) {
  const t = useTranslations("StockWork.todo");
  return (
    <Group quiet title={t("shipments")} items={items} keyOf={({ id }) => id}>
      {(shipment) => <ShipmentRow shipment={shipment} />}
    </Group>
  );
}
