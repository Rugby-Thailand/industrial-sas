"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { api } from "../../../convex/_generated/api";
import type {
  DeliveryAction,
  DeliveryState,
} from "../../../convex/model/procurement/dispatch";
import { FormField } from "@/components/ui/FormField";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { OrderCommand, type CommandTarget } from "./OrderCommand";

type Detail = NonNullable<
  Extract<
    FunctionReturnType<typeof api.procurement.orders.get>,
    { ok: true }
  >["value"]
>;
export type Delivery = NonNullable<Detail["deliveries"]>[number];
type Order = Detail["order"];

const TONE: Readonly<Record<DeliveryState, BadgeTone>> = {
  QUEUED: "pending",
  SENDING: "pending",
  ACCEPTED: "success",
  FAILED: "danger",
  UNKNOWN: "warning",
  MANUAL: "success",
  CANCELED: "muted",
};
const KNOWN_FAILURES = [
  "PROVIDER_NOT_CONFIGURED",
  "RECIPIENT_UNVERIFIED",
  "RECIPIENT_CHANGED",
  "RELEASER_UNAUTHORIZED",
  "NOT_DELIVERED",
  "LEASE_EXPIRED",
  "LEASE_EXPIRED_BEFORE_SEND",
  "QUEUE_EXPIRED",
  "SUPERSEDED",
  "DISPATCH_PAUSED",
  "RELEASE_RULE_CHANGED",
  "CURRENCY_MISMATCH",
  "SUPPLIER_NOT_OPTED_IN",
] as const;
const textArea =
  "w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring";

export function DeliveryBadge({ state }: { readonly state: DeliveryState }) {
  const t = useTranslations("Purchasing.orders.delivery");
  return <StatusBadge tone={TONE[state]} label={t(`state.${state}`)} />;
}

/**
 * The reason a send did not go, in words. A policy check refused before any
 * attempt reads as that refusal; an unknown provider code is shown as is.
 */
export function useFailureText() {
  const t = useTranslations("Purchasing.orders.delivery");
  const common = useTranslations("Purchasing");
  return (code: string, uncertain = false) =>
    (KNOWN_FAILURES as readonly string[]).includes(code)
      ? t(`failure.${code as (typeof KNOWN_FAILURES)[number]}`)
      : common.has(`errors.${code}`)
        ? common(`errors.${code}`)
        : t(uncertain ? "failure.UNCONFIRMED" : "failure.OTHER", { code });
}

/** A delivery command acts on the send's own version, not the order's. */
const targetOf = (order: Order, delivery: Delivery): CommandTarget => ({
  orderId: order.orderId,
  revision: delivery.revision,
  commandVersion: delivery.version,
});

const needsOwner = (row: Delivery) =>
  row.nextAction !== "NONE" && row.nextAction !== "WAIT";

/**
 * The send of the revision the supplier should hold, any earlier send that
 * still needs its owner, and a short history of the rest. Retry, status
 * checks and acknowledgement are shared order confirmations; a recorded
 * command closes its dialog and the live state shows the result.
 */
export function OrderDelivery({
  order,
  deliveries,
  canRelease,
}: {
  readonly order: Order;
  readonly deliveries: readonly Delivery[];
  readonly canRelease: boolean;
}) {
  const t = useTranslations("Purchasing.orders.delivery");
  const id = useId();
  const revision =
    order.dispatchStatus === "ISSUED" ? order.issuedRevision : order.revision;
  if (deliveries.length === 0) return null;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm print:hidden"
      data-testid="purchase-order-delivery"
    >
      <h2 id={`${id}-title`} className="font-semibold text-text">
        {t("title")}
      </h2>
      {deliveries.map((row) => (
        <DeliveryCard
          key={row.dispatchId}
          order={order}
          delivery={row}
          canRelease={canRelease}
          expanded={row.revision === revision || needsOwner(row)}
        />
      ))}
    </section>
  );
}

