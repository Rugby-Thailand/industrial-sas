"use client";

import type { FunctionReturnType } from "convex/server";
import { ChevronRight } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";

import type { api } from "../../../convex/_generated/api";
import { formatDecimal } from "../../../convex/model/procurement/money";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Link } from "@/i18n/navigation";
import { purchaseOrderPath } from "@/lib/navigation";
import { DeliveryBadge, useFailureText } from "./OrderDelivery";
import {
  ExceptionSummary,
  ReceivingBadge,
  type ReceivingDetail,
} from "./OrderReceiving";
import { moneyText } from "./purchaseDraft";

type Value<Query extends keyof typeof api.procurement.receipts> = Extract<
  FunctionReturnType<(typeof api.procurement.receipts)[Query]>,
  { ok: true }
>["value"];
type SendsValue = Extract<
  FunctionReturnType<typeof api.procurement.dispatch.listExceptions>,
  { ok: true }
>["value"];
type FinanceValue = Extract<
  FunctionReturnType<typeof api.procurement.finance.list>,
  { ok: true }
>["value"];

const rowClass =
  "flex min-h-touch items-center gap-3 p-3 hover:bg-raised focus-visible:outline-2 focus-visible:outline-ring";

function Empty({ text }: { readonly text: string }) {
  return (
    <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">
      {text}
    </p>
  );
}

function RecentOnly({ isDone }: { readonly isDone: boolean }) {
  const t = useTranslations("Purchasing");
  return isDone ? null : (
    <p className="text-xs text-muted">{t("recentOnly")}</p>
  );
}

