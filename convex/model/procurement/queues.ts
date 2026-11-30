import { PROCUREMENT_PERMISSION as permission } from "../authorization/navigationPermissions";

/** The hub, sidebar, and shortcut catalog share the same queue order and grants. */
export const PURCHASING_VIEWS = [
  "mine",
  "approvals",
  "orders",
  "receiving",
  "finance",
  "exceptions",
] as const;
export type PurchasingView = (typeof PURCHASING_VIEWS)[number];

export const PURCHASING_QUEUES = {
  mine: { labelKey: "purchasingMine", permissions: [permission.requestOwn] },
  approvals: {
    labelKey: "purchasingApprovals",
    permissions: [permission.approvalDecide],
  },
  orders: {
    labelKey: "purchasingOrders",
    permissions: [permission.sourcingManage],
  },
  receiving: {
    labelKey: "purchasingReceiving",
    permissions: [permission.receiptRecord],
  },
  finance: {
    labelKey: "purchasingSummary",
    permissions: [permission.financeRead],
  },
  exceptions: {
    labelKey: "purchasingExceptions",
    permissions: [permission.sourcingManage, permission.orderRelease],
  },
} as const satisfies Record<
  PurchasingView,
  { labelKey: string; permissions: readonly string[] }
>;

/** Selects the requested visible queue, otherwise the first permitted queue. */
export function selectedPurchasingView(
  views: readonly PurchasingView[],
  requested: string | null,
): PurchasingView | undefined {
  return views.find((view) => view === (requested ?? "mine")) ?? views[0];
}

export const PURCHASING_SETTINGS_PERMISSIONS = [
  permission.policyManage,
  permission.releaseManage,
] as const;
