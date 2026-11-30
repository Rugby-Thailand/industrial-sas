"use client";

import { useTranslations } from "next-intl";

import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import type {
  DeliveryAction,
  DeliveryState,
} from "../../../convex/model/procurement/dispatch";
import type {
  DispatchStatus,
  OrderAction,
  OrderStatus,
  RevisionStatus,
} from "../../../convex/model/procurement/orders";
import type { ReceivingStatus } from "../../../convex/model/procurement/receiving";
import { DeliveryBadge } from "./OrderDelivery";
import { ReceivingBadge } from "./OrderReceiving";

interface OrderProgress {
  readonly status: OrderStatus;
  readonly revisionStatus: RevisionStatus;
  readonly dispatchStatus: DispatchStatus;
  readonly receivingStatus?: ReceivingStatus;
  readonly nextAction: OrderAction;
  /** The current revision's send, once released. */
  readonly delivery?: {
    readonly state: DeliveryState;
    readonly nextAction: DeliveryAction;
  };
}

/** A pending send's next step replaces the order's until it settles. */
export function useOrderNext() {
  const t = useTranslations("Purchasing.orders");
  return (order: OrderProgress) =>
    order.status === "ACTIVE" &&
    order.dispatchStatus === "NOT_SENT" &&
    order.delivery !== undefined &&
    order.delivery.nextAction !== "NONE"
      ? t(`delivery.next.${order.delivery.nextAction}`)
      : t(`nextAction.${order.nextAction}`);
}

const SIGN_OFF: Readonly<Record<RevisionStatus, BadgeTone>> = {
  DRAFT: "muted",
  REAPPROVAL_REQUIRED: "warning",
  AUTHORIZED: "success",
};

/**
 * Sign-off, dispatch and receiving are shown apart; a canceled order shows
 * only that.
 */
export function OrderStatusBadges({
  order,
}: {
  readonly order: Omit<OrderProgress, "nextAction">;
}) {
  const t = useTranslations("Purchasing.orders");
  if (order.status === "CANCELED")
    return <StatusBadge tone="muted" label={t("canceled")} />;
  return (
    <span className="flex flex-wrap justify-end gap-1">
      <StatusBadge
        tone={SIGN_OFF[order.revisionStatus]}
        label={t(`revisionStatus.${order.revisionStatus}`)}
      />
      {order.dispatchStatus === "NOT_SENT" && order.delivery ? (
        <DeliveryBadge state={order.delivery.state} />
      ) : (
        <StatusBadge
          tone={order.dispatchStatus === "ISSUED" ? "success" : "pending"}
          label={t(`dispatchStatus.${order.dispatchStatus}`)}
        />
      )}
      {order.receivingStatus ? (
        <ReceivingBadge status={order.receivingStatus} />
      ) : null}
    </span>
  );
}
