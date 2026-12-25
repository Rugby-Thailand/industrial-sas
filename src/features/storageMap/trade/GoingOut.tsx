"use client";

import { Building2, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataGate } from "@/components/system/DataGate";
import { ListRow } from "@/components/ui/ListRow";
import { useQuery } from "@/lib/convex/react";
import { shipmentRefs, transferRefs } from "@/lib/convex/stockApi";
import { usePaged } from "../data/usePaged";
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
  const onTheWay = (leaving?.ok && leaving.value?.items) || NONE;
  return (
    <>
      <DataGate outcome={planned}>
        {(answer) => {
          const shipments = answer?.items ?? NONE;
          return (
            <>
              {shipments.length + onTheWay.length ? null : (
                <p className="text-sm text-muted">{t("nonePlanned")}</p>
              )}
              <Group
                quiet
                title={io("out")}
                items={[
                  ...shipments.map((shipment) => ({
                    key: shipment.id as string,
                    row: <ShipmentRow shipment={shipment} />,
                  })),
                  ...onTheWay.map((transfer) => ({
                    key: transfer.id as string,
                    row: (
                      <ListRow
                        leading={
                          <RowIcon
                            tone="plain"
                            icon={Building2}
                            said={t("waitsForThem")}
                          />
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
                ]}
                keyOf={({ key }) => key}
              >
                {({ row }) => row}
              </Group>
              {answer?.more ? (
                <p className="text-xs text-muted">
                  {t("more", { count: shipments.length })}
                </p>
              ) : null}
            </>
          );
        }}
      </DataGate>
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
