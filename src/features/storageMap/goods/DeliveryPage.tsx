"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import {
  DescriptionList,
  type DescriptionItem,
} from "@/components/ui/DescriptionList";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useCan } from "@/hooks/useCan";
import {
  deliveryRefs,
  type DeliveryPage as Delivery,
} from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { useHeld } from "../parts/useHeld";
import { TextLine } from "../parts/fields";
import { FormEnd } from "./FormEnd";
import { Meter } from "../parts/Meter";
import { COMING_IN } from "../parts/address";

const MAX_REASON = 200;

/** What was ordered, what came of it, and what to do next. */
export function DeliveryPage({
  delivery: live,
  closes,
}: {
  readonly delivery: Delivery;
  /** Asks why the rest will not come. */
  readonly closes: boolean;
}) {
  const t = useTranslations("StockGoods.delivery");
  const words = useWords();
  const { open } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const mayReceive = useCan("stock", "handleGoods");
  const cancel = useStockTask(deliveryRefs.cancel);
  const delivery = useHeld(live, cancel.busy);
  const { status } = delivery;
  const isOpen = status === "EXPECTED" || status === "REQUESTED";
  const came = delivery.came.length > 0;
  if (closes && mayPlan) return <CloseRest live={delivery} />;

  const facts: (DescriptionItem | false)[] = [
    {
      label: t(status === "REQUESTED" ? "neededBy" : "arrives"),
      value: words.day(delivery.expectedOn),
    },
    delivery.reference !== null && {
      label: t("reference"),
      value: delivery.reference,
    },
    { label: t("number"), value: delivery.number },
    delivery.by.name !== "" && { label: t("by"), value: delivery.by.name },
    delivery.note !== null && { label: t("note"), value: delivery.note },
  ];
  return (
    <PanelPage
      title={
        delivery.supplierName
          ? t("title", { from: delivery.supplierName })
          : t("titleRequest", { number: delivery.number })
      }
      side={
        delivery.late ? (
          <StatusBadge
            tone="warning"
            label={t("late", { days: -words.daysTo(delivery.expectedOn) })}
          />
        ) : (
          <StatusBadge
            tone={
              status === "DONE"
                ? "success"
                : status === "CANCELLED"
                  ? "muted"
                  : "pending"
            }
            label={t(`status.${status}`)}
          />
        )
      }
      parent={COMING_IN}
      foot={
        isOpen ? (
          <>
            {mayPlan && status === "EXPECTED" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => open({ at: "expect", id: delivery.id })}
              >
                {t("change")}
              </Button>
            ) : null}
            {status === "REQUESTED" ? (
              mayPlan ? (
                <Button
                  type="button"
                  onClick={() => open({ at: "expect", id: delivery.id })}
                >
                  {t("order")}
                </Button>
              ) : null
            ) : mayReceive ? (
              <Button
                type="button"
                onClick={() => open({ at: "receive", id: delivery.id })}
              >
                {t("receive")}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {delivery.closedReason === null ? null : (
        <Notice title={t("wasClosed", { reason: delivery.closedReason })} />
      )}
      <DescriptionList
        layout="dense"
        items={facts.filter((fact) => fact !== false)}
      />
      <Group
        title={t("products")}
        items={delivery.lines}
        keyOf={({ product }) => product.productId}
        first={20}
      >
        {(line) => (
          <Line line={line} open={isOpen} asked={status === "REQUESTED"} />
        )}
      </Group>
      {status === "REQUESTED" ? null : came ? (
        <Group title={t("came")} items={delivery.came} keyOf={({ id }) => id}>
          {(receipt) => <Receipt receipt={receipt} />}
        </Group>
      ) : (
        <p className="text-sm text-muted">{t("nothingCame")}</p>
      )}
      {isOpen && mayPlan && came ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            open({ at: "delivery", id: delivery.id, tab: "close" })
          }
        >
          {t("closeRest")}
        </Button>
      ) : null}
      <CancelDelivery
        delivery={delivery}
        task={cancel}
        offered={isOpen && mayPlan && !came}
      />
    </PanelPage>
  );
}

function Line({
  line: { product, quantity, received, refused, due },
  open: isOpen,
  asked,
}: {
  readonly line: Delivery["lines"][number];
  readonly open: boolean;
  /** Nobody ordered it yet, so nothing can have come. */
  readonly asked: boolean;
}) {
  const t = useTranslations("StockGoods.delivery");
  const words = useWords();
  const { open } = useDesk();
  const amount = (pieces: number) => words.pieces(pieces, product.productId);
  return (
    <ListRow
      title={product.name}
      facts={
        asked
          ? amount(quantity)
          : words.line(
              t("ofAll", {
                received: words.number(received),
                all: amount(quantity),
              }),
              refused > 0 && t("refused", { amount: words.number(refused) }),
            )
      }
      value={
        asked
          ? undefined
          : due === 0
            ? t("complete")
            : isOpen
              ? t("due", { amount: words.number(due) })
              : t("notComing", { amount: words.number(due) })
      }
      onOpen={() => open({ at: "product", id: product.productId })}
    >
      {asked ? null : (
        <Meter share={quantity ? received / quantity : 1} className="mt-1.5" />
      )}
    </ListRow>
  );
}

