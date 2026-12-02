"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Printer } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { api } from "../../../convex/_generated/api";
import { PROCUREMENT_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import {
  formatDecimal,
  formatMoney,
  isProcurementCurrency,
  parseDecimal,
  parseMoney,
} from "../../../convex/model/procurement/money";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { Link } from "@/i18n/navigation";
import { purchaseRequestPath, ROUTES } from "@/lib/navigation";
import { quantityUnitsAt } from "./OrdersQueue";
import { OrderCommand } from "./OrderCommand";
import { OrderDelivery, ReleaseAction } from "./OrderDelivery";
import { OrderReceiving, ReceivingBadge } from "./OrderReceiving";
import { FinanceRevision } from "./ReceivingQueues";
import { OrderStatusBadges, useOrderNext } from "./OrderStatusBadges";
import { PurchasingGate, usePurchasingAccess } from "./PurchasingGate";
import { ReleaseDecision } from "./ReleaseDecision";
import { moneyText, readCommand } from "./purchaseDraft";

type Detail = NonNullable<
  Extract<
    FunctionReturnType<typeof api.procurement.orders.get>,
    { ok: true }
  >["value"]
>;
type Revision = Detail["revisions"][number];
type Line = Revision["lines"][number];

const CHANNELS = ["EMAIL", "LINE", "PHONE", "IN_PERSON", "OTHER"] as const;
type Channel = (typeof CHANNELS)[number];

const qty = (line: { quantityUnits: number; quantityScale: number }) =>
  formatDecimal(line.quantityUnits, line.quantityScale);
/** Basis points as a percent with up to two decimals ("7.5"). */
const percent = (basisPoints: number) =>
  formatDecimal(basisPoints, 2).replace(/\.?0+$/u, "") || "0";
function basisPoints(text: string): number | null {
  const parsed = parseDecimal(text.trim() === "" ? "0" : text, 2);
  if (parsed === null) return null;
  const value = parsed.units * 10 ** (2 - parsed.scale);
  return value <= 10_000 ? value : null;
}

export function PurchaseOrderDetail({ orderId }: { readonly orderId: string }) {
  return (
    <PurchasingGate>
      <OrderContent orderId={orderId} />
    </PurchasingGate>
  );
}

function OrderContent({ orderId }: { readonly orderId: string }) {
  const t = useTranslations("Purchasing");
  const locale = useLocale();
  const next = useOrderNext();
  const buyerOrder = useQuery(api.procurement.orders.get, { orderId });
  const access = usePurchasingAccess(true);
  const granted = (code: string) =>
    access?.ok === true && access.value.permissions.includes(code);
  const canBuy = granted(PROCUREMENT_PERMISSION.sourcingManage);
  const canRelease = granted(PROCUREMENT_PERMISSION.orderRelease);
  const releaseOnly = canRelease && !canBuy;
  const releaseOrder = useQuery(
    api.procurement.orders.getForRelease,
    releaseOnly ? { orderId } : "skip",
  );
  const outcome = releaseOnly ? releaseOrder : buyerOrder;
  const canRecord = granted(PROCUREMENT_PERMISSION.receiptRecord);
  const canFinance = granted(PROCUREMENT_PERMISSION.financeRead);
  // The issued view opens whenever the order view did not, whatever other
  // grants the member holds: a release grant with nothing to release must
  // not hide what Finance or receiving may read. Finance includes receiving.
  const orderShown =
    outcome !== undefined && outcome.ok && outcome.value !== null;
  const fallback = outcome !== undefined && !orderShown;
  const showsFinance = fallback && canFinance;
  const showsReceiving = fallback && !canFinance && canRecord;
  const received = useQuery(
    api.procurement.receipts.get,
    showsReceiving ? { orderId } : "skip",
  );
  const finance = useQuery(
    api.procurement.finance.get,
    showsFinance ? { orderId } : "skip",
  );
  const issuedView = showsFinance ? finance : received;
  const header = (title: string, meta?: ReactNode) => (
    <PageHeader
      title={title}
      meta={meta}
      breadcrumbs={[{ label: t("title"), href: ROUTES.purchasing }]}
      backFallbackHref={ROUTES.purchasing}
    />
  );
  if (outcome === undefined)
    return (
      <>
        {header(t("orders.loading"))}
        <LedgerPanelStatus
          state={{ kind: "LOADING" }}
          label={t("orders.loading")}
        />
      </>
    );
  const detail = outcome.ok ? outcome.value : null;
  if (
    detail === null &&
    (showsReceiving || showsFinance) &&
    issuedView === undefined
  )
    return (
      <>
        {header(t("orders.loading"))}
        <LedgerPanelStatus
          state={{ kind: "LOADING" }}
          label={t("orders.loading")}
        />
      </>
    );
  const receipt = issuedView?.ok ? issuedView.value : null;
  if (detail === null && receipt !== null)
    return (
      <>
        {header(
          `${receipt.number} · ${receipt.supplierName}`,
          <>
            <ReceivingBadge status={receipt.receivingStatus} />
            <span>
              {t("orders.revision", { revision: receipt.issuedRevision })}
            </span>
          </>,
        )}
        <div className="max-w-4xl space-y-4">
          <p className="text-sm text-muted">
            {t("orders.deliverTo", { destination: receipt.destination })}
          </p>
          {showsFinance ? <FinanceRevision item={receipt} /> : null}
          <OrderReceiving
            receiving={receipt}
            can={{
              record: canRecord,
              cancel: granted(PROCUREMENT_PERMISSION.orderRelease),
              resolve: false,
            }}
          />
        </div>
      </>
    );
  if (detail === null)
    return (
      <>
        {header(t("orders.notFoundTitle"))}
        <Notice
          tone="muted"
          title={t("orders.notFoundTitle")}
          body={t("orders.notFoundBody")}
          testId="purchase-order-missing"
        />
      </>
    );
  const { order } = detail;
  const issued = detail.revisions.find(
    (row) => row.revision === order.issuedRevision,
  );
  const current =
    order.dispatchStatus === "ISSUED" ? issued : detail.revisions[0];
  if (current === undefined) return null;
  const earlier = detail.revisions.filter(
    (row) => row.revision < current.revision && row.discardedAt === undefined,
  );
  const active = order.status === "ACTIVE";
  const printable =
    active && order.revisionStatus === "AUTHORIZED" ? current : issued;
  const money = (minor: number) => moneyText(locale, minor, order.currency);
  // A queued, in-flight or uncertain send decides what the supplier holds.
  const sending =
    order.dispatchStatus === "NOT_SENT" ? order.delivery : undefined;
  const unresolved =
    sending?.state === "QUEUED" ||
    sending?.state === "SENDING" ||
    sending?.state === "UNKNOWN";
  const sendable =
    active &&
    canRelease &&
    order.revisionStatus === "AUTHORIZED" &&
    order.dispatchStatus === "NOT_SENT";
  return (
    <>
      {header(
        `${order.number} · ${order.supplierName}`,
        <>
          <OrderStatusBadges order={order} />
          <span>{t("orders.revision", { revision: current.revision })}</span>
          <span>{t("orders.owner", { name: order.owner.name })}</span>
          <span>{next(order)}</span>
        </>,
      )}
      <div className="max-w-4xl space-y-4">
        {issued !== undefined && issued.revision !== current.revision ? (
          <Notice
            tone="warning"
            role="status"
            title={t("orders.pendingChange", {
              revision: current.revision,
              issued: issued.revision,
            })}
            testId="purchase-order-pending-change"
          />
        ) : null}
        <div className="flex flex-wrap gap-2 print:hidden">
          <AuthorizeAction
            order={order}
            total={money(current.totalMinor)}
            available={
              active && canRelease && order.revisionStatus !== "AUTHORIZED"
            }
          />
          <ReleaseAction order={order} available={sendable && !sending} />
          <SendAction
            order={order}
            revision={current}
            available={sendable && (!sending || sending.state === "FAILED")}
          />
          {printable ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => window.print()}
            >
              <Printer aria-hidden="true" className="size-4" />
              {t("orders.print")}
            </Button>
          ) : null}
          <CancelAction
            order={order}
            available={
              active &&
              canBuy &&
              order.dispatchStatus === "NOT_SENT" &&
              sending?.state !== "SENDING"
            }
          />
        </div>
        <ReleaseDecision decision={detail.automaticRelease} />
        <OrderDelivery
          order={order}
          deliveries={detail.deliveries ?? []}
          canRelease={canRelease}
        />
        {detail.receiving ? (
          <OrderReceiving
            receiving={detail.receiving}
            can={{
              record: granted(PROCUREMENT_PERMISSION.receiptRecord),
              cancel: canRelease,
              resolve: granted(PROCUREMENT_PERMISSION.sourcingManage),
            }}
          />
        ) : null}
        {active ? (
          <RevisionEditor
            order={order}
            current={current}
            available={canBuy && !unresolved}
          />
        ) : null}
        <RevisionLines
          revision={current}
          destination={detail.destination}
          money={money}
        />
        <Envelopes envelopes={detail.envelopes} money={money} />
        {earlier.length > 0 ? (
          <Comparison
            current={current}
            base={
              issued !== undefined && issued !== current ? issued : earlier[0]!
            }
            money={money}
          />
        ) : null}
        <History revisions={detail.revisions} />
        {printable ? (
          <SupplierCopy
            number={order.number}
            revision={printable}
            money={money}
          />
        ) : null}
      </div>
    </>
  );
}

