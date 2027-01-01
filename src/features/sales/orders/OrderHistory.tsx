"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Timeline } from "@/components/ui/Timeline";
import { useQuery_experimental } from "@/lib/convex/react";
import { Pages, type ListPage } from "../listParts";
import { Lead, LOW } from "../parts";
import { quantityText, satangText } from "../numbers";
import { queryFailed, queryValue } from "../queryAnswer";
import { orderRefs, type OrderEvent } from "./orderApi";
import { piecesText } from "./orderModel";
import { useAnswerWords } from "./useAnswerWords";
import { itemName } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** Everything that happened to an order, the newest first. */
export function OrderHistory({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.history");
  return (
    <section className="grid gap-2">
      <Lead>{t("title")}</Lead>
      <Pages>
        {({ cursor, onMore }) => (
          <Part desk={desk} cursor={cursor} onMore={onMore} />
        )}
      </Pages>
    </section>
  );
}

function Part({
  desk,
  cursor,
  onMore,
}: Omit<ListPage, "first"> & { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.history");
  const { order, format, who } = desk;
  const words = useAnswerWords(format, order.lines);
  const answer = useQuery_experimental({
    query: orderRefs.history,
    args: {
      orderId: order.orderId,
      ...(cursor === undefined ? {} : { cursor }),
    },
  });
  if (answer.status === "pending")
    return (
      <div role="status" className="grid gap-2">
        <Skeleton className="h-5 rounded-sm" />
        <Skeleton className="h-5 rounded-sm" />
      </div>
    );
  const page = queryValue(answer);
  if (queryFailed(answer) || !page)
    return <p className="text-sm text-muted">{t("notRead")}</p>;
  const { events, cursor: next } = page;
  /** The unit of an item by its name, when the order has one such unit. */
  const unitOf = (item: string | undefined) => {
    const units = new Set(
      order.lines
        .filter(({ text }) => itemName(text) === itemName(item))
        .map(({ unit }) => unit),
    );
    return units.size === 1 ? units : [];
  };

  function title(event: OrderEvent) {
    const { kind, by, versionNo, way, step, question, item, jobs, send } =
      event;
    const key =
      kind === "CONFIRMED" && way
        ? `CONFIRMED_${way}`
        : kind === "SENDS" && step === "PLAN"
          ? "SENDS_ASKS"
          : // Somebody gave a job another product.
            kind === "JOBS_CHANGED" && item
            ? "JOBS_CHANGED_ITEM"
            : kind;
    const values = {
      by,
      versionNo,
      name: step ? who(step).name : "",
      what: question
        ? words.title({ ...event, kind: question }, item ?? "")
        : "",
      count: jobs?.length ?? 0,
      item: itemName(item),
      pieces: piecesText(event.pieces ?? 0),
      quantity: send
        ? [quantityText(send.quantity), ...unitOf(item)].join(" ")
        : "",
      day: send ? format.weekday(send.on) : "",
      until: event.until ? format.weekday(event.until) : "",
      baht: event.deposit ? satangText(event.deposit.amountSatang) : "",
    };
    // A newer server may know a kind that this page does not.
    return t.has(key as never)
      ? t(key as "ANSWERED", values)
      : t("OTHER", values);
  }
  function detail(event: OrderEvent) {
    const {
      kind,
      question,
      answer: given,
      jobs,
      text,
      pieces,
      send,
      deposit,
    } = event;
    return (
      [
        ...(question && given
          ? [words.answer({ ...event, kind: question }, given)]
          : []),
        ...(kind === "SENDS" && pieces
          ? [t("fromStock", { pieces: piecesText(pieces) })]
          : []),
        ...(kind === "REST_CLOSED" && pieces
          ? [t("freed", { pieces: piecesText(pieces) })]
          : []),
        ...(deposit
          ? [
              `${format.weekday(deposit.on)}, ${t(`depositWays.${deposit.way}`)}`,
              ...(deposit.note ? [deposit.note] : []),
            ]
          : []),
        ...(send?.place ? [send.place] : []),
        ...(jobs ? [jobs.join(", ")] : []),
        ...(text ? [text] : []),
      ].join("\n") || undefined
    );
  }
  return (
    <>
      <Timeline
        label={t("title")}
        items={events.map((event, index) => ({
          id: `${event.at}:${index}`,
          title: title(event),
          time: format.when(event.at),
          at: event.at,
          detail: detail(event),
        }))}
      />
      {next && onMore ? (
        <Button
          type="button"
          variant="ghost"
          className={LOW}
          onClick={() => onMore(next)}
        >
          {t("more")}
        </Button>
      ) : null}
    </>
  );
}