function Receipt({ receipt }: { readonly receipt: Delivery["came"][number] }) {
  const t = useTranslations("StockGoods.delivery");
  const words = useWords();
  const { reasonText } = useStockTexts();
  return (
    <ListRow
      title={words.line(
        words.moment(receipt.at),
        receipt.by.name,
        receipt.deliveryNote,
      )}
    >
      {receipt.lines.map((line, i) => {
        const amount = (pieces: number) =>
          words.pieces(pieces, line.product.productId);
        return (
          <span
            key={i}
            className="block text-xs leading-4 wrap-anywhere text-muted"
          >
            {words.line(
              t("lineCame", {
                product: line.product.name,
                amount: amount(line.pieces),
              }),
              line.pallets > 0 && words.pallets(line.pallets),
              line.lot && t("lot", { lot: line.lot }),
              line.extra > 0 && t("apart", { amount: amount(line.extra) }),
              line.refused > 0 &&
                t("refusedWhy", {
                  amount: amount(line.refused),
                  reason: reasonText(line.refusedReason ?? ""),
                }),
            )}
          </span>
        );
      })}
    </ListRow>
  );
}

/** The question outlives its button: it closes after the delivery has. */
function CancelDelivery({
  delivery,
  task,
  offered,
}: {
  readonly delivery: Delivery;
  readonly task: ReturnType<typeof useStockTask<typeof deliveryRefs.cancel>>;
  readonly offered: boolean;
}) {
  const t = useTranslations("StockGoods.delivery.cancel");
  const { eventText } = useStockTexts();
  const { warehouseId, back } = useDesk();
  const [asks, setAsks] = useState(false);
  const dialog = useRef<DialogCompletionHandle>(null);
  const kind = delivery.status === "REQUESTED" ? "request" : "delivery";
  return (
    <>
      {offered ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setAsks(true)}
        >
          {t(`${kind}.open`)}
        </Button>
      ) : null}
      <ConfirmDialog
        open={asks}
        onOpenChange={(next) => {
          setAsks(next);
          task.clear();
        }}
        completionRef={dialog}
        title={t(`${kind}.title`)}
        description={t(`${kind}.help`)}
        cancelLabel={t("keep")}
        confirmLabel={t(`${kind}.confirm`)}
        pendingLabel={t(`${kind}.confirm`)}
        tone="destructive"
        pending={task.busy}
        error={task.failure?.message}
        onConfirm={() =>
          // The question closes first: it is a Back step of its own.
          task.send(
            { warehouseId, deliveryId: delivery.id },
            eventText({
              key:
                kind === "request"
                  ? "flows.requestCancelled"
                  : "flows.deliveryCancelled",
              values: { number: delivery.number },
            }),
            () =>
              dialog.current?.complete(() => {
                setAsks(false);
                back(COMING_IN);
              }),
          )
        }
      />
    </>
  );
}

/** The supplier will not send what is still due. */
function CloseRest({ live }: { readonly live: Delivery }) {
  const t = useTranslations("StockGoods.delivery.close");
  const { errorText, eventText } = useStockTexts();
  const words = useWords();
  const { warehouseId, back } = useDesk();
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const task = useStockTask(deliveryRefs.closeRest, {
    dirty: reason !== "",
    reset: () => setReason(""),
  });
  const delivery = useHeld(live, task.busy);
  const parent = { at: "delivery", id: delivery.id } as const;
  const why = reason.trim();
  return (
    <PanelPage
      title={t("title")}
      facts={words.line(delivery.supplierName, delivery.number)}
      parent={parent}
      onSubmit={() => {
        setTried(true);
        if (!why) return;
        task.send(
          { warehouseId, deliveryId: delivery.id, reason: why },
          eventText({
            key: "flows.restClosed",
            values: { number: delivery.number, note: why },
          }),
          () => back(parent),
        );
      }}
      foot={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={task.busy}
            onClick={() => back(parent)}
          >
            {t("keep")}
          </Button>
          <Button type="submit" pending={task.busy}>
            {t("save")}
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">{t("help")}</p>
      <ul className="space-y-0.5 text-sm">
        {delivery.lines
          .filter(({ due }) => due > 0)
          .map(({ product, due }) => (
            <li key={product.productId}>
              {t("line", {
                product: product.name,
                amount: words.pieces(due, product.productId),
              })}
            </li>
          ))}
      </ul>
      <TextLine
        label={t("reason")}
        value={reason}
        maxLength={MAX_REASON}
        onValueChange={(next) => {
          setReason(next);
          task.clear();
        }}
        error={
          tried && !why ? errorText("REASON_NEEDED") : task.errorOf("reason")
        }
      />
      <FormEnd task={task} />
    </PanelPage>
  );
}
