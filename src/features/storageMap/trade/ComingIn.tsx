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
import { deliveryRefs, transferRefs } from "@/lib/convex/stockApi";
import { roundPieces } from "../../../../convex/model/stock/shipping";
import { usePaged } from "../data/usePaged";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { PagedGroup } from "../parts/PagedGroup";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { useTradeWords } from "./useTradeWords";

type Delivery = NonNullable<
  RefValue<typeof deliveryRefs.list>
>["items"][number];

const FINISHED = 6;

/** Deliveries, what other buildings sent, what is kept apart, and requests. */
export function ComingIn() {
  const t = useTranslations("StockTrade.in");
  const { warehouseId, building, board, today, open } = useDesk();
  const mayHandle = useCan("stock", "handleGoods");
  const at = { warehouseId, buildingId: building.id };
  const deliveries = useQuery(deliveryRefs.list, { ...at, today });
  const closed = usePaged(
    deliveryRefs.list,
    { ...at, closed: true, today },
    FINISHED,
  );
  const waiting = board.unplaced.waiting.length;
  return (
    <>
      <DataGate outcome={deliveries}>
        {(answer) => {
          const items = answer?.items ?? [];
          const expected = items.filter((item) => item.status === "EXPECTED");
          return (
            <>
              {expected.length ? null : (
                <p className="text-sm text-muted">{t("noDeliveries")}</p>
              )}
              <Group
                title={t("deliveries")}
                items={expected}
                keyOf={(delivery) => delivery.id}
              >
                {(delivery) => <DeliveryRow delivery={delivery} />}
              </Group>
              <Transfers />
              <KeptApart />
              <Group
                title={t("requests")}
                items={items.filter((item) => item.status === "REQUESTED")}
                keyOf={(delivery) => delivery.id}
              >
                {(delivery) => <RequestRow request={delivery} />}
              </Group>
              {answer?.more ? (
                <p className="text-xs text-muted">
                  {t("more", { count: items.length })}
                </p>
              ) : null}
            </>
          );
        }}
      </DataGate>
      {waiting || mayHandle ? (
        <div className="text-sm text-muted">
          {waiting ? (
            <div className="flex flex-wrap items-center">
              <span>{t("waiting", { count: waiting })}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => open({ at: "todo" })}
              >
                {t("openTodo")}
              </Button>
            </div>
          ) : null}
          {mayHandle ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-3 dense:-ml-2"
              onClick={() => open({ at: "comeBack" })}
            >
              {t("cameBack")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <PagedGroup
        title={t("received")}
        paged={closed}
        keyOf={(delivery) => delivery.id}
      >
        {(delivery) => <ReceivedRow delivery={delivery} />}
      </PagedGroup>
    </>
  );
}

function DeliveryRow({ delivery }: { readonly delivery: Delivery }) {
  const t = useTranslations("StockTrade.in");
  const words = useWords();
  const trade = useTradeWords();
  const { open } = useDesk();
  const mayHandle = useCan("stock", "handleGoods");
  const due = delivery.lines.filter((line) => line.due > 0);
  return (
    <ListRow
      title={delivery.supplierName ?? delivery.number}
      facts={words.line(
        words.day(delivery.expectedOn),
        delivery.reference,
        trade.list(due.map((line) => trade.piecesOf(line.due, line.product))),
      )}
      status={
        delivery.late ? (
          <StatusBadge
            compact
            tone="warning"
            label={trade.late(delivery.expectedOn)}
          />
        ) : null
      }
      onOpen={() => open({ at: "delivery", id: delivery.id })}
      actions={
        mayHandle ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("receiveFrom", {
              name: delivery.supplierName ?? delivery.number,
            })}
            onClick={() => open({ at: "receive", id: delivery.id })}
          >
            {t("receive")}
          </Button>
        ) : null
      }
    />
  );
}

/** Asked for by the people here; nobody ordered it yet. */
function RequestRow({ request }: { readonly request: Delivery }) {
  const t = useTranslations("StockTrade.in");
  const words = useWords();
  const trade = useTradeWords();
  const { warehouseId, open } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const cancel = useStockTask(deliveryRefs.cancel);
  const what = trade.list(
    request.lines.map((line) => trade.piecesOf(line.quantity, line.product)),
  );
  return (
    <ListRow
      title={what}
      facts={words.line(
        t("neededBy", {
          name: request.by.name,
          day: words.day(request.expectedOn),
        }),
        request.note,
      )}
      onOpen={() => open({ at: "delivery", id: request.id })}
      footer={
        mayPlan ? (
          <>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                pending={cancel.busy}
                aria-label={t("cancelRequestOf", { what })}
                onClick={() =>
                  cancel.act(
                    { warehouseId, deliveryId: request.id },
                    t("requestCancelled", { number: request.number }),
                  )
                }
              >
                {t("cancelRequest")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={t("orderedOf", { what })}
                onClick={() => open({ at: "expect", id: request.id })}
              >
                {t("ordered")}
              </Button>
            </div>
            <ErrorNotice message={cancel.failure?.message ?? null} />
          </>
        ) : null
      }
    />
  );
}

function ReceivedRow({ delivery }: { readonly delivery: Delivery }) {
  const words = useWords();
  const { open } = useDesk();
  return (
    <ListRow
      title={delivery.supplierName ?? delivery.number}
      facts={words.line(
        // Closed without anything, it only has the day it was expected.
        delivery.cameAt === null
          ? words.day(delivery.expectedOn)
          : words.moment(delivery.cameAt),
        delivery.reference,
        delivery.closedReason,
      )}
      value={words.pieces(
        roundPieces(
          delivery.lines.reduce((sum, { received }) => sum + received, 0),
        ),
      )}
      onOpen={() => open({ at: "delivery", id: delivery.id })}
    />
  );
}

/** What another building sent, and this one has not confirmed yet. */
function Transfers() {
  const t = useTranslations("StockTrade.in");
  const words = useWords();
  const { warehouseId, building, open } = useDesk();
  const coming = useQuery(transferRefs.coming, {
    warehouseId,
    buildingId: building.id,
  });
  return (
    <Group
      title={t("transfers")}
      items={(coming?.ok && coming.value?.items) || NONE}
      keyOf={(transfer) => transfer.id}
    >
      {(transfer) => (
        <ListRow
          title={t("from", { building: transfer.from.name })}
          facts={words.line(
            t("sent", { when: words.moment(transfer.sentAt) }),
            transfer.reference ?? transfer.number,
          )}
          value={words.pallets(transfer.pallets.length)}
          onOpen={() => open({ at: "arrive", id: transfer.id })}
        />
      )}
    </Group>
  );
}

function KeptApart() {
  const t = useTranslations("StockTrade.in");
  const words = useWords();
  const { reasonText } = useStockTexts();
  const { warehouseId, building, open } = useDesk();
  const kept = useQuery(deliveryRefs.keptApart, {
    warehouseId,
    buildingId: building.id,
  });
  return (
    <Group
      title={t("kept")}
      helpText={t("keptHelp")}
      items={(kept?.ok && kept.value?.items) || NONE}
      keyOf={(goods) => goods.id}
    >
      {(goods) => (
        <ListRow
          title={goods.product.name}
          facts={words.line(
            goods.supplierName && t("from", { building: goods.supplierName }),
            reasonText(goods.reason),
          )}
          value={words.pieces(goods.pieces, goods.product.productId)}
          onOpen={() => open({ at: "kept", id: goods.id })}
        />
      )}
    </Group>
  );
}
const NONE: readonly never[] = [];
