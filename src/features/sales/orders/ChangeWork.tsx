"use client";

import { useTranslations } from "next-intl";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { Lead } from "../parts";
import type { ChangeWorkPlan } from "./orderApi";
import { piecesText } from "./orderModel";
import { useOrderRefusal } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

type Job = ChangeWorkPlan["jobs"][number];
type Stock = ChangeWorkPlan["stock"][number];

/** A job or a shipment that nothing happens to is not in the list. */
const sameJob = ({ kind, now, will, byHand }: Job) =>
  kind === "CHANGE" &&
  !byHand &&
  now?.pieces === will?.pieces &&
  now?.deliveryOn === will?.deliveryOn;
const sameStock = ({ now, will, byHand }: Stock) =>
  !byHand && now?.pieces === will?.pieces && now?.on === will?.on;

/**
 * What happens to each job and box when the change is agreed, with what
 * somebody changed by hand. Confirming sends back what stands here.
 */
export function ChangeWork({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.work");
  const { work, item, format, order } = desk;
  const describe = useOrderRefusal(order.lines);
  const { plan, failed } = work;
  if (failed) return <Notice tone="danger" role="alert" title={t("notRead")} />;
  if (!plan)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  const dayOf = (on: string | null) => (on ? format.weekday(on) : t("noDay"));
  /** "on Fri 15 Jan", or that it has no day yet. */
  const whenOf = (on: string | null) =>
    on ? t("on", { day: format.weekday(on) }) : t("noDay");
  /** From one day to another, when it is another one. */
  const moved = (now: string | null, will: string | null) =>
    now === will
      ? whenOf(will)
      : t("dayTo", { from: dayOf(now), to: dayOf(will) });
  const unitOf = (line: number) =>
    order.lines.find(({ no }) => no === line)?.unit ?? "";
  const countOf = (pieces: number, line: number) =>
    `${piecesText(pieces)} ${unitOf(line)}`;
  const counted = (now: number, will: number, line: number) =>
    now === will
      ? countOf(will, line)
      : t("countTo", { from: piecesText(now), to: countOf(will, line) });
  const jobs = plan.jobs.filter((job) => !sameJob(job));
  const stock = plan.stock.filter((one) => !sameStock(one));

  const jobWords = ({ kind, now, will, from, line }: Job) => {
    if (kind === "CLOSE")
      return t("part", {
        pieces: countOf(now?.pieces ?? 0, line),
        when: whenOf(now?.deliveryOn ?? null),
      });
    if (kind === "ADD") {
      const added = {
        pieces: countOf(will?.pieces ?? 0, line),
        when: whenOf(will?.deliveryOn ?? null),
      };
      return from ? t("instead", { ...added, number: from }) : t("part", added);
    }
    const before = now ?? will;
    const after = will ?? now;
    return t("part", {
      pieces: counted(before?.pieces ?? 0, after?.pieces ?? 0, line),
      when: moved(before?.deliveryOn ?? null, after?.deliveryOn ?? null),
    });
  };
  const stockWords = ({ now, will, shipmentId, line }: Stock) => {
    if (!shipmentId)
      return t("ofStock", {
        pieces: countOf(will?.pieces ?? 0, line),
        when: whenOf(will?.on ?? null),
      });
    if (!will)
      return t("freed", {
        pieces: countOf(now?.pieces ?? 0, line),
        when: whenOf(now?.on ?? null),
      });
    return t("part", {
      pieces: counted(now?.pieces ?? will.pieces, will.pieces, line),
      when: moved(now ? now.on : will.on, will.on),
    });
  };
  const handWords = (
    byHand: NonNullable<Job["byHand"]> | NonNullable<Stock["byHand"]>,
    now: { readonly pieces: number; readonly day: string | null } | null,
    line: number,
  ) => {
    const said = (pieces: number, on: string | null) =>
      t("part", { pieces: countOf(pieces, line), when: whenOf(on) });
    const day =
      "deliveryOn" in byHand.told ? byHand.told.deliveryOn : byHand.told.on;
    const told = said(byHand.told.pieces, day);
    if (byHand.cancelled) return t("byHandCancelled", { told });
    const product = "otherProduct" in byHand && byHand.otherProduct === true;
    const numbers =
      now && (now.pieces !== byHand.told.pieces || now.day !== day);
    // With only another product, the numbers would read as the same twice.
    return [
      ...(product ? [t("byHandProduct")] : []),
      ...(numbers || !product
        ? [t("byHand", { told, now: now ? said(now.pieces, now.day) : "" })]
        : []),
    ].join(" ");
  };
  const row = (
    key: string,
    title: string,
    words: string,
    tag: string | null,
    hand: string | null,
  ) => (
    <li key={key} className="grid gap-0.5 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 font-semibold wrap-anywhere">{title}</span>
        {tag ? <span className="text-xs text-muted">{tag}</span> : null}
      </div>
      <p className="wrap-anywhere tabular-nums">{words}</p>
      {hand ? <p className="text-xs font-medium text-warning">{hand}</p> : null}
    </li>
  );

  return (
    <section
      aria-label={t("title")}
      data-testid="order-change-work"
      className="grid gap-1"
    >
      <Lead>{t("title")}</Lead>
      {plan.refused ? (
        <Notice
          tone="danger"
          role="alert"
          title={describe(plan.refused) ?? t("notPossible")}
        />
      ) : jobs.length + stock.length === 0 ? (
        <p className="text-sm text-muted">{t("none")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {jobs.map((job) =>
            row(
              `job-${job.number}`,
              `${job.number} · ${item(job.line)}`,
              jobWords(job),
              job.kind === "ADD"
                ? t("newJob")
                : job.kind === "CLOSE"
                  ? t("closedJob")
                  : null,
              job.byHand
                ? handWords(
                    job.byHand,
                    job.now
                      ? { pieces: job.now.pieces, day: job.now.deliveryOn }
                      : null,
                    job.line,
                  )
                : null,
            ),
          )}
          {stock.map((one, index) =>
            row(
              `stock-${one.shipmentId ?? index}`,
              `${one.number ?? t("fromStock")} · ${item(one.line)}`,
              stockWords(one),
              one.number ? t("fromStock") : null,
              one.byHand
                ? handWords(
                    one.byHand,
                    one.now
                      ? { pieces: one.now.pieces, day: one.now.on }
                      : null,
                    one.line,
                  )
                : null,
            ),
          )}
        </ul>
      )}
    </section>
  );
}