function RevisionLines({
  revision,
  destination,
  money,
}: {
  readonly revision: Revision;
  readonly destination: string;
  readonly money: (minor: number) => string;
}) {
  const t = useTranslations("Purchasing.orders");
  const terms = revision.terms;
  return (
    <section
      aria-label={t("linesTitle")}
      className="space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <p className="text-sm text-muted">{t("deliverTo", { destination })}</p>
      <ul className="divide-y divide-border">
        {revision.lines.map((line) => (
          <li key={line.lineKey} className="space-y-1 py-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="min-w-0 flex-1 wrap-anywhere text-text">
                <span className="font-mono text-muted">{line.lineKey}</span>{" "}
                {line.description}
              </span>
              <span className="font-medium text-text tabular-nums">
                {money(line.amountMinor)}
              </span>
            </div>
            <p className="text-xs text-muted tabular-nums">
              {t("priceTerms", {
                quantity: `${qty(line)} ${line.unit}`,
                price: money(line.unitPriceMinor),
                discount: percent(line.discountBasisPoints),
                tax: percent(line.taxRateBasisPoints),
              })}
            </p>
            <ul className="flex flex-wrap gap-x-3 text-xs">
              {line.sources.map((source) => (
                <li key={source.allocationId}>
                  <Link
                    href={purchaseRequestPath(source.purchaseRequestId)}
                    className="text-link underline-offset-2 hover:underline"
                  >
                    {t("source", {
                      number: source.requestNumber,
                      lineKey: source.requestLineKey,
                      quantity: `${formatDecimal(source.quantityUnits, line.quantityScale)} ${line.unit}`,
                    })}
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <Totals revision={revision} money={money} />
      {terms.paymentTerms || terms.deliveryDate || terms.supplierNote ? (
        <dl className="grid gap-2 border-t border-border pt-3 text-sm sm:grid-cols-3">
          {(
            [
              ["paymentTerms", terms.paymentTerms],
              ["deliveryDate", terms.deliveryDate],
              ["supplierNote", terms.supplierNote],
            ] as const
          ).map(([key, value]) =>
            value ? (
              <div key={key}>
                <dt className="text-xs text-muted">{t(key)}</dt>
                <dd className="whitespace-pre-line text-text">{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
      ) : null}
    </section>
  );
}

function Totals({
  revision,
  money,
}: {
  readonly revision: Revision;
  readonly money: (minor: number) => string;
}) {
  const t = useTranslations("Purchasing.orders");
  return (
    <dl className="ml-auto grid w-fit grid-cols-2 gap-x-4 text-right text-sm tabular-nums">
      <dt className="text-muted">{t("subtotal")}</dt>
      <dd className="text-text">{money(revision.subtotalMinor)}</dd>
      <dt className="text-muted">{t("tax")}</dt>
      <dd className="text-text">{money(revision.taxMinor)}</dd>
      <dt className="font-semibold text-text">{t("total")}</dt>
      <dd className="font-semibold text-text">{money(revision.totalMinor)}</dd>
    </dl>
  );
}

function Envelopes({
  envelopes,
  money,
}: {
  readonly envelopes: Detail["envelopes"];
  readonly money: (minor: number) => string;
}) {
  const t = useTranslations("Purchasing.orders");
  return (
    <section className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm">
      <h2 className="font-semibold text-text">{t("envelopeTitle")}</h2>
      <ul className="space-y-1" data-testid="purchase-order-envelopes">
        {envelopes.map((row) => (
          <li
            key={row.purchaseRequestId}
            className={row.exceeded ? "text-danger" : "text-text"}
          >
            <Link
              href={purchaseRequestPath(row.purchaseRequestId)}
              className="underline-offset-2 hover:underline"
            >
              {t("envelopeRow", {
                number: row.requestNumber,
                committed: money(row.committedMinor),
                approved: money(row.approvedMinor),
              })}
            </Link>
          </li>
        ))}
      </ul>
      {envelopes.some((row) => row.exceeded) ? (
        <Notice tone="warning" title={t("envelopeExceeded")} />
      ) : null}
    </section>
  );
}

/** What the current revision changes against the issued (or previous) one. */
function Comparison({
  current,
  base,
  money,
}: {
  readonly current: Revision;
  readonly base: Revision;
  readonly money: (minor: number) => string;
}) {
  const t = useTranslations("Purchasing.orders");
  const was = new Map(base.lines.map((line) => [line.lineKey, line]));
  const rates = (line: Line) =>
    t("compareRates", {
      discount: percent(line.discountBasisPoints),
      tax: percent(line.taxRateBasisPoints),
    });
  const terms = (
    ["paymentTerms", "deliveryDate", "supplierNote"] as const
  ).filter((key) => current.terms[key] !== base.terms[key]);
  const cell = (now: string, before: string | undefined) => (
    <>
      <span className="text-text">{now}</span>
      {before !== undefined && before !== now ? (
        <span className="block text-xs text-muted">
          {t("compareWas", { value: before })}
        </span>
      ) : null}
    </>
  );
  return (
    <section
      className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm"
      data-testid="purchase-order-comparison"
    >
      <h2 className="font-semibold text-text">
        {t("compareTitle", { revision: base.revision })}
      </h2>
      <ul className="divide-y divide-border">
        {current.lines.map((line) => {
          const before = was.get(line.lineKey);
          return (
            <li
              key={line.lineKey}
              className="grid gap-2 py-2 tabular-nums sm:grid-cols-4"
            >
              <span className="text-text sm:col-span-1">
                {t("compareLine", {
                  lineKey: line.lineKey,
                  item: line.description,
                })}
              </span>
              <span>{cell(qty(line), before && qty(before))}</span>
              <span>
                {cell(
                  money(line.unitPriceMinor),
                  before && money(before.unitPriceMinor),
                )}
                <span className="mt-1 block text-xs">
                  {cell(rates(line), before && rates(before))}
                </span>
              </span>
              <span className="sm:text-right">
                {cell(
                  money(line.amountMinor),
                  before && money(before.amountMinor),
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {terms.length > 0 ? (
        <dl className="space-y-1 border-t border-border pt-2">
          {terms.map((key) => (
            <div key={key} className="grid grid-cols-2 gap-2">
              <dt>{t(key)}</dt>
              <dd className="wrap-anywhere whitespace-pre-line">
                {cell(current.terms[key] ?? "—", base.terms[key] ?? "—")}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="text-right tabular-nums">
        {t("compareTotal")}:{" "}
        {cell(money(current.totalMinor), money(base.totalMinor))}
      </p>
    </section>
  );
}

function History({ revisions }: { readonly revisions: readonly Revision[] }) {
  const t = useTranslations("Purchasing.orders");
  const format = useFormatter();
  const at = (time: number) =>
    format.dateTime(time, { dateStyle: "medium", timeStyle: "short" });
  return (
    <ol className="space-y-2 text-sm" data-testid="purchase-order-history">
      {revisions.map((row) => (
        <li
          key={row.revision}
          className="rounded-md border border-border bg-surface p-3"
        >
          <p className="font-medium text-text">
            {t("revision", { revision: row.revision })}
          </p>
          {row.discardedAt !== undefined ? (
            <p className="text-xs text-muted">
              {t("discardedRevision", { at: at(row.discardedAt) })}
            </p>
          ) : null}
          {row.authorized ? (
            <p className="text-xs text-muted">
              {t("authorizedBy", {
                name: row.authorized.by.name,
                at: at(row.authorized.at),
              })}
              {row.authorized.beyondEnvelope
                ? ` · ${t("beyondEnvelope")}`
                : null}
            </p>
          ) : null}
          {row.issued ? (
            <p className="text-xs text-muted">
              {row.issued.method === "PROVIDER"
                ? t("delivery.providerIssued", {
                    recipient: row.issued.recipient,
                    at: at(row.issued.sentAt),
                    name: row.issued.recordedBy.name,
                  })
                : t("issuedBy", {
                    channel: t(`channels.${row.issued.channel}`),
                    recipient: row.issued.recipient,
                    at: at(row.issued.sentAt),
                    name: row.issued.recordedBy.name,
                  })}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** The supplier-facing copy of the authorized or issued revision; the only thing printed. */
function SupplierCopy({
  number,
  revision,
  money,
}: {
  readonly number: string;
  readonly revision: Revision;
  readonly money: (minor: number) => string;
}) {
  const t = useTranslations("Purchasing.orders");
  const { supplier, terms } = revision;
  return (
    <section
      data-print-root
      aria-label={t("copyTitle")}
      className="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm"
      data-testid="purchase-order-supplier-copy"
    >
      <h2 className="text-base font-semibold text-text">
        {t("copyHeading", { number, revision: revision.revision })}
      </h2>
      <p className="wrap-anywhere text-text">
        {t("copyTo", { supplier: supplier.name })}
        {[supplier.contactName, supplier.contactEmail, supplier.contactPhone]
          .filter(Boolean)
          .map((value) => ` · ${value}`)}
      </p>
      <p className="wrap-anywhere text-text">
        {t("deliverTo", { destination: revision.destination })}
      </p>
      <table className="w-full table-fixed text-left tabular-nums">
        <colgroup>
          <col className="w-[12%]" />
          <col className="w-[42%]" />
          <col className="w-[28%]" />
          <col className="w-[18%]" />
        </colgroup>
        <tbody>
          {revision.lines.map((line) => (
            <tr key={line.lineKey} className="border-b border-border">
              <td className="py-1 pr-2 align-top wrap-anywhere">
                {line.lineKey}
              </td>
              <td className="py-1 pr-2 align-top wrap-anywhere">
                {line.description}
              </td>
              <td className="py-1 pr-2 align-top wrap-anywhere">
                {t("priceTerms", {
                  quantity: `${qty(line)} ${line.unit}`,
                  price: money(line.unitPriceMinor),
                  discount: percent(line.discountBasisPoints),
                  tax: percent(line.taxRateBasisPoints),
                })}
              </td>
              <td className="py-1 text-right align-top whitespace-nowrap">
                {money(line.amountMinor)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Totals revision={revision} money={money} />
      {(["paymentTerms", "deliveryDate", "supplierNote"] as const).map((key) =>
        terms[key] ? (
          <p key={key} className="whitespace-pre-line wrap-anywhere text-text">
            {t(key)}: {terms[key]}
          </p>
        ) : null,
      )}
    </section>
  );
}

/* Commands -------------------------------------------------------------- */

type Order = Detail["order"];

function AuthorizeAction({
  order,
  total,
  available,
}: {
  readonly order: Order;
  readonly total: string;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.orders");
  const authorize = useMutation(api.procurement.orders.authorize);
  return (
    <OrderCommand
      order={order}
      available={available}
      trigger={{ label: t("authorize", { revision: order.revision }) }}
      title={(revision) =>
        t("authorizeTitle", { number: order.number, revision })
      }
      description={t("authorizeBody", { total })}
      confirmLabel={t("authorizeConfirm")}
      testId="purchase-order-authorize-dialog"
      send={(expectedRevision, command) => {
        const args = { orderId: order.orderId, expectedRevision };
        return authorize(command(args));
      }}
    />
  );
}

function CancelAction({
  order,
  available,
}: {
  readonly order: Order;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.orders");
  const cancel = useMutation(api.procurement.orders.cancelDraft);
  const amendment = order.issuedRevision !== undefined;
  const label = t(amendment ? "discardAmendment" : "cancelDraft");
  return (
    <OrderCommand
      order={order}
      available={available}
      tone="destructive"
      trigger={{ label }}
      title={() =>
        t(amendment ? "discardAmendmentTitle" : "cancelTitle", {
          number: order.number,
        })
      }
      description={t(amendment ? "discardAmendmentBody" : "cancelBody")}
      confirmLabel={label}
      testId="purchase-order-cancel-dialog"
      send={(expectedRevision, command) => {
        const args = { orderId: order.orderId, expectedRevision };
        return cancel(command(args));
      }}
    />
  );
}

/** Local `YYYY-MM-DDTHH:mm` for a datetime-local input. */
function localMinute(time: number) {
  const date = new Date(time - new Date(time).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

function SendAction({
  order,
  revision,
  available,
}: {
  readonly order: Order;
  readonly revision: Revision;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.orders");
  const common = useTranslations("Purchasing");
  const id = useId();
  const record = useMutation(api.procurement.orders.recordManualSend);
  const blank = () => ({
    channel: "EMAIL" as Channel,
    recipient: revision.supplier.contactEmail ?? "",
    sentAt: localMinute(Date.now()),
    evidenceNote: "",
  });
  const [initial, setInitial] = useState(blank);
  const [form, setForm] = useState(initial);
  const reset = () => {
    const fresh = blank();
    setInitial(fresh);
    setForm(fresh);
  };
  const fieldError = (failed: string | undefined, field: string) =>
    failed === field ? common("fieldError") : undefined;
  return (
    <OrderCommand
      order={order}
      available={available}
      trigger={{ label: t("send") }}
      title={(number) =>
        t("sendTitle", { number: order.number, revision: number })
      }
      description={t("sendBody")}
      confirmLabel={t("sendConfirm")}
      testId="purchase-order-send-dialog"
      reset={reset}
      draft={{
        dirty:
          form.channel !== initial.channel ||
          form.recipient !== initial.recipient ||
          form.sentAt !== initial.sentAt ||
          form.evidenceNote !== initial.evidenceNote,
        discard: () => setForm(initial),
      }}
      send={(expectedRevision, command) => {
        const sentAt = new Date(form.sentAt).getTime();
        if (!Number.isFinite(sentAt))
          return { code: "FIELD_INVALID", field: "sentAt" };
        const args = {
          orderId: order.orderId,
          expectedRevision,
          channel: form.channel,
          recipient: form.recipient,
          sentAt,
          evidenceNote: form.evidenceNote,
        };
        return record(command(args));
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending} className="space-y-3">
          <FormSelect
            label={t("channel")}
            required
            value={form.channel}
            placeholder={t("channel")}
            emptyLabel={t("channel")}
            options={CHANNELS.map((value) => ({
              value,
              label: t(`channels.${value}`),
            }))}
            onValueChange={(value) =>
              setForm({ ...form, channel: value as Channel })
            }
          />
          <FormField
            id={`${id}-recipient`}
            label={t("recipient")}
            required
            error={fieldError(failed, "recipient")}
          >
            {(props) => (
              <Input
                {...props}
                value={form.recipient}
                maxLength={200}
                onChange={(event) =>
                  setForm({ ...form, recipient: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-sent-at`}
            label={t("sentAt")}
            required
            error={fieldError(failed, "sentAt")}
          >
            {(props) => (
              <Input
                {...props}
                type="datetime-local"
                value={form.sentAt}
                onChange={(event) =>
                  setForm({ ...form, sentAt: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-evidence`}
            label={t("evidenceNote")}
            required
            hint={t("evidenceHint")}
            error={fieldError(failed, "evidenceNote")}
          >
            {(props) => (
              <textarea
                {...props}
                value={form.evidenceNote}
                rows={3}
                maxLength={1000}
                onChange={(event) =>
                  setForm({ ...form, evidenceNote: event.target.value })
                }
                className="w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring"
              />
            )}
          </FormField>
        </fieldset>
      )}
    </OrderCommand>
  );
}

/* Revision editor -------------------------------------------------------- */

interface LineForm {
  readonly unitPrice: string;
  readonly discount: string;
  readonly taxRate: string;
  readonly quantities: readonly string[];
}
interface RevisionForm {
  readonly paymentTerms: string;
  readonly deliveryDate: string;
  readonly supplierNote: string;
  readonly lines: readonly LineForm[];
}

function formFrom(revision: Revision): RevisionForm {
  const currency = isProcurementCurrency(revision.currency)
    ? revision.currency
    : "THB";
  return {
    paymentTerms: revision.terms.paymentTerms ?? "",
    deliveryDate: revision.terms.deliveryDate ?? "",
    supplierNote: revision.terms.supplierNote ?? "",
    lines: revision.lines.map((line) => ({
      unitPrice: formatMoney(line.unitPriceMinor, currency),
      discount: percent(line.discountBasisPoints),
      taxRate: percent(line.taxRateBasisPoints),
      quantities: line.sources.map((source) =>
        formatDecimal(
          source.quantityUnits - (source.canceledUnits ?? 0),
          line.quantityScale,
        ),
      ),
    })),
  };
}

/** The save arguments, or the first unreadable field. */
function revisionArgs(
  orderId: string,
  expectedRevision: number,
  base: Revision,
  form: RevisionForm,
) {
  const currency = isProcurementCurrency(base.currency) ? base.currency : "THB";
  const lines = [];
  for (const [index, line] of base.lines.entries()) {
    const edit = form.lines[index]!;
    const unitPriceMinor = parseMoney(edit.unitPrice, currency);
    if (unitPriceMinor === null) return `lines.${index}.unitPrice`;
    const discountBasisPoints = basisPoints(edit.discount);
    if (discountBasisPoints === null) return `lines.${index}.discount`;
    const taxRateBasisPoints = basisPoints(edit.taxRate);
    if (taxRateBasisPoints === null) return `lines.${index}.taxRate`;
    const sources = [];
    for (const [position, source] of line.sources.entries()) {
      const quantityUnits = quantityUnitsAt(
        edit.quantities[position] ?? "",
        line.quantityScale,
        source.quantityUnits === (source.canceledUnits ?? 0) ? 0 : 1,
      );
      if (quantityUnits === null) return `lines.${index}.sources.${position}`;
      sources.push({ allocationId: source.allocationId, quantityUnits });
    }
    lines.push({
      lineKey: line.lineKey,
      unitPriceMinor,
      discountBasisPoints,
      taxRateBasisPoints,
      sources,
    });
  }
  const optional = (value: string) => value.trim() || undefined;
  return {
    orderId,
    expectedRevision,
    terms: {
      ...(optional(form.paymentTerms)
        ? { paymentTerms: form.paymentTerms.trim() }
        : {}),
      ...(optional(form.deliveryDate)
        ? { deliveryDate: form.deliveryDate }
        : {}),
      ...(optional(form.supplierNote)
        ? { supplierNote: form.supplierNote.trim() }
        : {}),
    },
    lines,
  };
}

/**
 * Changing the order is an earlier step of this page: Back or Cancel returns
 * to the order (asking before a dirty change is discarded), and a saved
 * revision consumes the step once the write settles.
 */
function RevisionEditor({
  order,
  current,
  available,
}: {
  readonly order: Order;
  readonly current: Revision;
  /** False while a send decides what the supplier holds; an open step stays. */
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing");
  const id = useId();
  const save = useMutation(api.procurement.orders.saveRevision);
  const operation = useAsyncOperation({
    scope: `purchase-order-revise:${order.orderId}`,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const scope = `purchase-order-edit:${order.orderId}`;
  // The revision the change was started from, with the buyer's edits.
  const [editing, setEditing] = useState<{
    readonly base: Revision;
    readonly expectedRevision: number;
    readonly nextRevision: number;
    readonly form: RevisionForm;
    /** Sent and accepted: nothing left to discard while the step closes. */
    readonly saved?: true;
  } | null>(null);
  const [failure, setFailure] = useState<{ code: string; field?: string }>();
  const step = useWorkflowStep(
    "orderEdit",
    scope,
    editing !== null,
    () => setEditing(null),
    { blocked: operation.busy },
  );
  const dirty =
    editing !== null &&
    editing.saved !== true &&
    JSON.stringify(editing.form) !== JSON.stringify(formFrom(editing.base));
  useNavigationDraft({
    dirty: step.active && dirty,
    pending: false,
    discard: () =>
      setEditing((value) => value && { ...value, form: formFrom(value.base) }),
  });
  const submit = () => {
    if (editing === null || operation.busy) return;
    const payload = revisionArgs(
      order.orderId,
      editing.expectedRevision,
      editing.base,
      editing.form,
    );
    if (typeof payload === "string") {
      setFailure({ code: "FIELD_INVALID", field: payload });
      return;
    }
    void operation.run(
      async () =>
        readCommand(
          await save({
            requestId: operation.request(JSON.stringify(payload), "ephemeral"),
            ...payload,
          }),
        ),
      (result) => {
        operation.clearRequests();
        if (!result.ok) {
          setFailure(result);
          return;
        }
        setEditing((value) => value && { ...value, saved: true });
        operation.complete(() => step.complete(() => setEditing(null)));
      },
    );
  };
  if (!step.active || editing === null)
    return (
      <div className="print:hidden">
        <Button
          type="button"
          variant="outline"
          hidden={!available}
          onClick={() => {
            setFailure(undefined);
            setEditing({
              base: current,
              expectedRevision: order.commandVersion ?? order.revision,
              nextRevision: order.revision + 1,
              form: formFrom(current),
            });
            step.enter();
          }}
        >
          {t("orders.edit")}
        </Button>
      </div>
    );
  const { base, form } = editing;
  const update = (patch: Partial<RevisionForm>) =>
    setEditing({ ...editing, form: { ...form, ...patch } });
  const updateLine = (index: number, patch: Partial<LineForm>) =>
    update({
      lines: form.lines.map((line, at) =>
        at === index ? { ...line, ...patch } : line,
      ),
    });
  const fieldError = (field: string) =>
    failure?.field === field ? t("fieldError") : undefined;
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="space-y-4 rounded-lg border border-border bg-surface p-4 print:hidden"
      aria-labelledby={`${id}-title`}
      data-testid="purchase-order-editor"
    >
      <div>
        <h2 id={`${id}-title`} className="text-sm font-semibold text-text">
          {t("orders.editTitle", { revision: base.revision })}
        </h2>
        <p className="text-sm text-muted">
          {t("orders.editBody", { revision: editing.nextRevision })}
        </p>
      </div>
      <fieldset disabled={operation.busy} className="space-y-4">
        {base.lines.map((line: Line, index) => (
          <div
            key={line.lineKey}
            className="grid gap-3 border-b border-border pb-3 sm:grid-cols-3"
          >
            <p className="text-sm font-medium text-text sm:col-span-3">
              {line.lineKey} · {line.description}
            </p>
            {(
              [
                ["unitPrice", "unitPrice"],
                ["discount", "discount"],
                ["taxRate", "taxRate"],
              ] as const
            ).map(([key, label]) => (
              <FormField
                key={key}
                id={`${id}-${line.lineKey}-${key}`}
                label={t(`orders.${label}`, { lineKey: line.lineKey })}
                error={fieldError(`lines.${index}.${key}`)}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={form.lines[index]![key]}
                    onChange={(event) =>
                      updateLine(index, { [key]: event.target.value })
                    }
                  />
                )}
              </FormField>
            ))}
            {line.sources.map((source, position) => (
              <FormField
                key={source.allocationId}
                id={`${id}-${source.allocationId}`}
                label={t("orders.sourceQuantity", {
                  number: source.requestNumber,
                  lineKey: line.lineKey,
                })}
                error={fieldError(`lines.${index}.sources.${position}`)}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={form.lines[index]!.quantities[position] ?? ""}
                    onChange={(event) =>
                      updateLine(index, {
                        quantities: form.lines[index]!.quantities.map(
                          (value, at) =>
                            at === position ? event.target.value : value,
                        ),
                      })
                    }
                  />
                )}
              </FormField>
            ))}
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            id={`${id}-payment`}
            label={t("orders.paymentTerms")}
            error={fieldError("terms.paymentTerms")}
          >
            {(props) => (
              <Input
                {...props}
                value={form.paymentTerms}
                maxLength={200}
                onChange={(event) =>
                  update({ paymentTerms: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-delivery`}
            label={t("orders.deliveryDate")}
            error={fieldError("terms.deliveryDate")}
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                value={form.deliveryDate}
                onChange={(event) =>
                  update({ deliveryDate: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-note`}
            label={t("orders.supplierNote")}
            className="sm:col-span-2"
            error={fieldError("terms.supplierNote")}
          >
            {(props) => (
              <textarea
                {...props}
                value={form.supplierNote}
                rows={3}
                maxLength={1000}
                onChange={(event) =>
                  update({ supplierNote: event.target.value })
                }
                className="w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring"
              />
            )}
          </FormField>
        </div>
      </fieldset>
      {failure ? (
        <Notice
          tone="danger"
          role="alert"
          title={t(`errors.${failure.code}`)}
          testId="purchase-order-editor-error"
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={operation.busy}>
          {operation.busy ? t("saving") : t("orders.save")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={operation.busy}
          onClick={() => step.back()}
        >
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
