"use client";

import { Building2, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ListRow } from "@/components/ui/ListRow";
import { useQuery } from "@/lib/convex/react";
import { shipmentRefs, transferRefs } from "@/lib/convex/stockApi";
import { usePaged } from "@/features/storageKit";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { PagedFold } from "../parts/PagedFold";
import { RowIcon } from "../parts/RowIcon";
import { ShipmentRow } from "../parts/ShipmentRow";
import { useTradeWords } from "../parts/useTradeWords";
import { useWords } from "../parts/useWords";

const FINISHED = 10;

/** Planned shipments, what other buildings still have to confirm, what left. */
export function GoingOut() {
  const t = useTranslations("StockTrade.out");
  const io = useTranslations("StockTrade.io");
  const words = useWords();
  const trade = useTradeWords();
  const { warehouseId, building, today, open } = useDesk();
  const at = { warehouseId, buildingId: building.id };
  const planned = useQuery(shipmentRefs.list, { ...at, today });
  const leaving = useQuery(transferRefs.leaving, at);
  const sent = usePaged(shipmentRefs.sent, at, FINISHED);
  const outcomes = [planned, leaving];
  const denied = outcomes.find((one) => one !== undefined && !one.ok);
  const loading = outcomes.some((one) => one === undefined);
  const shipments = (planned?.ok && planned.value?.items) || NONE;
  const onTheWay = (leaving?.ok && leaving.value?.items) || NONE;
  const rows = [
    ...shipments.map((shipment) => ({
      key: shipment.id as string,
      row: <ShipmentRow shipment={shipment} />,
    })),
    ...onTheWay.map((transfer) => ({
      key: transfer.id as string,
      row: (
        <ListRow
          leading={
            <RowIcon tone="plain" icon={Building2} said={t("waitsForThem")} />
          }
          title={t("to", { building: transfer.to.name })}
          facts={words.line(
            words.moment(transfer.sentAt),
            words.pallets(transfer.pallets.length),
            t("waitsForThem"),
          )}
        />
      ),
    })),
  ];
  const more = outcomes.some((one) => one?.ok && one.value?.more);
  return (
    <>
      {rows.length ? (
        <Group quiet title={io("out")} items={rows} keyOf={({ key }) => key}>
          {({ row }) => row}
        </Group>
      ) : denied ? null : loading ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      ) : (
        <p className="text-sm text-muted">{t("nonePlanned")}</p>
      )}
      {denied ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: denied.requestId }}
        />
      ) : null}
      {more ? (
        <p className="text-xs text-muted">
          {t("more", { count: rows.length })}
        </p>
      ) : null}
      <PagedFold
        title={t("shipped")}
        icon={Truck}
        paged={sent}
        keyOf={(dispatch) => dispatch.id}
      >
        {(dispatch) => (
          <ListRow
            arrow={false}
            title={trade.nameOf(dispatch)}
            facts={words.line(
              words.moment(dispatch.sentAt),
              dispatch.reference ?? dispatch.number,
              dispatch.returned > 0 &&
                t("cameBack", { amount: words.pieces(dispatch.returned) }),
              dispatch.missing > 0 &&
                t("missing", { amount: words.pieces(dispatch.missing) }),
            )}
            value={words.pallets(dispatch.pallets)}
            onOpen={() => open({ at: "sent", id: dispatch.id })}
          />
        )}
      </PagedFold>
    </>
  );
}
const NONE: readonly never[] = [];
