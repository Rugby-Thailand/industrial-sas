"use client";

import { useMutation } from "convex/react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { amountOf, quantityOf } from "../../../../convex/model/sales/orders";
import { CAME_BY_ICON } from "../listParts";
import { quantityText, satangText } from "../numbers";
import { Lead, LOW } from "../parts";
import { SalesFiles } from "../SalesFiles";
import { orderWrites, type OrderLine } from "./orderApi";
import { OrderForm } from "./OrderForm";
import type { OrderDesk } from "./useOrderDesk";
import { itemName } from "./useOrderCommand";

/** Something they wrote that a question is still about. */
function Marked({
  on,
  children,
}: {
  readonly on: boolean;
  readonly children: ReactNode;
}) {
  return on ? (
    <mark className="rounded-sm bg-badge-warning-surface px-1 font-semibold text-badge-warning">
      {children}
    </mark>
  ) : (
    children
  );
}

/**
 * What the customer wrote or said, with a mark on what does not match. The
 * Planner gets no price here, because the server sends none.
 */
export function TheirOrder({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.theirs");
  const ways = useTranslations("SalesOrders.cameBy");
  const { order, format, edits, draft, typing, command, may, openOnes } = desk;
  const { offer, cameBy, poNumber, lines, quotation } = order;
  const Came = CAME_BY_ICON[cameBy ?? ""] ?? Pencil;
  const priceOf = (no: number) =>
    offer?.lines.find(({ line }) => line === no)?.theirSatang;
  const priced = lines.some(({ no }) => priceOf(no) !== undefined);
  const asks = (kinds: readonly string[], line: number) =>
    openOnes.some((one) => kinds.includes(one.kind) && one.line === line);

  if (edits)
    return (
      <section aria-label={t("change")} className="grid gap-3">
        <Lead>{t("change")}</Lead>
        <OrderForm
          draft={draft.value}
          set={desk.edit}
          typing={typing}
          customerId={order.customer.customerId}
          today={format.today}
          failedField={command.failure?.field}
        >
          <OrderFiles desk={desk} />
        </OrderForm>
      </section>
    );

  const days = ({ deliveries, later, unit, no }: OrderLine) => {
    // What has neither a day nor a place is one number.
    const said = deliveries.filter(
      ({ wantedOn, place }) => wantedOn !== undefined || place,
    );
    const waits = deliveries
      .filter((one) => !said.includes(one))
      .reduce(
        (sum, { quantity }) => sum + amountOf(quantity),
        later ? amountOf(later) : 0,
      );
    const parts = said.map((delivery) => {
      const { quantity, wantedOn, place } = delivery;
      const open = openOnes.some(
        ({ kind, day }) => kind === "DAY" && day?.theirs === wantedOn,
      );
      const day =
        wantedOn === undefined ? (
          t("noDay")
        ) : (
          <Marked on={open}>{format.weekday(wantedOn)}</Marked>
        );
      const alone = deliveries.length === 1 && later === undefined;
      return (
        <li key={delivery.no}>
          {alone ? null : `${quantityText(quantity)} ${unit}, `}
          {day}
          {place ? `, ${place}` : null}
        </li>
      );
    });
    return (
      <ul className="text-sm text-muted">
        {parts}
        {waits > 0 ? (
          <li key={`${no}-later`}>
            {said.length === 0
              ? t("noDay")
              : `${quantityText(quantityOf(waits))} ${unit}, ${t("noDay")}`}
          </li>
        ) : null}
      </ul>
    );
  };
  return (
    <section aria-label={t("title")} className="grid min-w-0 gap-2">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted">
          <Came aria-hidden="true" className="size-4 shrink-0" />
          {cameBy === "LINK" && quotation
            ? t("byLink", { number: quotation.number })
            : cameBy
              ? t("cameBy", { way: ways(cameBy) })
              : t("title")}
        </p>
        {may("save") ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={LOW}
            onClick={desk.startEdits}
          >
            {t("edit")}
          </Button>
        ) : null}
      </div>
      <div className="grid gap-2 rounded-lg border border-border bg-surface p-3 shadow-sm">
        {poNumber || quotation ? (
          <p className="flex flex-wrap gap-x-3 text-sm">
            {poNumber ? (
              <span className="font-semibold wrap-anywhere">
                {/* Most of them write the letters themselves. */}
                {/^p\.?\s?o/i.test(poNumber)
                  ? poNumber
                  : t("po", { number: poNumber })}
              </span>
            ) : null}
            {quotation ? (
              <span className="text-muted">
                {t("from", { number: quotation.number })}
              </span>
            ) : null}
          </p>
        ) : null}
        <ul className="divide-y divide-border">
          {lines.map((line) => {
            const theirs = priceOf(line.no);
            return (
              <li
                key={line.no}
                className="grid gap-0.5 py-2 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 text-sm font-medium wrap-anywhere">
                    <Marked on={asks(["NEW_ITEM", "MAKE"], line.no)}>
                      {itemName(line.text)}
                    </Marked>
                  </span>
                  <span className="ml-auto flex shrink-0 gap-3 text-sm tabular-nums">
                    <span>
                      {quantityText(line.quantity)} {line.unit}
                    </span>
                    {priced ? (
                      <span
                        className={cn(
                          "min-w-12 text-right",
                          theirs === undefined && "text-muted",
                        )}
                      >
                        {theirs === undefined ? (
                          <span aria-label={t("noPrice")}>–</span>
                        ) : (
                          <Marked
                            on={asks(
                              ["PRICE_DIFFERS", "PRICE_NEEDED"],
                              line.no,
                            )}
                          >
                            {satangText(theirs)}
                          </Marked>
                        )}
                      </span>
                    ) : null}
                  </span>
                </div>
                {days(line)}
              </li>
            );
          })}
        </ul>
        {offer?.said ? (
          <p className="rounded-md bg-raised px-2.5 py-1.5 text-sm wrap-anywhere whitespace-pre-line">
            {offer.said}
          </p>
        ) : null}
      </div>
      <OrderFiles desk={desk} />
    </section>
  );
}

/** Their paper or photo. It shows prices, so the Planner gets none of it. */
function OrderFiles({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.theirs");
  const { orderId, offer, status } = desk.order;
  const start = useMutation(orderWrites.startFile);
  const finish = useMutation(orderWrites.finishFile);
  const remove = useMutation(orderWrites.removeFile);
  const sign = useMutation(orderWrites.signFiles);
  if (!offer) return null;
  return (
    <SalesFiles
      scope={orderId}
      files={offer.files}
      mayAdd={desk.rights.has("CONTACT") && status !== "DROPPED"}
      label={t("addFile")}
      writes={{
        start: (file) => start({ orderId, ...file }),
        finish: (ids) => finish({ orderId, ...ids }),
        remove: (ids) => remove({ orderId, ...ids }),
        sign: (documentIds) => sign({ orderId, documentIds: [...documentIds] }),
      }}
    />
  );
}
