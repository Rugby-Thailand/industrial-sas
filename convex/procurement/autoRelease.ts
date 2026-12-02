import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMemberDirectory } from "../lib/memberDirectory";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import {
  DEFAULT_RELEASE_TIME_ZONE,
  HOLD_REASONS,
  RELEASE_LIMITS,
  decisionOutcome,
  effectiveMode,
  fitsDailyLimit,
  isRefused,
  itemKey,
  releaseDay,
  repeatBasis,
  reserve,
  type BasisOrder,
  type HoldReason,
  type PricedLine,
} from "../model/procurement/autoRelease";
import { ORDER_LIMITS, SEND_CLOCK_SKEW_MS } from "../model/procurement/orders";
import {
  queueSend,
  readiness,
  releaserAuthorized,
  systemAudit,
} from "./dispatch";
import { loadDispatch, verifiedRecipient, type Store } from "./dispatchRecords";
import { loadOrder, loadRevision } from "./orders";
import {
  ORGANIZATION_SCOPE,
  currentRule,
  dispatchPause,
  latestDecision,
  ledgerTotals,
  loadLedger,
  procurementEnabled,
  writeLedger,
} from "./releasePolicy";
import { loadRequest } from "./shared";

/*
 * The automatic release decision point. `orders.authorize` schedules one
 * evaluation of the authorized revision after it commits, but only while
 * the organization rule is not OFF. The evaluation runs as the system, with
 * no session: it reads the organization and supplier rule versions in
 * force, records the decision with both versions and every hold reason, and
 * in ENABLED mode reserves the order against the day and queues it through
 * the same step as a buyer release. A dry run records what it would have
 * done and queues nothing. Anything held stays for the buyer to release.
 */

type Order = Doc<"procurementOrders">;
type Revision = Doc<"procurementOrderRevisions">;
type Allocation = Doc<"procurementAllocations">;

/** Request categories by request ID, read once per evaluation. */
interface Categories {
  readonly values: Map<string, Promise<string | undefined>>;
  truncated: boolean;
}

function categoryOf(store: Store, cache: Categories, requestId: string) {
  const category = cache.values.get(requestId);
  if (category !== undefined) return category;
  if (cache.values.size >= RELEASE_LIMITS.basisRequests) {
    cache.truncated = true;
    return undefined;
  }
  const loaded = loadRequest(store.tenantDb, requestId).then(
    (row) => row?.categoryKey,
  );
  cache.values.set(requestId, loaded);
  return loaded;
}

/** Cheap item comparison before reading historical request categories. */
const shape = (line: Revision["lines"][number]) =>
  itemKey({ ...line, categoryKey: [] });

async function pricedLines(
  store: Store,
  cache: Categories,
  lines: Revision["lines"],
): Promise<PricedLine[]> {
  const priced = await Promise.all(
    lines.map(async (line) => {
      const categories = await Promise.all(
        line.sources.map((source) =>
          categoryOf(store, cache, source.requestId),
        ),
      );
      const knownCategories = categories.filter(
        (category) => category !== undefined,
      );
      if (knownCategories.length !== categories.length) return null;
      return {
        lineKey: line.lineKey,
        itemKey: itemKey({
          ...line,
          categoryKey: [...new Set(knownCategories)].sort(),
        }),
        unitPriceMinor: line.unitPriceMinor,
        discountBasisPoints: line.discountBasisPoints,
      };
    }),
  );
  return priced.filter((line) => line !== null);
}

