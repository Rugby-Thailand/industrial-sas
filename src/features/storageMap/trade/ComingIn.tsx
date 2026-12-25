"use client";

import {
  Building2,
  MessageSquare,
  PackageCheck,
  PackageX,
  Truck,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { deliveryRefs, transferRefs } from "@/lib/convex/stockApi";
import { roundPieces } from "../../../../convex/model/stock/shipping";
import { usePaged } from "../data/usePaged";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { DueDay } from "../parts/Late";
import { PagedFold } from "../parts/PagedFold";
import { Person } from "../parts/Person";
import { RowIcon } from "../parts/RowIcon";
import { useStockTask } from "../parts/useStockTask";
import { useTradeWords } from "../parts/useTradeWords";
import { useWords } from "../parts/useWords";

type Delivery = NonNullable<
  RefValue<typeof deliveryRefs.list>
>["items"][number];
type Transfer = NonNullable<
  RefValue<typeof transferRefs.coming>
>["items"][number];
type Kept = NonNullable<
  RefValue<typeof deliveryRefs.keptApart>
>["items"][number];

const FINISHED = 6;

/** Deliveries, what other buildings sent, what is kept apart, and requests. */
export function ComingIn() {
  const t = useTranslations("StockTrade.in");
  const io = useTranslations("StockTrade.io");
  const { warehouseId, building, today } = useDesk();
  const at = { warehouseId, buildingId: building.id };
  const deliveries = useQuery(deliveryRefs.list, { ...at, today });
  const transfers = useQuery(transferRefs.coming, at);
  const kept = useQuery(deliveryRefs.keptApart, at);
  const closed = usePaged(
    deliveryRefs.list,
    { ...at, closed: true, today },
    FINISHED,
  );
  return (
    <>
      <DataGate outcome={deliveries}>
        {(answer) => {
          const items = answer?.items ?? [];
          const rows = [
            ...items
              .filter(({ status }) => status === "EXPECTED")
              .map((delivery) => ({
                key: delivery.id as string,
                row: <DeliveryRow delivery={delivery} />,
              })),
            ...((transfers?.ok && transfers.value?.items) || []).map(
              (transfer) => ({
                key: transfer.id as string,
                row: <TransferRow transfer={transfer} />,
              }),
            ),
            ...((kept?.ok && kept.value?.items) || []).map((goods) => ({
              key: goods.id as string,
              row: <KeptRow goods={goods} />,
            })),
            ...items
              .filter(({ status }) => status === "REQUESTED")
              .map((request) => ({
                key: request.id as string,
                row: <RequestRow request={request} />,
              })),
          ];
          return (
            <>
              {rows.length ? null : (
                <p className="text-sm text-muted">{t("noDeliveries")}</p>
              )}
              <Group
                quiet
                title={io("in")}
                items={rows}
                keyOf={({ key }) => key}
                first={10}
              >
                {({ row }) => row}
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
      <PagedFold
        title={t("received")}
        icon={PackageCheck}
        paged={closed}
        keyOf={(delivery) => delivery.id}
      >
        {(delivery) => <ReceivedRow delivery={delivery} />}
      </PagedFold>
    </>
  );
}

function DeliveryRow({ delivery }: { readonly delivery: Delivery }) {
  const t = useTranslations("StockTrade.in");
  const { open } = useDesk();
  const mayHandle = useCan("stock", "handleGoods");
  const name = delivery.supplierName ?? delivery.number;
  return (
    <ListRow
      arrow={false}
      leading={<RowIcon icon={Truck} said={t("kinds.delivery")} />}
      title={name}
      facts={
        <>
          <DueDay day={delivery.expectedOn} late={delivery.late} />
          {` · ${delivery.reference ?? delivery.number}`}
        </>
      }
      onOpen={() => open({ at: "delivery", id: delivery.id })}
      actions={
        mayHandle ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("receiveFrom", { name })}
            onClick={() => open({ at: "receive", id: delivery.id })}
          >
            {t("receive")}
          </Button>
        ) : null
      }
    />
  );
}

/** What another building sent, and this one has not confirmed yet. */
function TransferRow({ transfer }: { readonly transfer: Transfer }) {
  const t = useTranslations("StockTrade.in");
  const words = useWords();
  const { open } = useDesk();
  return (
    <ListRow
      leading={<RowIcon icon={Building2} said={t("kinds.transfer")} />}
      title={t("from", { building: transfer.from.name })}
      facts={words.line(
        words.moment(transfer.sentAt),
        words.pallets(transfer.pallets.length),
        transfer.reference ?? transfer.number,
      )}
      onOpen={() => open({ at: "arrive", id: transfer.id })}
    />
  );
}

/** More than was ordered, or something else: no stock until somebody decides. */
function KeptRow({ goods }: { readonly goods: Kept }) {
  const t = useTranslations("StockTrade.in");
  const words = useWords();
  const { reasonText } = useStockTexts();
  const { open } = useDesk();
  return (
    <ListRow
      leading={
        <RowIcon icon={PackageX} tone="warning" said={t("kinds.kept")} />
      }
      title={goods.product.name}
      facts={words.line(
        t("kept"),
        words.pieces(goods.pieces, goods.product.productId),
        reasonText(goods.reason),
      )}
      onOpen={() => open({ at: "kept", id: goods.id })}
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
      arrow={false}
      leading={
        <RowIcon icon={MessageSquare} tone="plain" said={t("kinds.request")} />
      }
      title={what}
      facts={
        <span className="inline-flex max-w-full items-center gap-1.5">
          <Person
            name={request.by.name}
            said={t("askedBy", { name: request.by.name })}
          />
          {words.line(
            t("neededOn", { day: words.day(request.expectedOn) }),
            request.note,
          )}
        </span>
      }
      onOpen={() => open({ at: "delivery", id: request.id })}
      actions={
        mayPlan ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={t("orderedOf", { what })}
              onClick={() => open({ at: "expect", id: request.id })}
            >
              {t("ordered")}
            </Button>
            <IconButton
              variant="ghost"
              pending={cancel.busy}
              label={t("cancelRequestOf", { what })}
              className="text-muted"
              onClick={() =>
                cancel.act(
                  { warehouseId, deliveryId: request.id },
                  t("requestCancelled", { number: request.number }),
                )
              }
            >
              <X aria-hidden="true" />
            </IconButton>
          </>
        ) : null
      }
      footer={<ErrorNotice message={cancel.failure?.message ?? null} />}
    />
  );
}

function ReceivedRow({ delivery }: { readonly delivery: Delivery }) {
  const words = useWords();
  const { open } = useDesk();
  return (
    <ListRow
      arrow={false}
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
