import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION,
} from "../model/authorization/navigationPermissions";
import {
  EMPTY_LEDGER,
  type DailyLedger,
} from "../model/procurement/autoRelease";
import { orderAccess } from "./destinations";
import {
  holdReason,
  releaseMode,
  releaseOutcome,
  reservationState,
} from "./schema";
import { isEligibleApprover, loadSettings } from "./shared";

/*
 * Automatic release records shared by the rule settings, the evaluation
 * and the dispatch claim: the rule version in force per scope, dispatch
 * pauses and the daily reservation ledger. Imports no dispatch or order
 * module, so each of them can use it.
 */

export type ReleaseRule = Doc<"procurementReleaseRules">;
type Pause = Doc<"procurementDispatchPauses">;
type Ledger = Doc<"procurementReleaseLedgers">;
type Store = Pick<TenantFunctionContext, "tenantDb">;

/** The organization's own scope key; a supplier's is its ID. */
export const ORGANIZATION_SCOPE = "ORGANIZATION";

/** The version in force for one scope: its highest. */
export async function currentRule(store: Store, scopeKey: string) {
  const [latest] = await store.tenantDb
    .byIndex<ReleaseRule>(
      "procurementReleaseRules",
      "by_orgId_scopeKey_version",
      [{ field: "scopeKey", value: scopeKey }],
    )
    .take(1, "desc");
  return latest ?? null;
}

export const loadPause = (store: Store, scopeKey: string) =>
  store.tenantDb
    .byIndex<Pause>("procurementDispatchPauses", "by_orgId_scopeKey", [
      { field: "scopeKey", value: scopeKey },
    ])
    .unique();

/** The pause that stops new sends to this supplier, if any. */
export async function dispatchPause(
  store: Store,
  supplierId: string,
): Promise<"PAUSED" | "SUPPLIER_PAUSED" | null> {
  const [organization, supplier] = await Promise.all([
    loadPause(store, ORGANIZATION_SCOPE),
    loadPause(store, supplierId),
  ]);
  if (organization?.paused) return "PAUSED";
  return supplier?.paused ? "SUPPLIER_PAUSED" : null;
}

export const loadLedger = (store: Store, day: string, currency: string) =>
  store.tenantDb
    .byIndex<Ledger>("procurementReleaseLedgers", "by_orgId_day_currency", [
      { field: "day", value: day },
      { field: "currency", value: currency },
    ])
    .unique();

/** Write one day's totals, creating its row on first use. */
export async function writeLedger(
  store: Store,
  row: Ledger | null,
  key: { readonly day: string; readonly currency: string },
  next: DailyLedger,
  now = Date.now(),
) {
  if (row === null)
    await store.tenantDb.insert("procurementReleaseLedgers", {
      ...key,
      ...next,
      updatedAt: now,
    });
  else
    await store.tenantDb.patch("procurementReleaseLedgers", row._id, {
      ...next,
      updatedAt: now,
    });
}

export const ledgerTotals = (row: Ledger | null): DailyLedger =>
  row === null
    ? EMPTY_LEDGER
    : { reservedMinor: row.reservedMinor, simulatedMinor: row.simulatedMinor };

/** The module is still enabled for the organization the store is scoped to. */
export async function procurementEnabled(store: Store) {
  const entitlement = await store.tenantDb
    .byIndex<Doc<"entitlements">>("entitlements", "by_orgId_key", [
      { field: "key", value: PROCUREMENT_ENTITLEMENT },
    ])
    .unique();
  return entitlement?.enabled === true;
}

/**
 * Enabling sends or resuming dispatch: the named policy owner, or a member
 * holding the policy administration grant.
 */
export async function canEnableRelease(ctx: TenantFunctionContext) {
  const settings = await loadSettings(ctx.tenantDb);
  if (
    settings?.policyOwnerUserId === ctx.tenant.actor._id &&
    (await isEligibleApprover(ctx, ctx.tenant.actor._id))
  )
    return true;
  const granted = await grantedPermissionsAmong(ctx, [
    PROCUREMENT_PERMISSION.policyManage,
  ]);
  return granted.length > 0;
}

/* Decision projection ---------------------------------------------------- */

type Decision = Doc<"procurementReleaseDecisions">;

/** The latest automatic decision on one order revision, if any. */
export async function latestDecision(
  store: Store,
  orderId: string,
  revision: number,
) {
  const [latest] = await store.tenantDb
    .byIndex<Decision>(
      "procurementReleaseDecisions",
      "by_orgId_orderId_revision_evaluatedAt",
      [
        { field: "orderId", value: orderId },
        { field: "revision", value: revision },
      ],
    )
    .take(1, "desc");
  return latest ?? null;
}

export const decisionView = v.object({
  decisionId: v.string(),
  orderId: v.string(),
  orderNumber: v.string(),
  revision: v.number(),
  supplierName: v.string(),
  mode: releaseMode,
  outcome: releaseOutcome,
  reasons: v.array(holdReason),
  organizationRuleVersion: v.number(),
  supplierRuleVersion: v.optional(v.number()),
  totalMinor: v.number(),
  currency: v.string(),
  day: v.string(),
  basis: v.array(
    v.object({
      lineKey: v.string(),
      orderId: v.string(),
      orderNumber: v.string(),
      revision: v.number(),
    }),
  ),
  dispatchId: v.optional(v.string()),
  /** The queued send's daily-limit reservation, while it exists. */
  reservation: v.optional(reservationState),
  evaluatedAt: v.number(),
});

/**
 * The repeat-order basis of a decision at destinations the viewer reaches;
 * an earlier order elsewhere is left out of the explanation.
 */
export function basisReader(
  ctx: Pick<TenantFunctionContext, "tenant" | "tenantDb">,
) {
  const reach = orderAccess(ctx);
  return async (row: Decision) => {
    const allowed = await Promise.all(
      row.basis.map((entry) => reach(entry.orderId)),
    );
    return row.basis.filter((_, index) => allowed[index]);
  };
}

export function describeDecision(
  row: Decision,
  dispatch: Pick<Doc<"procurementDispatches">, "automatic"> | null,
  basis: Decision["basis"],
) {
  return {
    decisionId: row._id,
    orderId: row.orderId,
    orderNumber: row.orderNumber,
    revision: row.revision,
    supplierName: row.supplierName,
    mode: row.mode,
    outcome: row.outcome,
    reasons: row.reasons,
    organizationRuleVersion: row.organizationRule.version,
    ...(row.supplierRule === undefined
      ? {}
      : { supplierRuleVersion: row.supplierRule.version }),
    totalMinor: row.totalMinor,
    currency: row.currency,
    day: row.day,
    basis,
    ...(row.dispatchId === undefined ? {} : { dispatchId: row.dispatchId }),
    ...(dispatch?.automatic === undefined
      ? {}
      : { reservation: dispatch.automatic.reservation }),
    evaluatedAt: row.evaluatedAt,
  };
}