/** Search the window, and carry a timestamp bound for rows left unscanned. */
async function basisOrders(
  store: Store,
  cache: Categories,
  order: Order,
  revision: Revision,
  now: number,
  windowDays: number,
) {
  const closed = await store.tenantDb
    .byIndex<Order>(
      "procurementOrders",
      "by_orgId_supplierId_receivingStatus_updatedAt",
      [
        { field: "supplierId", value: order.supplierId },
        { field: "receivingStatus", value: "CLOSED" },
      ],
      {
        field: "updatedAt",
        lower: {
          value: now - windowDays * 86_400_000 - SEND_CLOCK_SKEW_MS,
          inclusive: true,
        },
      },
    )
    .take(RELEASE_LIMITS.basisOrders + 1, "desc");
  const shapes = new Set(revision.lines.map(shape));
  const found = await Promise.all(
    closed
      .slice(0, RELEASE_LIMITS.basisOrders)
      .map(async (row): Promise<BasisOrder | null> => {
        if (
          row._id === order._id ||
          row.status !== "ACTIVE" ||
          row.currency !== revision.currency ||
          row.issuedRevision === undefined
        )
          return null;
        const issued = await loadRevision(store, row._id, row.issuedRevision);
        if (
          issued?.issue === undefined ||
          issued.issue.sentAt > (revision.authorizedAt ?? now) ||
          issued.issue.sentAt < now - windowDays * 86_400_000
        )
          return null;
        const candidates = issued.lines.filter(
          (line) => line.quantityUnits > 0 && shapes.has(shape(line)),
        );
        if (candidates.length === 0) return null;
        const [cancellations, allocations] = await Promise.all([
          store.tenantDb
            .byIndex("procurementReceivingEvents", "by_orgId_orderId_kind", [
              { field: "orderId", value: row._id },
              { field: "kind", value: "CANCELLATION" },
            ])
            .take(1),
          store.tenantDb
            .byIndex<Allocation>("procurementAllocations", "by_orgId_orderId", [
              { field: "orderId", value: row._id },
            ])
            .all(ORDER_LIMITS.sources),
        ]);
        if (cancellations.length > 0) return null;
        const quantities = new Map(
          allocations.map((allocation) => [allocation._id, allocation]),
        );
        if (
          !issued.lines.every((line) =>
            line.sources.every((source) => {
              if (source.quantityUnits === 0) return true;
              const row = quantities.get(source.allocationId);
              return (
                row?.status === "ACTIVE" &&
                (row.canceledUnits ?? 0) === 0 &&
                (row.receivedUnits ?? 0) >= source.quantityUnits
              );
            }),
          )
        )
          return null;
        return {
          orderId: row._id,
          number: row.number,
          revision: issued.revision,
          currency: issued.currency,
          issuedAt: issued.issue.sentAt,
          lines: await pricedLines(store, cache, candidates),
        };
      }),
  );
  const unscanned = closed[RELEASE_LIMITS.basisOrders];
  return {
    orders: found.filter((row) => row !== null),
    // A manual issue date can be ahead of the time it was recorded.
    ...(unscanned === undefined
      ? {}
      : { unscannedIssuedThrough: unscanned.updatedAt + SEND_CLOCK_SKEW_MS }),
  };
}