function DeliveryCard({
  order,
  delivery,
  canRelease,
  expanded,
}: {
  readonly order: Order;
  readonly delivery: Delivery;
  readonly canRelease: boolean;
  readonly expanded: boolean;
}) {
  const t = useTranslations("Purchasing.orders.delivery");
  const orders = useTranslations("Purchasing.orders");
  const format = useFormatter();
  const failure = useFailureText();
  const at = (time: number) =>
    format.dateTime(time, { dateStyle: "medium", timeStyle: "short" });
  const canRecover =
    expanded &&
    canRelease &&
    (delivery.ownedByViewer || delivery.recoverableByViewer === true);
  const next: DeliveryAction = delivery.nextAction;
  return (
    <div>
      {expanded ? null : (
        <p className="text-xs text-muted">
          {t("earlier", {
            revision: delivery.revision,
            state: t(`state.${delivery.state}`),
          })}
        </p>
      )}
      <div
        hidden={!expanded}
        className="space-y-2 rounded-md border border-border p-3"
        role="group"
        aria-label={orders("revision", { revision: delivery.revision })}
      >
        <p className="flex flex-wrap items-center gap-2 text-text">
          <span className="font-medium">
            {orders("revision", { revision: delivery.revision })}
          </span>
          <DeliveryBadge state={delivery.state} />
          <span>{t("recipient", { recipient: delivery.recipient })}</span>
          <span className="text-muted">
            {t("owner", { name: delivery.owner.name })}
          </span>
        </p>
        {delivery.recoverableByViewer ? (
          <p className="text-muted">{t("orphaned")}</p>
        ) : null}
        {delivery.failureCode ? (
          <p className="text-text">
            {failure(delivery.failureCode, delivery.uncertain)}
          </p>
        ) : null}
        {delivery.conflict ? (
          <p className="text-danger">{t("conflict")}</p>
        ) : null}
        {next !== "NONE" ? (
          <p className="text-muted">{t(`next.${next}`)}</p>
        ) : null}
        {delivery.checking ? (
          <p className="text-muted">{t("checking")}</p>
        ) : delivery.lastCheck ? (
          <p className="text-xs text-muted">
            {t("lastCheck", {
              at: at(delivery.lastCheck.at),
              outcome: t(`checkOutcome.${delivery.lastCheck.outcome}`),
            })}
          </p>
        ) : null}
        {delivery.acknowledged ? (
          <p className="text-xs text-muted">
            {t("acknowledged", {
              name: delivery.acknowledged.by.name,
              note: delivery.acknowledged.note,
            })}
          </p>
        ) : null}
        {delivery.attempts.length > 0 ? (
          <ol className="space-y-1 text-xs text-muted">
            {delivery.attempts.map((attempt) => (
              <li key={attempt.number}>
                {t("attempt", {
                  number: attempt.number,
                  at: at(attempt.startedAt),
                  outcome: t(`outcome.${attempt.outcome ?? "PENDING"}`),
                })}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
      <div className={expanded ? "flex flex-wrap gap-2" : "contents"}>
        <RetryAction
          order={order}
          delivery={delivery}
          available={canRecover && next === "RETRY"}
        />
        <ReconcileAction
          order={order}
          delivery={delivery}
          available={canRecover && next === "RECONCILE" && !delivery.checking}
        />
        <AcknowledgeAction
          order={order}
          delivery={delivery}
          available={
            canRecover &&
            delivery.state === "CANCELED" &&
            (next === "CONTACT_SUPPLIER" || next === "RECONCILE")
          }
        />
      </div>
    </div>
  );
}

/** Queue the authorized revision for provider delivery. */
export function ReleaseAction({
  order,
  available,
}: {
  readonly order: Order;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.orders.delivery");
  const release = useMutation(api.procurement.dispatch.release);
  return (
    <OrderCommand
      order={order}
      available={available}
      trigger={{ label: t("release") }}
      title={(revision) =>
        t("releaseTitle", { number: order.number, revision })
      }
      description={t("releaseBody")}
      confirmLabel={t("releaseConfirm")}
      testId="purchase-order-release-dialog"
      send={(expectedRevision, requestId) => {
        const args = { orderId: order.orderId, expectedRevision };
        return release({ requestId: requestId(args), ...args });
      }}
    />
  );
}

function RetryAction({
  order,
  delivery,
  available,
}: {
  readonly order: Order;
  readonly delivery: Delivery;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.orders.delivery");
  const retry = useMutation(api.procurement.dispatch.retry);
  return (
    <OrderCommand
      order={targetOf(order, delivery)}
      scopeKey={delivery.dispatchId}
      available={available}
      trigger={{ label: t("retry"), outline: true }}
      title={(revision) => t("retryTitle", { revision })}
      description={t("retryBody")}
      confirmLabel={t("retryConfirm")}
      testId="purchase-order-retry-dialog"
      send={(expectedVersion, requestId) => {
        const args = { dispatchId: delivery.dispatchId, expectedVersion };
        return retry({ requestId: requestId(args), ...args });
      }}
    />
  );
}

function ReconcileAction({
  order,
  delivery,
  available,
}: {
  readonly order: Order;
  readonly delivery: Delivery;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.orders.delivery");
  const reconcile = useMutation(api.procurement.dispatch.reconcile);
  return (
    <OrderCommand
      order={targetOf(order, delivery)}
      scopeKey={delivery.dispatchId}
      available={available}
      trigger={{ label: t("reconcile"), outline: true }}
      title={(revision) => t("reconcileTitle", { revision })}
      description={t("reconcileBody")}
      confirmLabel={t("reconcileConfirm")}
      testId="purchase-order-reconcile-dialog"
      send={(expectedVersion, requestId) => {
        const args = { dispatchId: delivery.dispatchId, expectedVersion };
        return reconcile({ requestId: requestId(args), ...args });
      }}
    />
  );
}

function AcknowledgeAction({
  order,
  delivery,
  available,
}: {
  readonly order: Order;
  readonly delivery: Delivery;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.orders.delivery");
  const common = useTranslations("Purchasing");
  const id = useId();
  const acknowledge = useMutation(api.procurement.dispatch.acknowledge);
  const [note, setNote] = useState("");
  return (
    <OrderCommand
      order={targetOf(order, delivery)}
      scopeKey={delivery.dispatchId}
      available={available}
      trigger={{ label: t("acknowledge"), outline: true }}
      title={() => t("acknowledgeTitle", { number: order.number })}
      description={t("acknowledgeBody")}
      confirmLabel={t("acknowledgeConfirm")}
      testId="purchase-order-acknowledge-dialog"
      reset={() => setNote("")}
      draft={{ dirty: note !== "", discard: () => setNote("") }}
      send={(expectedVersion, requestId) => {
        const args = {
          dispatchId: delivery.dispatchId,
          expectedVersion,
          note,
        };
        return acknowledge({ requestId: requestId(args), ...args });
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending}>
          <FormField
            id={`${id}-note`}
            label={t("acknowledgeNote")}
            required
            error={failed === "note" ? common("fieldError") : undefined}
          >
            {(props) => (
              <textarea
                {...props}
                value={note}
                rows={3}
                maxLength={1000}
                onChange={(event) => setNote(event.target.value)}
                className={textArea}
              />
            )}
          </FormField>
        </fieldset>
      )}
    </OrderCommand>
  );
}
