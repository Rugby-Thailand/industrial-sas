"use client";

import { useTranslations } from "next-intl";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useCan } from "@/hooks/useCan";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { shipmentRefs, transferRefs } from "@/lib/convex/stockApi";
import { usePaged } from "../data/usePaged";
import { useDesk } from "../desk/DeskContext";
import { canFill } from "../parts/canLeave";
import { Group } from "../parts/Group";
import { PagedGroup } from "../parts/PagedGroup";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { useTradeWords } from "./useTradeWords";

type Planned = NonNullable<RefValue<typeof shipmentRefs.list>>["items"][number];

const FINISHED = 10;

/** Planned shipments, what other buildings still have to confirm, what left. */
export function GoingOut() {
  const t = useTranslations("StockTrade.out");
  const words = useWords();
  const trade = useTradeWords();
  const { warehouseId, building, today, open } = useDesk();
  const at = { warehouseId, buildingId: building.id };
  const planned = useQuery(shipmentRefs.list, { ...at, today });
  const leaving = useQuery(transferRefs.leaving, at);
  const sent = usePaged(shipmentRefs.sent, at, FINISHED);
  return (
    <>
      <DataGate outcome={planned}>
        {(answer) => (
          <>
            {answer?.items.length ? null : (
              <p className="text-sm text-muted">{t("nonePlanned")}</p>
            )}
            <Group
              title={t("planned")}
              items={answer?.items ?? NONE}
              keyOf={(shipment) => shipment.id}
            >
              {(shipment) => <PlannedRow shipment={shipment} />}
            </Group>
            {answer?.more ? (
              <p className="text-xs text-muted">
                {t("more", { count: answer.items.length })}
              </p>
            ) : null}
          </>
        )}
      </DataGate>
      <Group
        title={t("onTheWay")}
        helpText={t("onTheWayHelp")}
        items={(leaving?.ok && leaving.value?.items) || NONE}
        keyOf={(transfer) => transfer.id}
      >
        {(transfer) => (
          <ListRow
            title={t("to", { building: transfer.to.name })}
            facts={words.line(
              t("sentAt", { when: words.moment(transfer.sentAt) }),
              transfer.reference ?? transfer.number,
              t("waitsForThem"),
            )}
            value={words.pallets(transfer.pallets.length)}
          />
        )}
      </Group>
      <PagedGroup
        title={t("shipped")}
        paged={sent}
        keyOf={(dispatch) => dispatch.id}
      >
        {(dispatch) => (
          <ListRow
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
      </PagedGroup>
    </>
  );
}
const NONE: readonly never[] = [];

function PlannedRow({ shipment }: { readonly shipment: Planned }) {
  const t = useTranslations("StockTrade.out");
  const words = useWords();
  const trade = useTradeWords();
  const { warehouseId, open, board, today } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const mayHandle = useCan("stock", "handleGoods");
  const fill = useStockTask(shipmentRefs.fill);
  const { short, loaded, waiting, pallets } = shipment;
  const name = trade.nameOf(shipment);
  return (
    <ListRow
      title={name}
      facts={words.line(
        words.day(shipment.leavesOn),
        shipment.reference ?? shipment.number,
        loaded > 0 && t("loaded", { count: loaded }),
        waiting > 0 && t("inWaitingArea", { count: waiting }),
      )}
      value={
        <span className="flex flex-col items-end gap-0.5">
          {words.pallets(pallets)}
          {shipment.late ? (
            <StatusBadge
              compact
              tone="warning"
              label={trade.late(shipment.leavesOn)}
            />
          ) : null}
        </span>
      }
      onOpen={() => open({ at: "shipment", id: shipment.id })}
      actions={
        mayHandle && pallets > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t(loaded > 0 ? "goOnWith" : "loadOf", { name })}
            onClick={() => open({ at: "load", id: shipment.id })}
          >
            {t(loaded > 0 ? "goOn" : "load")}
          </Button>
        ) : null
      }
      footer={
        short.length ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <p className="min-w-0 flex-1 basis-40 text-xs leading-4 text-warning">
                {t("short", { what: trade.lines(short) })}
              </p>
              {mayPlan && canFill(board.stock.places, shipment, today) ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  pending={fill.busy}
                  aria-label={t("fillOf", { name })}
                  onClick={() =>
                    fill.act(
                      { warehouseId, shipmentId: shipment.id },
                      t("filled", { name }),
                    )
                  }
                >
                  {t("fill")}
                </Button>
              ) : null}
            </div>
            <ErrorNotice message={fill.failure?.message ?? null} />
          </>
        ) : null
      }
    />
  );
}