export const evaluate = internalMutation({
  args: {
    orderId: v.string(),
    revision: v.number(),
    organizationRuleId: v.id("procurementReleaseRules"),
    supplierRuleId: v.optional(v.id("procurementReleaseRules")),
    pause: v.optional(
      v.union(v.literal("PAUSED"), v.literal("SUPPLIER_PAUSED")),
    ),
  },
  returns: v.null(),
  handler: async (
    raw,
    {
      orderId,
      revision: revisionNumber,
      organizationRuleId,
      supplierRuleId,
      pause: pauseAtAuthorization,
    },
  ) => {
    const id = raw.db.normalizeId("procurementOrders", orderId);
    const found = id === null ? null : await raw.db.get(id);
    if (found === null) return null;
    const requestId = `auto-release-${found._id}-r${revisionNumber}`;
    const store: Store = {
      tenantDb: createTenantDocumentAccess(
        { orgId: found.orgId, requestId },
        createMutationTenantStorage(raw, requestId),
      ),
      members: createMemberDirectory(raw.db, found.orgId),
    };
    if (!(await procurementEnabled(store))) return null;
    // Only the revision just authorized, while nothing has sent it yet.
    const order = await loadOrder(store, found._id);
    if (
      order === null ||
      order.status !== "ACTIVE" ||
      order.revision !== revisionNumber ||
      order.dispatchStatus === "ISSUED"
    )
      return null;
    const revision = await loadRevision(store, order._id, revisionNumber);
    if (revision === null || revision.discardedAt !== undefined) return null;
    const [dispatch, decision] = await Promise.all([
      loadDispatch(store, order._id, revisionNumber),
      latestDecision(store, order._id, revisionNumber),
    ]);
    if (dispatch !== null || decision !== null) return null;

    const now = Date.now();
    const ownerUserId =
      revision.envelopeApproval?.userId ?? revision.authorizedByUserId;
    const [
      supplier,
      organizationRule,
      supplierRule,
      currentOrg,
      currentSupplier,
      pause,
      ready,
      ownerAuthorized,
    ] = await Promise.all([
      store.tenantDb.get<Doc<"procurementSuppliers">>(
        "procurementSuppliers",
        order.supplierId,
      ),
      store.tenantDb.get<Doc<"procurementReleaseRules">>(
        "procurementReleaseRules",
        organizationRuleId,
      ),
      supplierRuleId === undefined
        ? null
        : store.tenantDb.get<Doc<"procurementReleaseRules">>(
            "procurementReleaseRules",
            supplierRuleId,
          ),
      currentRule(store, ORGANIZATION_SCOPE),
      currentRule(store, order.supplierId),
      dispatchPause(store, order.supplierId),
      readiness(store, { order, revision }),
      ownerUserId === undefined
        ? false
        : releaserAuthorized(
            raw,
            { orgId: order.orgId, ownerUserId },
            requestId,
            order.destinationWarehouseId,
          ),
    ]);
    if (
      organizationRule?.scopeKey !== ORGANIZATION_SCOPE ||
      organizationRule.mode === "OFF" ||
      (supplierRuleId !== undefined &&
        supplierRule?.scopeKey !== order.supplierId)
    )
      return null;
    const mode = effectiveMode(organizationRule.mode, supplierRule?.mode);
    const counted = mode === "ENABLED" ? "ENABLED" : "DRY_RUN";
    const reasons = new Set<HoldReason>();
    if (mode === "OFF") reasons.add("SUPPLIER_RULE_OFF");
    if (order.issuedRevision !== undefined) reasons.add("AMENDMENT");
    if (
      !ownerAuthorized ||
      (!ready.ok &&
        ready.error.code !== "RECIPIENT_UNVERIFIED" &&
        ready.error.code !== "SUPPLIER_UNAVAILABLE")
    )
      reasons.add("NOT_RELEASABLE");
    if (
      currentOrg?._id !== organizationRuleId ||
      currentSupplier?._id !== supplierRuleId
    )
      reasons.add("RELEASE_RULE_CHANGED");
    if (supplier?.status !== "ACTIVE") reasons.add("SUPPLIER_INACTIVE");
    if (supplier?.dispatchOptIn === undefined)
      reasons.add("SUPPLIER_NOT_OPTED_IN");
    const recipient = verifiedRecipient(supplier);
    if (!recipient.ok && recipient.error.code === "RECIPIENT_UNVERIFIED")
      reasons.add("RECIPIENT_UNVERIFIED");
    if (recipient.ok && recipient.value !== revision.supplier.contactEmail)
      reasons.add("RECIPIENT_CHANGED");
    if (
      revision.currency !== organizationRule.currency ||
      (supplierRule !== null && revision.currency !== supplierRule.currency) ||
      (supplier !== null && revision.currency !== supplier.currency)
    )
      reasons.add("CURRENCY_MISMATCH");
    const perOrderLimit = Math.min(
      organizationRule.perOrderLimitMinor,
      supplierRule?.perOrderLimitMinor ?? Number.MAX_SAFE_INTEGER,
    );
    if (revision.totalMinor > perOrderLimit) reasons.add("ORDER_LIMIT");
    if (pauseAtAuthorization !== undefined) reasons.add(pauseAtAuthorization);
    if (pause !== null) reasons.add(pause);
    const localDay = releaseDay(
      now,
      organizationRule.timeZone ?? DEFAULT_RELEASE_TIME_ZONE,
    );
    if (!localDay.ok) reasons.add("TIMEZONE_UNSUPPORTED");
    const dayKey = localDay.ok
      ? localDay.value
      : new Date(now).toISOString().slice(0, 10);
    const cache: Categories = { values: new Map(), truncated: false };
    const windowDays = organizationRule.windowDays ?? 0;
    const priced = await pricedLines(store, cache, revision.lines);
    if (priced.length !== revision.lines.length) reasons.add("NO_REPEAT_BASIS");
    const historical = await basisOrders(
      store,
      cache,
      order,
      revision,
      now,
      windowDays,
    );
    const repeat = repeatBasis(priced, historical.orders, {
      currency: revision.currency,
      now,
      windowDays,
      varianceBasisPoints: organizationRule.priceVarianceBasisPoints ?? 0,
      ...(historical.unscannedIssuedThrough === undefined
        ? {}
        : { unscannedIssuedThrough: historical.unscannedIssuedThrough }),
    });
    for (const reason of repeat.reasons) reasons.add(reason);
    if (cache.truncated) reasons.add("BASIS_SEARCH_LIMIT");
    const key = { day: dayKey, currency: organizationRule.currency };
    const ledger = await loadLedger(store, key.day, key.currency);
    const totals = ledgerTotals(ledger);
    const dailyLimit = organizationRule.dailyLimitMinor ?? 0;
    if (!fitsDailyLimit(totals, revision.totalMinor, dailyLimit, counted))
      reasons.add("DAILY_LIMIT");
    const held = HOLD_REASONS.filter((reason) => reasons.has(reason));
    const outcome = decisionOutcome(counted, held);
    const organizationRef = {
      ruleId: organizationRule._id,
      version: organizationRule.version,
    };
    const supplierRef =
      supplierRule === null
        ? undefined
        : { ruleId: supplierRule._id, version: supplierRule.version };

    const decisionId = (await store.tenantDb.insert(
      "procurementReleaseDecisions",
      {
        orderId: order._id,
        orderNumber: order.number,
        destinationWarehouseId: order.destinationWarehouseId,
        revision: revision.revision,
        supplierId: order.supplierId,
        supplierName: order.supplierName,
        mode,
        outcome,
        reasons: held,
        organizationRule: organizationRef,
        ...(supplierRef === undefined ? {} : { supplierRule: supplierRef }),
        totalMinor: revision.totalMinor,
        currency: revision.currency,
        day: key.day,
        basis: repeat.basis.map((row) => ({
          ...row,
          orderId: row.orderId as Id<"procurementOrders">,
        })),
        evaluatedAt: now,
      },
    )) as Id<"procurementReleaseDecisions">;
    await systemAudit(store, {
      action: "procurement.order.releaseDecision",
      entityTable: "procurementReleaseDecisions",
      entityId: decisionId,
      requestId,
      fields: ["outcome", "reasons", "organizationRule", "supplierRule"],
      platformRef: "procurement-auto-release",
    });
    if (outcome === "WOULD_RELEASE")
      await writeLedger(store, ledger, key, {
        ...totals,
        simulatedMinor: totals.simulatedMinor + revision.totalMinor,
      });
    if (
      outcome !== "QUEUED" ||
      !ready.ok ||
      ownerUserId === undefined ||
      supplierRef === undefined
    )
      return null;
    // Reserve in the queuing mutation: concurrent orders serialize here.
    const reserved = reserve(totals, revision.totalMinor, dailyLimit);
    if (isRefused(reserved)) throw new Error("Unreachable: limit checked");
    await writeLedger(store, ledger, key, reserved, now);
    const dispatchId = await queueSend(store, raw.scheduler, {
      order,
      revision,
      recipient: ready.value,
      // The member who signed off the revision owns its send exceptions.
      ownerUserId,
      automatic: {
        decisionId,
        organizationRule: organizationRef,
        supplierRule: supplierRef,
        amountMinor: revision.totalMinor,
        currency: organizationRule.currency,
        day: key.day,
        reservation: "HELD",
      },
      now,
    });
    await store.tenantDb.patch("procurementReleaseDecisions", decisionId, {
      dispatchId,
    });
    await systemAudit(store, {
      action: "procurement.order.autoRelease",
      entityTable: "procurementDispatches",
      entityId: dispatchId,
      requestId,
      fields: ["state", "recipient", "automatic"],
      platformRef: "procurement-auto-release",
    });
    return null;
  },
});