/** The receiver's queue: issued orders still awaiting or partly received. */
export function ReceivingQueue({
  queue,
}: {
  readonly queue: Value<"listReceiving">;
}) {
  const t = useTranslations("Purchasing.receiving");
  if (queue.items.length === 0) return <Empty text={t("emptyReceiving")} />;
  return (
    <>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {queue.items.map((item) => (
          <li key={item.orderId}>
            <Link
              href={purchaseOrderPath(item.orderId, "receiving")}
              className={rowClass}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium wrap-anywhere text-text">
                  <span className="font-mono">{item.number}</span>
                  {` · ${item.supplierName}`}
                </span>
                <span className="mt-1 block text-xs text-muted">
                  {t("queueLine", {
                    revision: item.issuedRevision,
                    destination: item.destination,
                  })}
                  {item.amendmentPending ? ` · ${t("amendmentShort")}` : null}
                </span>
              </span>
              <ReceivingBadge status={item.receivingStatus} />
              <ChevronRight aria-hidden="true" className="size-4 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The viewer's sends and receipt exceptions that need a decision, each with
 * its owner and next action. Either list is shown only with its grant.
 */
export function ExceptionsQueue({
  queue,
  sends,
}: {
  readonly queue?: Value<"listExceptions">;
  readonly sends?: SendsValue;
}) {
  const t = useTranslations("Purchasing.receiving");
  const delivery = useTranslations("Purchasing.orders.delivery");
  const failure = useFailureText();
  const receipts = queue?.items ?? [];
  const deliveries = sends?.items ?? [];
  if (receipts.length === 0 && deliveries.length === 0)
    return (
      <Empty
        text={
          sends === undefined
            ? t("emptyExceptions")
            : delivery(queue === undefined ? "emptySends" : "emptyExceptions")
        }
      />
    );
  return (
    <>
      {deliveries.length > 0 ? (
        <ul
          className="divide-y divide-border rounded-lg border border-border bg-surface"
          data-testid="purchasing-send-exceptions"
        >
          {deliveries.map((item) => (
            <li key={item.dispatchId}>
              <Link
                href={purchaseOrderPath(item.orderId, "exceptions")}
                className={rowClass}
                aria-label={delivery("exceptionLink", {
                  number: item.orderNumber,
                  revision: item.revision,
                })}
              >
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block font-mono font-medium text-text">
                    {item.orderNumber}
                  </span>
                  <span className="mt-1 block text-xs text-muted">
                    {delivery("exceptionLine", {
                      revision: item.revision,
                      state: delivery(`state.${item.state}`),
                    })}
                    {item.conflict
                      ? ` · ${delivery("conflict")}`
                      : item.failureCode
                        ? ` · ${failure(item.failureCode, item.nextAction === "RECONCILE")}`
                        : null}
                  </span>
                  <span className="mt-1 block text-xs text-text">
                    {delivery(`next.${item.nextAction}`)}
                  </span>
                  <span className="block text-xs text-muted">
                    {delivery("owner", { name: item.owner.name })}
                  </span>
                </span>
                <DeliveryBadge state={item.state} />
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 text-muted"
                />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {receipts.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {receipts.map((item) => (
            <li key={item.exceptionId}>
              <Link
                href={purchaseOrderPath(item.orderId, "exceptions")}
                className={rowClass}
                aria-label={t("exceptionLink", {
                  number: item.orderNumber,
                  lineKey: item.lineKey,
                })}
              >
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block font-mono font-medium text-text">
                    {item.orderNumber}
                  </span>
                  <ExceptionSummary
                    exception={{ ...item, state: "OPEN" }}
                    line={item}
                  />
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 text-muted"
                />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <RecentOnly isDone={(queue?.isDone ?? true) && (sends?.isDone ?? true)} />
    </>
  );
}

/** Finance opens the issued revision and receipt evidence from the queue. */
export function FinanceBook({ book }: { readonly book: FinanceValue }) {
  const t = useTranslations("Purchasing.receiving");
  const locale = useLocale();
  if (book.items.length === 0) return <Empty text={t("emptyFinance")} />;
  return (
    <>
      <ul
        className="divide-y divide-border rounded-lg border border-border bg-surface"
        data-testid="purchasing-finance"
      >
        {book.items.map((item) => (
          <li key={item.orderId}>
            <Link
              href={purchaseOrderPath(item.orderId, "finance")}
              className={rowClass}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium wrap-anywhere text-text">
                  <span className="font-mono">{item.number}</span>
                  {` · ${item.supplierName}`}
                </span>
                <span className="mt-1 block text-xs text-muted">
                  {t("financeIssued", {
                    revision: item.issuedRevision,
                    total: moneyText(locale, item.totalMinor, item.currency),
                  })}
                </span>
              </span>
              <ReceivingBadge status={item.receivingStatus} />
              <ChevronRight aria-hidden="true" className="size-4 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function FinanceRevision({ item }: { readonly item: ReceivingDetail }) {
  const t = useTranslations("Purchasing.receiving");
  const orders = useTranslations("Purchasing.orders");
  const locale = useLocale();
  const format = useFormatter();
  const money = (minor: number) => moneyText(locale, minor, item.currency);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm">
      <p className="font-medium text-text">
        {t("financeIssued", {
          revision: item.issuedRevision,
          total: money(item.totalMinor),
        })}
      </p>
      {item.issue ? (
        <p className="text-xs text-muted">
          {t("financeSent", {
            channel: orders(`channels.${item.issue.channel}`),
            at: format.dateTime(item.issue.sentAt, { dateStyle: "medium" }),
          })}
        </p>
      ) : null}
      <Table scroll={false} className="text-left text-xs tabular-nums">
        <TableHeader className="bg-transparent text-muted [&_tr]:border-b-0">
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className={`${HEAD} pr-2`}>
              {t("colLine")}
            </TableHead>
            <TableHead scope="col" className={`${HEAD} pr-2`}>
              {t("colIssued")}
            </TableHead>
            <TableHead scope="col" numeric className={HEAD}>
              {t("colAmount")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {item.lines.map((line) => (
            <TableRow
              key={line.lineKey}
              className="border-t border-b-0 hover:bg-transparent"
            >
              <TableCell wrap className={`${CELL} pr-2 text-text`}>
                {line.lineKey} · {line.description}
              </TableCell>
              <TableCell className={`${CELL} pr-2`}>
                {formatDecimal(line.issuedUnits, line.quantityScale)}{" "}
                {line.unit}
              </TableCell>
              <TableCell numeric className={CELL}>
                {money(line.amountMinor)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const HEAD = "h-auto px-0 py-1 text-xs font-normal text-muted";
const CELL = "h-auto px-0 py-1";
