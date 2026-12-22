"use client";

import type { FunctionReturnType } from "convex/server";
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
import { ListRow, RowList } from "@/components/ui/ListRow";
import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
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
  if (queue.items.length === 0)
    return <EmptyState title={t("emptyReceiving")} />;
  return (
    <RowList>
      {queue.items.map((item) => (
        <ListRow
          key={item.orderId}
          href={purchaseOrderPath(item.orderId, "receiving")}
          title={
            <>
              <span className="font-mono">{item.number}</span>
              {` · ${item.supplierName}`}
            </>
          }
          facts={
            <>
              {t("queueLine", {
                revision: item.issuedRevision,
                destination: item.destination,
              })}
              {item.amendmentPending ? ` · ${t("amendmentShort")}` : null}
            </>
          }
          status={<ReceivingBadge status={item.receivingStatus} />}
        />
      ))}
    </RowList>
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
      <EmptyState
        title={
          sends === undefined
            ? t("emptyExceptions")
            : delivery(queue === undefined ? "emptySends" : "emptyExceptions")
        }
      />
    );
  return (
    <>
      {deliveries.length > 0 ? (
        <RowList data-testid="purchasing-send-exceptions">
          {deliveries.map((item) => (
            <ListRow
              key={item.dispatchId}
              href={purchaseOrderPath(item.orderId, "exceptions")}
              aria-label={delivery("exceptionLink", {
                number: item.orderNumber,
                revision: item.revision,
              })}
              title={<span className="font-mono">{item.orderNumber}</span>}
              facts={
                <>
                  {delivery("exceptionLine", {
                    revision: item.revision,
                    state: delivery(`state.${item.state}`),
                  })}
                  {item.conflict
                    ? ` · ${delivery("conflict")}`
                    : item.failureCode
                      ? ` · ${failure(item.failureCode, item.nextAction === "RECONCILE")}`
                      : null}
                </>
              }
              status={<DeliveryBadge state={item.state} />}
            >
              <span className="mt-0.5 block text-xs leading-4 text-text">
                {delivery(`next.${item.nextAction}`)}
                <span className="text-muted">
                  {" · "}
                  {delivery("owner", { name: item.owner.name })}
                </span>
              </span>
            </ListRow>
          ))}
        </RowList>
      ) : null}
      {receipts.length > 0 ? (
        <RowList>
          {receipts.map((item) => (
            <ListRow
              key={item.exceptionId}
              href={purchaseOrderPath(item.orderId, "exceptions")}
              aria-label={t("exceptionLink", {
                number: item.orderNumber,
                lineKey: item.lineKey,
              })}
              title={<span className="font-mono">{item.orderNumber}</span>}
            >
              <ExceptionSummary
                exception={{ ...item, state: "OPEN" }}
                line={item}
              />
            </ListRow>
          ))}
        </RowList>
      ) : null}
      <RecentOnly isDone={(queue?.isDone ?? true) && (sends?.isDone ?? true)} />
    </>
  );
}

/** Finance opens the issued revision and receipt evidence from the queue. */
export function FinanceBook({ book }: { readonly book: FinanceValue }) {
  const t = useTranslations("Purchasing.receiving");
  const locale = useLocale();
  if (book.items.length === 0) return <EmptyState title={t("emptyFinance")} />;
  return (
    <RowList data-testid="purchasing-finance">
      {book.items.map((item) => (
        <ListRow
          key={item.orderId}
          href={purchaseOrderPath(item.orderId, "finance")}
          title={
            <>
              <span className="font-mono">{item.number}</span>
              {` · ${item.supplierName}`}
            </>
          }
          facts={t("financeIssued", {
            revision: item.issuedRevision,
            total: moneyText(locale, item.totalMinor, item.currency),
          })}
          status={<ReceivingBadge status={item.receivingStatus} />}
        />
      ))}
    </RowList>
  );
}

export function FinanceRevision({ item }: { readonly item: ReceivingDetail }) {
  const t = useTranslations("Purchasing.receiving");
  const orders = useTranslations("Purchasing.orders");
  const locale = useLocale();
  const format = useFormatter();
  const money = (minor: number) => moneyText(locale, minor, item.currency);
  return (
    <Panel as="div" className="space-y-2 text-sm">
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
        <TableHeader className="bg-transparent text-muted">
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
            <TableRow key={line.lineKey} className="hover:bg-transparent">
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
    </Panel>
  );
}

const HEAD = "h-auto px-0 py-1 text-xs font-normal text-muted";
const CELL = "h-auto px-0 py-1";
