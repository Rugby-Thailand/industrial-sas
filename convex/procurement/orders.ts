import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  ORDER_LIMITS,
  SEND_CLOCK_SKEW_MS,
  applyHoldings,
  compareEnvelope,
  committedUnits,
  groupSources,
  holdingUnits,
  nextOrderAction,
  openUnits,
  orderNumber,
  priceLine,
  type HoldingChange,
  type EnvelopeLine,
} from "../model/procurement/orders";
import {
  PROCUREMENT_CURRENCIES,
  totalMinor as sumMinor,
} from "../model/procurement/money";
import { routingKey } from "../model/procurement/requests";
import { canonicalArgumentText } from "../model/inventory/requestIdentity";
import { ok, type Result } from "../model/result";
import {
  BUYER,
  RELEASER,
  commandOutcome,
  conflictedUsers,
  describeRequest,
  isEligibleApprover,
  loadRequest,
  loadSettings,
  nameReader,
  refuse,
  requestDetail,
  runCommand,
  type AuditWriter,
  type Refusal,
} from "./shared";
import {
  describeReceiving,
  receiptOf,
  receivingDetail,
  refreshReceiving,
} from "./receiving";
import {
  scopedQueuePage,
  chooseDestination,
  destinationAccess,
  reachable,
} from "./destinations";
import {
  cancel as cancelDelivery,
  dispatchKey,
  isRefused,
  nextAction as deliveryNextAction,
  recordManual,
  unresolved,
} from "../model/procurement/dispatch";
import {
  canRecoverDispatch,
  deliveryView,
  describeDelivery,
  loadDispatch,
  openOrderDispatches,
  orderDispatches,
  snapshotDigest,
  supplierDocument,
  writeDispatch,
  type Dispatch,
  type Store,
} from "./dispatchRecords";
import {
  ORGANIZATION_SCOPE,
  basisReader,
  currentRule,
  decisionView,
  dispatchPause,
  describeDecision,
  latestDecision,
} from "./releasePolicy";
import {
  deliveryAction,
  deliveryState,
  dispatchStatus,
  orderStatus,
  orderTerms,
  receivingStatus,
  revisionStatus,
  sendChannel,
} from "./schema";

/*
 * The buyer's side: approved demand, purchase order drafts and their
 * revisions (`procurement.sourcing.manage`), and sign-off and manual issue
 * of an exact revision (`procurement.order.release`). Allocation balances
 * are validated and written in the same mutation as the allocations, so
 * two buyers can never order the same approved quantity.
 */

type Order = Doc<"procurementOrders">;
type Revision = Doc<"procurementOrderRevisions">;
type Allocation = Doc<"procurementAllocations">;
type Demand = Doc<"procurementDemandLines">;

const QUEUE_LIMIT = 50;
const DEMAND_LIMIT = 50;
const SUPPLIER_LIMIT = TENANT_INDEX_MAX_PAGE_SIZE - 1;
const SUPPLIER_PAGE_DEFAULT = 25;
const REVISION_LIMIT = 100;
/** Pending revisions an envelope sign-off reads completely, or refuses. */
const PENDING_REVISION_LIMIT = TENANT_INDEX_MAX_PAGE_SIZE - 1;
/** Active allocations of one request across all its orders. */
const REQUEST_ALLOCATION_LIMIT = 1000;
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u;

export function isCalendarDate(value: string) {
  if (!ISO_DATE.test(value)) return false;
  const day = new Date(value);
  return (
    Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

const orderTarget = {
  table: "procurementOrders",
  id: ({ orderId }: { orderId: string }) => orderId,
} as const;

/** The automatic release decision point; see `procurement/autoRelease`. */
const evaluateReference = makeFunctionReference<
  "mutation",
  {
    orderId: string;
    revision: number;
    organizationRuleId: Id<"procurementReleaseRules">;
    supplierRuleId?: Id<"procurementReleaseRules">;
    pause?: "PAUSED" | "SUPPLIER_PAUSED";
  },
  null
>("procurement/autoRelease:evaluate");

/* Reads ----------------------------------------------------------------- */

export const loadOrder = (ctx: Store, id: string) =>
  ctx.tenantDb.get<Order>("procurementOrders", id);

export const loadRevision = (ctx: Store, orderId: string, revision: number) =>
  ctx.tenantDb
    .byIndex<Revision>(
      "procurementOrderRevisions",
      "by_orgId_orderId_revision",
      [
        { field: "orderId", value: orderId },
        { field: "revision", value: revision },
      ],
    )
    .unique();

const orderAllocations = (ctx: Store, orderId: string) =>
  ctx.tenantDb
    .byIndex<Allocation>("procurementAllocations", "by_orgId_orderId", [
      { field: "orderId", value: orderId },
    ])
    .all(ORDER_LIMITS.sources);

const requestAllocations = (ctx: Store, requestId: string) =>
  ctx.tenantDb
    .byIndex<Allocation>(
      "procurementAllocations",
      "by_orgId_requestId_status",
      [
        { field: "requestId", value: requestId },
        { field: "status", value: "ACTIVE" },
      ],
    )
    .all(REQUEST_ALLOCATION_LIMIT);

const requestDemand = (ctx: Store, requestId: string) =>
  ctx.tenantDb
    .byIndex<Demand>("procurementDemandLines", "by_orgId_requestId_lineKey", [
      { field: "requestId", value: requestId },
    ])
    .all(100);

/**
 * One request's sources on an order revision, net of canceled units. Each
 * keeps its place on its line, so the line's rounded amount is split across
 * the requests it serves exactly once. `canceled` must cover every source
 * on the order, not only this request's: the line amount and each share's
 * offset are both taken from the net units of all its sources.
 */
function revisionCommitment(
  lines: Revision["lines"],
  requestId: string,
  canceled?: ReadonlyMap<string, number>,
) {
  return lines.flatMap((line): EnvelopeLine[] => {
    const units = line.sources.map(
      (source) =>
        source.quantityUnits - (canceled?.get(source.allocationId) ?? 0),
    );
    const quantityUnits = units.reduce((sum, value) => sum + value, 0);
    let offsetUnits = 0;
    return line.sources.flatMap((source, index) => {
      const share = {
        quantityUnits: units[index]!,
        quantityScale: line.quantityScale,
        ...pick(line),
        line: { quantityUnits, offsetUnits },
      };
      offsetUnits += units[index]!;
      return source.requestId === requestId ? [share] : [];
    });
  });
}

/**
 * Evaluate the order being changed as it would stand after issue. Every other
 * split order keeps its issued commitment until an amendment replaces it.
 */
async function envelopes(
  ctx: Store,
  requestIds: Iterable<string>,
  target?: { readonly orderId: string; readonly lines: Revision["lines"] },
) {
  const cache = new Map<
    string,
    Promise<{
      proposed: Revision["lines"];
      issued?: Revision["lines"];
      proposedIsIssued?: boolean;
      /** Canceled units of every allocation on the order. */
      canceled?: ReadonlyMap<string, number>;
    }>
  >();
  const readOrder = async (id: string) => {
    if (target?.orderId === id) return { proposed: target.lines };
    const order = await loadOrder(ctx, id);
    if (order === null) throw new Error("Missing allocated purchase order");
    const [proposed, issued, allocations] = await Promise.all([
      loadRevision(ctx, id, order.revision),
      order.issuedRevision === undefined ||
      order.issuedRevision === order.revision
        ? null
        : loadRevision(ctx, id, order.issuedRevision),
      order.issuedRevision === undefined ? [] : orderAllocations(ctx, id),
    ]);
    if (proposed === null)
      throw new Error("Missing allocated purchase order revision");
    return {
      proposed:
        proposed.discardedAt === undefined
          ? proposed.lines
          : (issued?.lines ?? []),
      proposedIsIssued:
        proposed.revision === order.issuedRevision ||
        (proposed.discardedAt !== undefined && issued !== null),
      ...(issued === null ? {} : { issued: issued.lines }),
      canceled: new Map(
        allocations.map((row) => [row._id, row.canceledUnits ?? 0] as const),
      ),
    };
  };
  return await Promise.all(
    [...new Set(requestIds)].map(async (requestId) => {
      const [demand, allocations] = await Promise.all([
        requestDemand(ctx, requestId),
        requestAllocations(ctx, requestId),
      ]);
      const orderIds = new Set(allocations.map((row) => row.orderId));
      const commitments = await Promise.all(
        [...orderIds].map(async (id) => {
          if (!cache.has(id)) cache.set(id, readOrder(id));
          const { proposed, issued, proposedIsIssued, canceled } =
            await cache.get(id)!;
          return {
            proposed: revisionCommitment(
              proposed,
              requestId,
              proposedIsIssued ? canceled : undefined,
            ),
            ...(issued === undefined
              ? {}
              : {
                  issued: revisionCommitment(issued, requestId, canceled),
                }),
          };
        }),
      );
      return {
        purchaseRequestId: requestId,
        requestNumber: demand[0]?.requestNumber ?? "—",
        ...compareEnvelope(
          demand.map((line) => ({
            quantityUnits: line.approvedUnits,
            quantityScale: line.quantityScale,
            unitPriceMinor: line.unitPriceMinor,
          })),
          commitments,
        ),
      };
    }),
  );
}

function revisionEnvelopes(
  ctx: Store,
  orderId: string,
  lines: Revision["lines"],
) {
  return envelopes(
    ctx,
    lines.flatMap((line) => line.sources.map((source) => source.requestId)),
    { orderId, lines },
  );
}

function requiresEnvelopeApproval(
  revision: Revision,
  policyOwnerUserId: string | undefined,
  exceeded: boolean,
) {
  const approval =
    revision.envelopeApproval?.userId ??
    (revision.beyondEnvelope ? revision.authorizedByUserId : undefined);
  return exceeded && (approval === undefined || approval !== policyOwnerUserId);
}

/**
 * Only a currently active member holding the live `procurement.approval.decide`
 * grant can satisfy over-budget policy-owner authorization or keep an earlier
 * over-budget sign-off valid before send.
 */
async function eligiblePolicyOwner(
  ctx: Store,
  policyOwnerUserId: string | undefined,
): Promise<string | undefined> {
  if (policyOwnerUserId === undefined) return undefined;
  return (await isEligibleApprover(ctx, policyOwnerUserId))
    ? policyOwnerUserId
    : undefined;
}

/**
 * Approving spend beyond the envelope re-approves the source requests, so
 * the policy owner may not have prepared the revision being authorized or
 * any other revision of the pending change, nor raised, prepared or edited
 * a source request. A pending change longer than one complete read is
 * refused rather than checked in part.
 */
async function envelopeConflict(
  ctx: Store,
  order: Order,
  revision: Revision,
  actor: string,
): Promise<"REAPPROVAL_REQUIRED" | "SELF_APPROVAL" | "REVISION_LIMIT" | null> {
  if (revision.preparedByUserId === actor) return "REAPPROVAL_REQUIRED";
  const requestIds = new Set(
    revision.lines.flatMap((line) => line.sources.map((s) => s.requestId)),
  );
  const [requests, pending] = await Promise.all([
    Promise.all([...requestIds].map((id) => loadRequest(ctx.tenantDb, id))),
    ctx.tenantDb
      .byIndex<Revision>(
        "procurementOrderRevisions",
        "by_orgId_orderId_revision",
        [{ field: "orderId", value: order._id }],
        {
          field: "revision",
          lower: { value: order.issuedRevision ?? 0, inclusive: false },
        },
      )
      .take(PENDING_REVISION_LIMIT + 1),
  ]);
  if (pending.length > PENDING_REVISION_LIMIT) return "REVISION_LIMIT";
  if (
    pending.some(
      (row) => row.discardedAt === undefined && row.preparedByUserId === actor,
    )
  )
    return "REAPPROVAL_REQUIRED";
  return requests.some((row) => row !== null && conflictedUsers(row).has(actor))
    ? "SELF_APPROVAL"
    : null;
}

/** The demand lines behind some allocations, each read once. */
export async function loadDemand(
  ctx: Store,
  ids: readonly string[],
): Promise<ReadonlyMap<string, Demand>> {
  const rows = await Promise.all(
    [...new Set(ids)].map((id) =>
      ctx.tenantDb.get<Demand>("procurementDemandLines", id),
    ),
  );
  return new Map(
    rows.flatMap((row) => (row === null ? [] : [[row._id, row] as const])),
  );
}

/**
 * Write new holdings to the demand lines they were validated against. Demand
 * withdrawn from a request (`canceledDelta`) never reopens to buyers.
 */
export async function writeBalances(
  ctx: Store,
  demand: ReadonlyMap<string, Demand>,
  held: ReadonlyMap<string, number>,
  orderedDelta: ReadonlyMap<string, number> = new Map(),
  canceledDelta: ReadonlyMap<string, number> = new Map(),
) {
  const now = Date.now();
  for (const [demandId, heldUnits] of held) {
    const row = demand.get(demandId)!;
    const canceledUnits =
      row.canceledUnits + (canceledDelta.get(demandId) ?? 0);
    const orderedUnits = row.orderedUnits + (orderedDelta.get(demandId) ?? 0);
    const open = openUnits({ ...row, heldUnits, canceledUnits });
    const state =
      open > 0
        ? ("OPEN" as const)
        : heldUnits === 0 && orderedUnits === 0 && canceledUnits > 0
          ? ("WITHDRAWN" as const)
          : ("FILLED" as const);
    await ctx.tenantDb.patch("procurementDemandLines", demandId, {
      heldUnits,
      orderedUnits,
      canceledUnits,
      openUnits: open,
      state,
      updatedAt: now,
    });
  }
}

export function text(
  value: string | undefined,
  field: string,
  max: number,
  required = false,
): Result<string | undefined, Refusal> {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "")
    return required ? refuse("FIELD_INVALID", field) : ok(undefined);
  return trimmed.length > max ? refuse("FIELD_INVALID", field) : ok(trimmed);
}

const quantity = (value: number) => Number.isSafeInteger(value) && value > 0;

/** An amendment cannot order less than was already received. */
const coversReceipts = (allocation: Allocation, units: number) =>
  units >= receiptOf(allocation).receivedUnits;

/** The price terms a buyer edits on a revision line. */
const pick = (edit: {
  readonly unitPriceMinor: number;
  readonly discountBasisPoints: number;
  readonly taxRateBasisPoints: number;
}) => ({
  unitPriceMinor: edit.unitPriceMinor,
  discountBasisPoints: edit.discountBasisPoints,
  taxRateBasisPoints: edit.taxRateBasisPoints,
});

/* Projections ----------------------------------------------------------- */

const person = v.object({ userId: v.string(), name: v.string() });
const nextAction = v.union(
  v.literal("AUTHORIZE"),
  v.literal("REAPPROVE"),
  v.literal("SEND"),
  v.literal("AWAIT_RECEIPT"),
  v.literal("NONE"),
);
const orderSummary = v.object({
  orderId: v.string(),
  number: v.string(),
  status: orderStatus,
  supplierName: v.string(),
  currency: v.string(),
  totalMinor: v.number(),
  revision: v.number(),
  commandVersion: v.optional(v.number()),
  issuedRevision: v.optional(v.number()),
  revisionStatus,
  dispatchStatus,
  receivingStatus: v.optional(receivingStatus),
  nextAction,
  /** The current revision's send to the supplier, once released. */
  delivery: v.optional(
    v.object({ state: deliveryState, nextAction: deliveryAction }),
  ),
  owner: person,
  updatedAt: v.number(),
});
const envelope = v.object({
  purchaseRequestId: v.string(),
  requestNumber: v.string(),
  approvedMinor: v.number(),
  committedMinor: v.number(),
  exceeded: v.boolean(),
});
const revisionDetail = v.object({
  revision: v.number(),
  supplier: v.object({
    name: v.string(),
    contactName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
  }),
  currency: v.string(),
  destination: v.string(),
  terms: orderTerms,
  lines: v.array(
    v.object({
      lineKey: v.string(),
      description: v.string(),
      unit: v.string(),
      quantityScale: v.number(),
      quantityUnits: v.number(),
      unitPriceMinor: v.number(),
      discountBasisPoints: v.number(),
      taxRateBasisPoints: v.number(),
      netMinor: v.number(),
      taxMinor: v.number(),
      amountMinor: v.number(),
      sources: v.array(
        v.object({
          allocationId: v.string(),
          purchaseRequestId: v.string(),
          requestNumber: v.string(),
          requestLineKey: v.string(),
          quantityUnits: v.number(),
          canceledUnits: v.optional(v.number()),
        }),
      ),
    }),
  ),
  subtotalMinor: v.number(),
  taxMinor: v.number(),
  totalMinor: v.number(),
  preparedBy: person,
  preparedAt: v.number(),
  discardedAt: v.optional(v.number()),
  authorized: v.optional(
    v.object({ by: person, at: v.number(), beyondEnvelope: v.boolean() }),
  ),
  issued: v.optional(
    v.object({
      /** Absent before provider dispatch: manual-send evidence. */
      method: v.optional(v.union(v.literal("MANUAL"), v.literal("PROVIDER"))),
      channel: sendChannel,
      recipient: v.string(),
      sentAt: v.number(),
      evidenceNote: v.string(),
      recordedBy: person,
      recordedAt: v.number(),
    }),
  ),
});

async function owner(
  names: ReturnType<typeof nameReader>,
  order: Order,
  policyOwnerUserId: string | undefined,
) {
  const userId =
    order.revisionStatus === "REAPPROVAL_REQUIRED" &&
    policyOwnerUserId !== undefined
      ? policyOwnerUserId
      : order.buyerUserId;
  return { userId, name: await names(userId) };
}

/** The revision a command acts on: the issued one unless a change is pending. */
const currentRevisionOf = (order: Order) =>
  order.dispatchStatus === "ISSUED" ? order.issuedRevision! : order.revision;

const currentDispatch = (ctx: Store, order: Order) =>
  loadDispatch(ctx, order._id, currentRevisionOf(order));

async function summarizeOrder(
  names: ReturnType<typeof nameReader>,
  order: Order,
  policyOwnerUserId: string | undefined,
  delivery: Dispatch | null,
) {
  return {
    orderId: order._id,
    number: order.number,
    status: order.status,
    supplierName: order.supplierName,
    currency: order.currency,
    totalMinor: order.totalMinor,
    revision: order.revision,
    ...(order.commandVersion === undefined
      ? {}
      : { commandVersion: order.commandVersion }),
    ...(order.issuedRevision === undefined
      ? {}
      : { issuedRevision: order.issuedRevision }),
    revisionStatus: order.revisionStatus,
    dispatchStatus: order.dispatchStatus,
    ...(order.receivingStatus === undefined
      ? {}
      : { receivingStatus: order.receivingStatus }),
    nextAction: nextOrderAction(order),
    ...(delivery === null
      ? {}
      : {
          delivery: {
            state: delivery.state,
            nextAction: deliveryNextAction(delivery),
          },
        }),
    owner: await owner(names, order, policyOwnerUserId),
    updatedAt: order.updatedAt,
  };
}

async function describeRevision(
  names: ReturnType<typeof nameReader>,
  row: Revision,
  canceled: ReadonlyMap<string, number>,
) {
  const who = async (userId: string) => ({ userId, name: await names(userId) });
  return {
    revision: row.revision,
    supplier: row.supplier,
    currency: row.currency,
    destination: row.destination,
    terms: row.terms,
    lines: row.lines.map((line) => ({
      ...line,
      sources: line.sources.map(({ requestId, ...source }) => ({
        ...source,
        purchaseRequestId: requestId,
        ...(canceled.has(source.allocationId)
          ? { canceledUnits: canceled.get(source.allocationId)! }
          : {}),
      })),
    })),
    subtotalMinor: row.subtotalMinor,
    taxMinor: row.taxMinor,
    totalMinor: row.totalMinor,
    preparedBy: await who(row.preparedByUserId),
    preparedAt: row.preparedAt,
    ...(row.discardedAt === undefined ? {} : { discardedAt: row.discardedAt }),
    ...(row.authorizedAt === undefined || row.authorizedByUserId === undefined
      ? {}
      : {
          authorized: {
            by: await who(
              row.envelopeApproval?.userId ?? row.authorizedByUserId,
            ),
            at: row.envelopeApproval?.at ?? row.authorizedAt,
            beyondEnvelope:
              row.envelopeApproval !== undefined || row.beyondEnvelope === true,
          },
        }),
    ...(row.issue === undefined
      ? {}
      : {
          issued: {
            method: row.issue.method,
            channel: row.issue.channel,
            recipient: row.issue.recipient,
            sentAt: row.issue.sentAt,
            evidenceNote: row.issue.evidenceNote,
            recordedBy: await who(row.issue.recordedByUserId),
            recordedAt: row.issue.recordedAt,
          },
        }),
  };
}

/* Queries --------------------------------------------------------------- */

const ordersFilterValidator = v.union(
  v.literal("ACTIONABLE"),
  v.literal("COMPLETED"),
  v.literal("ALL"),
);
const demandFilterValidator = v.union(
  v.literal("ORDERABLE"),
  v.literal("BLOCKED"),
  v.literal("ALL"),
);
const demandOrderabilityValidator = v.union(
  v.literal("ORDERABLE"),
  v.literal("NO_ACTIVE_SUPPLIER"),
  v.literal("DESTINATION_CLOSED"),
);

/** Active currencies that have at least one active supplier in the organization. */
async function activeSupplierCurrencies(
  ctx: TenantFunctionContext,
): Promise<ReadonlySet<string>> {
  const currencies = Object.keys(PROCUREMENT_CURRENCIES);
  const found = await Promise.all(
    currencies.map(async (currency) => {
      const rows = await ctx.tenantDb
        .byIndex<Doc<"procurementSuppliers">>(
          "procurementSuppliers",
          "by_orgId_status_currency_normalizedName",
          [
            { field: "status", value: "ACTIVE" },
            { field: "currency", value: currency },
          ],
        )
        .take(1);
      return rows.length > 0 ? currency : null;
    }),
  );
  return new Set(found.filter((c): c is string => c !== null));
}

async function listOrdersPage(
  ctx: TenantFunctionContext,
  filter: "ACTIONABLE" | "COMPLETED" | "ALL",
  cursor: string | undefined,
  limit: number,
) {
  const active = { field: "status", value: "ACTIVE" };
  const sent = { field: "dispatchStatus", value: "ISSUED" };
  const status = (value: string | undefined) =>
    value === undefined
      ? { field: "receivingStatus", missing: true as const, value }
      : { field: "receivingStatus", value };
  const branches =
    filter === "ALL"
      ? [[active], [{ field: "status", value: "CANCELED" }]]
      : filter === "COMPLETED"
        ? [[active, sent, status("CLOSED")]]
        : [
            [active, { field: "dispatchStatus", value: "NOT_SENT" }],
            ...["AWAITING", "PARTIAL", undefined].map((value) => [
              active,
              sent,
              status(value),
            ]),
          ];
  return scopedQueuePage(
    ctx,
    "procurementOrders",
    "updatedAt",
    "desc",
    branches,
    cursor,
    limit,
    (row) => row.updatedAt,
  );
}

async function listDemandPage(
  ctx: TenantFunctionContext,
  filter: "ORDERABLE" | "BLOCKED" | "ALL",
  cursor: string | undefined,
  limit: number,
  currencies: ReadonlySet<string>,
) {
  const destinations = new Map<string, Promise<Doc<"warehouses"> | null>>();
  const orderability = async (row: Demand) => {
    let warehouse = destinations.get(row.destinationWarehouseId);
    if (!warehouse) {
      warehouse = ctx.tenantDb.get<Doc<"warehouses">>(
        "warehouses",
        row.destinationWarehouseId,
      );
      destinations.set(row.destinationWarehouseId, warehouse);
    }
    if ((await warehouse)?.status !== "ACTIVE")
      return "DESTINATION_CLOSED" as const;
    return currencies.has(row.currency)
      ? ("ORDERABLE" as const)
      : ("NO_ACTIVE_SUPPLIER" as const);
  };
  const open = { field: "state", value: "OPEN" };
  const branches =
    filter === "ORDERABLE"
      ? [...currencies].map((currency) => [
          open,
          { field: "currency", value: currency },
        ])
      : [[open]];
  const page = await scopedQueuePage(
    ctx,
    "procurementDemandLines",
    "approvedAt",
    "asc",
    branches,
    cursor,
    limit,
    (row) => row.approvedAt,
    filter === "ALL"
      ? undefined
      : async (row) =>
          ((await orderability(row)) === "ORDERABLE") ===
          (filter === "ORDERABLE"),
  );
  return {
    ...page,
    rows: await Promise.all(
      page.rows.map(async (row) => ({
        row,
        orderability: await orderability(row),
      })),
    ),
  };
}

/**
 * Active suppliers eligible for a specific currency, alphabetically ordered
 * with optional name-prefix search and cursor continuation.
 */
export const listEligibleSuppliers = queryWithOrg({
  ...BUYER,
  target: { table: "procurementSuppliers" },
  args: {
    currency: v.string(),
    namePrefix: v.optional(v.string()),
    selectedId: v.optional(v.string()),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
    // A different key retries the same read after a subscription error.
    retryKey: v.optional(v.number()),
  },
  returns: v.object({
    items: v.array(
      v.object({
        supplierId: v.string(),
        name: v.string(),
        currency: v.string(),
      }),
    ),
    selected: v.optional(
      v.object({
        supplierId: v.string(),
        name: v.string(),
        currency: v.string(),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.optional(v.string()),
  }),
  handler: async (ctx, { currency, namePrefix, cursor, limit, selectedId }) => {
    const prefix = routingKey(namePrefix ?? "");
    const pageSize = Math.max(
      1,
      Math.min(Math.floor(limit ?? SUPPLIER_PAGE_DEFAULT), 50),
    );
    const [result, selected] = await Promise.all([
      prefix.length > 200
        ? null
        : ctx.tenantDb
            .byIndex<Doc<"procurementSuppliers">>(
              "procurementSuppliers",
              "by_orgId_status_currency_normalizedName",
              [
                { field: "status", value: "ACTIVE" },
                { field: "currency", value: currency },
              ],
              prefix
                ? {
                    field: "normalizedName",
                    lower: { value: prefix, inclusive: true },
                    upper: { value: prefix + "\uffff", inclusive: true },
                  }
                : undefined,
            )
            .page({ limit: pageSize, cursor }),
      selectedId
        ? ctx.tenantDb.get<Doc<"procurementSuppliers">>(
            "procurementSuppliers",
            selectedId,
          )
        : null,
    ]);
    const selection =
      selected?.status === "ACTIVE" && selected.currency === currency
        ? {
            selected: {
              supplierId: selected._id,
              name: selected.name,
              currency,
            },
          }
        : {};
    if (result === null) return { ...selection, items: [], isDone: true };
    const { page, isDone, continueCursor } = result;
    return {
      ...selection,
      items: page.map((row) => ({
        supplierId: row._id,
        name: row.name,
        currency: row.currency,
      })),
      isDone,
      ...(isDone ? {} : { continueCursor }),
    };
  },
});

export const listQueue = queryWithOrg({
  ...BUYER,
  target: { table: "procurementOrders" },
  args: {
    ordersFilter: v.optional(ordersFilterValidator),
    ordersCursor: v.optional(v.string()),
    ordersLimit: v.optional(v.number()),
    demandFilter: v.optional(demandFilterValidator),
    demandCursor: v.optional(v.string()),
    demandLimit: v.optional(v.number()),
    includeSuppliers: v.optional(v.boolean()),
  },
  returns: v.object({
    demand: v.array(
      v.object({
        demandId: v.string(),
        purchaseRequestId: v.string(),
        requestNumber: v.string(),
        lineKey: v.string(),
        description: v.string(),
        unit: v.string(),
        quantityScale: v.number(),
        approvedUnits: v.number(),
        openUnits: v.number(),
        canceledUnits: v.optional(v.number()),
        unitPriceMinor: v.number(),
        currency: v.string(),
        department: v.string(),
        destinationWarehouseId: v.string(),
        destination: v.string(),
        orderability: v.optional(demandOrderabilityValidator),
      }),
    ),
    orders: v.array(orderSummary),
    suppliers: v.array(
      v.object({
        supplierId: v.string(),
        name: v.string(),
        currency: v.string(),
      }),
    ),
    isDone: v.boolean(),
    ordersIsDone: v.optional(v.boolean()),
    ordersContinueCursor: v.optional(v.string()),
    demandIsDone: v.optional(v.boolean()),
    demandContinueCursor: v.optional(v.string()),
    suppliersIsDone: v.optional(v.boolean()),
  }),
  handler: async (
    ctx,
    {
      ordersFilter = "ACTIONABLE",
      ordersCursor,
      ordersLimit = QUEUE_LIMIT,
      demandFilter = "ORDERABLE",
      demandCursor,
      demandLimit = DEMAND_LIMIT,
      includeSuppliers = true,
    },
  ) => {
    const [settings, activeCurrencies, suppliersRaw] = await Promise.all([
      loadSettings(ctx.tenantDb),
      activeSupplierCurrencies(ctx),
      includeSuppliers
        ? ctx.tenantDb
            .byIndex<Doc<"procurementSuppliers">>(
              "procurementSuppliers",
              "by_orgId_status_normalizedName",
              [{ field: "status", value: "ACTIVE" }],
            )
            .take(SUPPLIER_LIMIT + 1)
        : [],
    ]);
    const [demandPage, ordersPage] = await Promise.all([
      listDemandPage(
        ctx,
        demandFilter,
        demandCursor,
        demandLimit,
        activeCurrencies,
      ),
      listOrdersPage(ctx, ordersFilter, ordersCursor, ordersLimit),
    ]);
    const suppliersIsDone = suppliersRaw.length <= SUPPLIER_LIMIT;
    const suppliers = suppliersRaw.slice(0, SUPPLIER_LIMIT);
    const names = nameReader(ctx);
    return {
      demand: demandPage.rows.map(({ row, orderability }) => ({
        demandId: row._id,
        purchaseRequestId: row.requestId,
        requestNumber: row.requestNumber,
        lineKey: row.lineKey,
        description: row.description,
        unit: row.unit,
        quantityScale: row.quantityScale,
        approvedUnits: row.approvedUnits,
        openUnits: row.openUnits,
        canceledUnits: row.canceledUnits,
        unitPriceMinor: row.unitPriceMinor,
        currency: row.currency,
        department: row.department,
        destinationWarehouseId: row.destinationWarehouseId,
        destination: row.destination,
        orderability,
      })),
      orders: await Promise.all(
        ordersPage.rows.map(async (row) =>
          summarizeOrder(
            names,
            row,
            settings?.policyOwnerUserId,
            await currentDispatch(ctx, row),
          ),
        ),
      ),
      suppliers: suppliers.map((row) => ({
        supplierId: row._id,
        name: row.name,
        currency: row.currency,
      })),
      isDone: demandPage.isDone && ordersPage.isDone && suppliersIsDone,
      ordersIsDone: ordersPage.isDone,
      ...(ordersPage.continueCursor === undefined
        ? {}
        : { ordersContinueCursor: ordersPage.continueCursor }),
      demandIsDone: demandPage.isDone,
      ...(demandPage.continueCursor === undefined
        ? {}
        : { demandContinueCursor: demandPage.continueCursor }),
      suppliersIsDone,
    };
  },
});

const orderDetailQuery = {
  target: orderTarget,
  args: { orderId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      order: orderSummary,
      destination: v.string(),
      revisions: v.array(revisionDetail),
      envelopes: v.array(envelope),
      /** Receipt evidence once the order has been issued. */
      receiving: v.optional(receivingDetail),
      /** Supplier sends of recent revisions, newest first. */
      deliveries: v.optional(v.array(deliveryView)),
      /** The automatic release decision on the current revision. */
      automaticRelease: v.optional(decisionView),
    }),
  ),
  handler: async (
    ctx: TenantFunctionContext,
    { orderId }: { orderId: string },
  ) => {
    const order = await reachable(ctx, await loadOrder(ctx, orderId));
    if (order === null) return null;
    const [
      settings,
      recent,
      recentDispatches,
      activeDispatches,
      currentDelivery,
      decision,
    ] = await Promise.all([
      loadSettings(ctx.tenantDb),
      ctx.tenantDb
        .byIndex<Revision>(
          "procurementOrderRevisions",
          "by_orgId_orderId_revision",
          [{ field: "orderId", value: order._id }],
        )
        .take(REVISION_LIMIT, "desc"),
      orderDispatches(ctx, order._id),
      openOrderDispatches(ctx, order._id),
      currentDispatch(ctx, order),
      latestDecision(ctx, order._id, currentRevisionOf(order)),
    ]);
    const dispatches = [
      ...new Map(
        [
          ...recentDispatches,
          ...activeDispatches,
          ...(currentDelivery ? [currentDelivery] : []),
        ].map((row) => [row._id, row]),
      ).values(),
    ].sort((a, b) => b.revision - a.revision);
    const recover = canRecoverDispatch(ctx);
    if (
      ctx.permission.code === RELEASER.permissionCode &&
      !(await Promise.all(dispatches.map(recover))).some(Boolean)
    )
      return null;
    const issued =
      order.issuedRevision === undefined
        ? null
        : (recent.find((row) => row.revision === order.issuedRevision) ??
          (await loadRevision(ctx, order._id, order.issuedRevision)));
    const revisions =
      issued !== null && !recent.includes(issued)
        ? [...recent, issued]
        : recent;
    const current = order.dispatchStatus === "ISSUED" ? issued : recent[0];
    const exposure = current
      ? order.dispatchStatus === "ISSUED"
        ? await envelopes(
            ctx,
            current.lines.flatMap((line) =>
              line.sources.map((source) => source.requestId),
            ),
          )
        : await revisionEnvelopes(ctx, order._id, current.lines)
      : [];
    const canceled = new Map(
      issued === null
        ? []
        : (await orderAllocations(ctx, order._id))
            .filter((row) => (row.canceledUnits ?? 0) > 0)
            .map((row) => [row._id, row.canceledUnits!] as const),
    );
    const policyOwner = await eligiblePolicyOwner(
      ctx,
      settings?.policyOwnerUserId,
    );
    const reviewRequired =
      order.status === "ACTIVE" &&
      order.dispatchStatus === "NOT_SENT" &&
      current &&
      requiresEnvelopeApproval(
        current,
        policyOwner,
        exposure.some((row) => row.exceeded),
      );
    const effectiveStatus = reviewRequired
      ? "REAPPROVAL_REQUIRED"
      : order.revisionStatus === "REAPPROVAL_REQUIRED"
        ? "DRAFT"
        : order.revisionStatus;
    const names = nameReader(ctx);
    const receiving = await describeReceiving(ctx, order, names);
    const canRelease =
      (await ctx.permissionGrants?.([RELEASER.permissionCode]))?.includes(
        RELEASER.permissionCode,
      ) ?? false;
    return {
      order: await summarizeOrder(
        names,
        { ...order, revisionStatus: effectiveStatus },
        policyOwner,
        currentDelivery,
      ),
      destination: order.destination,
      revisions: await Promise.all(
        revisions.map((row) =>
          describeRevision(names, row, row === issued ? canceled : new Map()),
        ),
      ),
      envelopes: exposure,
      ...(receiving === null ? {} : { receiving }),
      ...(dispatches.length === 0
        ? {}
        : {
            deliveries: await Promise.all(
              dispatches.map(async (row) =>
                describeDelivery(
                  names,
                  row,
                  ctx.tenant.actor._id,
                  canRelease &&
                    row.ownerUserId !== ctx.tenant.actor._id &&
                    (await recover(row)),
                ),
              ),
            ),
          }),
      ...(decision === null
        ? {}
        : {
            automaticRelease: describeDecision(
              decision,
              dispatches.find((row) => row._id === decision.dispatchId) ?? null,
              await basisReader(ctx)(decision),
            ),
          }),
    };
  },
};

export const get = queryWithOrg({ ...BUYER, ...orderDetailQuery });

/** A releaser can open send exceptions without the sourcing grant. */
export const getForRelease = queryWithOrg({ ...RELEASER, ...orderDetailQuery });

/** An approved request's lines with their open balance and orders: PR → PO. */
export const requestSourcing = queryWithOrg({
  ...BUYER,
  target: {
    table: "procurementRequests",
    id: ({ purchaseRequestId }: { purchaseRequestId: string }) =>
      purchaseRequestId,
  },
  args: { purchaseRequestId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      request: requestDetail,
      lines: v.array(
        v.object({
          demandId: v.optional(v.string()),
          lineKey: v.string(),
          approvedUnits: v.number(),
          openUnits: v.number(),
          orderedUnits: v.number(),
          /** Withdrawn from the request before order issue or after cancellation. */
          canceledUnits: v.number(),
          quantityScale: v.number(),
          unit: v.string(),
          withdrawals: v.optional(
            v.array(
              v.object({
                units: v.number(),
                reason: v.string(),
                withdrawnByName: v.string(),
                withdrawnAt: v.number(),
              }),
            ),
          ),
          orders: v.array(
            v.object({
              orderId: v.string(),
              number: v.string(),
              holdingUnits: v.number(),
              orderedUnits: v.number(),
            }),
          ),
        }),
      ),
    }),
  ),
  handler: async (ctx, { purchaseRequestId }) => {
    const row = await reachable(
      ctx,
      await loadRequest(ctx.tenantDb, purchaseRequestId),
    );
    if (row === null || row.status !== "APPROVED") return null;
    const [demand, allocations] = await Promise.all([
      requestDemand(ctx, row._id),
      requestAllocations(ctx, row._id),
    ]);
    if (demand.length === 0) return null;
    const orders = new Map<string, Promise<Order | null>>();
    const orderOf = (id: string) => {
      if (!orders.has(id)) orders.set(id, loadOrder(ctx, id));
      return orders.get(id)!;
    };
    const names = nameReader(ctx);
    return {
      request: await describeRequest(ctx, row),
      lines: await Promise.all(
        demand.map(async (line) => ({
          demandId: line._id,
          lineKey: line.lineKey,
          approvedUnits: line.approvedUnits,
          openUnits: line.openUnits,
          orderedUnits: line.orderedUnits,
          canceledUnits: line.canceledUnits,
          quantityScale: line.quantityScale,
          unit: line.unit,
          ...(line.withdrawals === undefined
            ? {}
            : {
                withdrawals: await Promise.all(
                  line.withdrawals.map(async (entry) => ({
                    units: entry.units,
                    reason: entry.reason,
                    withdrawnByName: await names(entry.withdrawnByUserId),
                    withdrawnAt: entry.withdrawnAt,
                  })),
                ),
              }),
          orders: await Promise.all(
            allocations
              .filter((allocation) => allocation.demandId === line._id)
              .map(async (allocation) => ({
                orderId: allocation.orderId,
                number: (await orderOf(allocation.orderId))?.number ?? "—",
                holdingUnits: holdingUnits(allocation),
                orderedUnits: committedUnits(allocation),
              })),
          ),
        })),
      ),
    };
  },
});

/* Commands -------------------------------------------------------------- */

/**
 * Reserve approved quantities on a new draft for one supplier. The order
 * delivers to the destination of its source requests, which must share one
 * active warehouse the buyer reaches.
 */
export const createDraft = mutationWithOrg({
  ...BUYER,
  target: { table: "procurementOrders" },
  args: {
    requestId: v.string(),
    supplierId: v.string(),
    sources: v.array(
      v.object({ demandId: v.string(), quantityUnits: v.number() }),
    ),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.order.create",
        requestId,
        table: "procurementOrders",
        fingerprint: input,
        // As a fresh attempt: its demand is out of reach too.
        unreachable: { code: "NOT_FOUND", field: "sources.0" },
        findDurableReplay: async () => {
          const order = await ctx.tenantDb
            .byIndex<Order>("procurementOrders", "by_orgId_creationRequestId", [
              { field: "creationRequestId", value: requestId },
            ])
            .unique();
          return order?.creationRequestHash === undefined
            ? null
            : {
                id: order._id,
                actorUserId: order.createdByUserId,
                hash: order.creationRequestHash,
              };
        },
      },
      async (audit, fingerprint) => {
        const settings = await loadSettings(ctx.tenantDb);
        if (settings === null) return refuse("MODULE_NOT_CONFIGURED");
        if (
          input.sources.length === 0 ||
          input.sources.length > ORDER_LIMITS.sources
        )
          return refuse("FIELD_INVALID", "sources");
        const supplier = await ctx.tenantDb.get<Doc<"procurementSuppliers">>(
          "procurementSuppliers",
          input.supplierId,
        );
        if (supplier === null || supplier.status !== "ACTIVE")
          return refuse("SUPPLIER_UNAVAILABLE", "supplierId");
        const demand = new Map<string, Demand>();
        const reach = destinationAccess(ctx);
        for (const [index, source] of input.sources.entries()) {
          const field = `sources.${index}`;
          const row = await ctx.tenantDb.get<Demand>(
            "procurementDemandLines",
            source.demandId,
          );
          if (row === null || !(await reach(row.destinationWarehouseId)))
            return refuse("NOT_FOUND", field);
          if (demand.has(row._id)) return refuse("FIELD_INVALID", field);
          // One order delivers to one destination.
          const first = demand.values().next().value;
          if (
            first !== undefined &&
            row.destinationWarehouseId !== first.destinationWarehouseId
          )
            return refuse("DESTINATION_MISMATCH", field);
          // Cross-currency sourcing is held for review, never converted.
          if (row.currency !== supplier.currency)
            return refuse("CURRENCY_MISMATCH", field);
          if (!quantity(source.quantityUnits))
            return refuse("FIELD_INVALID", field);
          demand.set(row._id, row);
        }
        const destination = await chooseDestination(
          ctx,
          demand.values().next().value!.destinationWarehouseId,
          "sources",
        );
        if (!destination.ok) return destination;
        const held = applyHoldings(
          demand,
          input.sources.map((source) => ({
            demandId: source.demandId,
            before: 0,
            after: source.quantityUnits,
          })),
        );
        if (!held.ok)
          return refuse(
            "INSUFFICIENT_QUANTITY",
            `sources.${input.sources.findIndex((source) => source.demandId === held.error.demandId)}`,
          );
        const grouped = groupSources(
          input.sources.map((source) => ({
            ...demand.get(source.demandId)!,
            ...source,
          })),
        );
        const priced = grouped.map((line) => ({
          line,
          price: priceLine({
            quantityUnits: line.sources.reduce(
              (sum, source) => sum + source.quantityUnits,
              0,
            ),
            quantityScale: line.quantityScale,
            unitPriceMinor: line.unitPriceMinor,
            discountBasisPoints: 0,
            taxRateBasisPoints: 0,
          }),
        }));
        if (
          priced.some(({ price }) => price === null) ||
          sumMinor(priced.map(({ price }) => price?.amountMinor ?? 0)) === null
        )
          return refuse("FIELD_INVALID", "sources");

        const sourceCounts = new Map<string, number>();
        for (const row of demand.values())
          sourceCounts.set(
            row.requestId,
            (sourceCounts.get(row.requestId) ?? 0) + 1,
          );
        const hasCapacity = await Promise.all(
          [...sourceCounts].map(
            async ([requestId, count]) =>
              (await requestAllocations(ctx, requestId)).length + count <=
              REQUEST_ALLOCATION_LIMIT,
          ),
        );
        if (hasCapacity.includes(false)) return refuse("ORDER_SPLIT_LIMIT");

        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const sequence = (settings.orderSequence ?? 0) + 1;
        await ctx.tenantDb.patch("procurementSettings", settings._id, {
          orderSequence: sequence,
        });
        const orderId = (await ctx.tenantDb.insert("procurementOrders", {
          number: orderNumber(sequence),
          sequence,
          status: "ACTIVE" as const,
          supplierId: supplier._id,
          supplierName: supplier.name,
          currency: supplier.currency,
          destinationWarehouseId: destination.value._id,
          destination: destination.value.name,
          revision: 1,
          revisionStatus: "DRAFT" as const,
          dispatchStatus: "NOT_SENT" as const,
          totalMinor: 0,
          nextLineNumber: grouped.length + 1,
          creationRequestId: requestId,
          creationRequestHash: fingerprint,
          buyerUserId: actor,
          createdAt: now,
          createdByUserId: actor,
          updatedAt: now,
          updatedByUserId: actor,
        })) as Id<"procurementOrders">;
        const lines = [];
        for (const [index, { line, price }] of priced.entries()) {
          const lineKey = `L${index + 1}`;
          const sources = [];
          for (const source of line.sources) {
            const row = demand.get(source.demandId)!;
            const allocationId = (await ctx.tenantDb.insert(
              "procurementAllocations",
              {
                orderId,
                orderLineKey: lineKey,
                demandId: row._id,
                requestId: row.requestId,
                requestNumber: row.requestNumber,
                requestLineKey: row.lineKey,
                quantityScale: row.quantityScale,
                draftUnits: source.quantityUnits,
                orderedUnits: 0,
                unitPriceMinor: line.unitPriceMinor,
                discountBasisPoints: 0,
                status: "ACTIVE" as const,
                createdAt: now,
                updatedAt: now,
              },
            )) as Id<"procurementAllocations">;
            sources.push({
              allocationId,
              requestId: row.requestId,
              requestNumber: row.requestNumber,
              requestLineKey: row.lineKey,
              quantityUnits: source.quantityUnits,
            });
          }
          lines.push({
            lineKey,
            description: line.description,
            unit: line.unit,
            quantityScale: line.quantityScale,
            quantityUnits: sources.reduce((sum, s) => sum + s.quantityUnits, 0),
            unitPriceMinor: line.unitPriceMinor,
            discountBasisPoints: 0,
            taxRateBasisPoints: 0,
            ...price!,
            sources,
          });
        }
        await writeBalances(ctx, demand, held.value);
        await writeRevision(ctx, audit, {
          order: { _id: orderId, revision: 0 },
          supplier,
          destination: destination.value.name,
          terms: {},
          lines,
        });
        return ok(orderId);
      },
    ),
});

/**
 * Freeze a revision and point the order at it. The order needs the policy
 * owner's sign-off when any source request's commitment now exceeds its
 * approval envelope.
 */
async function writeRevision(
  ctx: TenantFunctionContext,
  audit: AuditWriter,
  input: {
    readonly order: Pick<Order, "_id" | "revision" | "commandVersion">;
    readonly supplier: Pick<
      Doc<"procurementSuppliers">,
      "name" | "currency" | "contactName" | "contactEmail" | "contactPhone"
    >;
    readonly destination: string;
    readonly terms: Revision["terms"];
    readonly lines: Revision["lines"];
  },
) {
  const now = Date.now();
  const actor = ctx.tenant.actor._id;
  const { supplier, lines } = input;
  const revision = input.order.revision + 1;
  const sum = (pick: (line: Revision["lines"][number]) => number) =>
    lines.reduce((total, line) => total + pick(line), 0);
  const totalMinor = sum((line) => line.amountMinor);
  await ctx.tenantDb.insert("procurementOrderRevisions", {
    orderId: input.order._id,
    revision,
    supplier: {
      name: supplier.name,
      ...(supplier.contactName === undefined
        ? {}
        : { contactName: supplier.contactName }),
      ...(supplier.contactEmail === undefined
        ? {}
        : { contactEmail: supplier.contactEmail }),
      ...(supplier.contactPhone === undefined
        ? {}
        : { contactPhone: supplier.contactPhone }),
    },
    currency: supplier.currency,
    destination: input.destination,
    terms: input.terms,
    rounding: "HALF_UP_PER_LINE" as const,
    lines,
    subtotalMinor: sum((line) => line.netMinor),
    taxMinor: sum((line) => line.taxMinor),
    totalMinor,
    preparedAt: now,
    preparedByUserId: actor,
  });
  const exceeded = (await revisionEnvelopes(ctx, input.order._id, lines)).some(
    (row) => row.exceeded,
  );
  await ctx.tenantDb.patch("procurementOrders", input.order._id, {
    revision,
    ...(input.order.commandVersion === undefined
      ? {}
      : { commandVersion: input.order.commandVersion + 1 }),
    revisionStatus: exceeded
      ? ("REAPPROVAL_REQUIRED" as const)
      : ("DRAFT" as const),
    dispatchStatus: "NOT_SENT" as const,
    totalMinor,
    updatedAt: now,
    updatedByUserId: actor,
  });
  // A pending amendment holds an issued order open for receiving.
  await refreshReceiving(ctx, input.order._id);
  await audit(input.order._id, ["revision", "lines", "allocations"]);
}

/**
 * The order the command is aimed at: at a destination the actor reaches,
 * live and still at the expected revision.
 */
export async function currentOrder(
  ctx: TenantFunctionContext,
  orderId: string,
  expectedRevision: number,
): Promise<Result<{ order: Order; revision: Revision }, Refusal>> {
  const order = await reachable(ctx, await loadOrder(ctx, orderId));
  if (order === null) return refuse("NOT_FOUND");
  if (order.status === "CANCELED") return refuse("ORDER_CANCELED");
  if ((order.commandVersion ?? order.revision) !== expectedRevision)
    return refuse("STALE_REVISION");
  const revision = await loadRevision(ctx, order._id, currentRevisionOf(order));
  return revision === null ? refuse("NOT_FOUND") : ok({ order, revision });
}

/**
 * The sign-off and approval-envelope checks a revision must pass before it
 * is sent, however it is sent: release, the worker's claim, or manual send.
 */
export async function sendBlocker(
  ctx: Store,
  order: Order,
  revision: Revision,
): Promise<Refusal | null> {
  if (order.dispatchStatus === "ISSUED") return { code: "ALREADY_ISSUED" };
  if (order.revisionStatus !== "AUTHORIZED") return { code: "NOT_AUTHORIZED" };
  const [settings, exposure] = await Promise.all([
    loadSettings(ctx.tenantDb),
    revisionEnvelopes(ctx, order._id, revision.lines),
  ]);
  const exceeded = exposure.some((row) => row.exceeded);
  const policyOwner = exceeded
    ? await eligiblePolicyOwner(ctx, settings?.policyOwnerUserId)
    : settings?.policyOwnerUserId;
  return requiresEnvelopeApproval(revision, policyOwner, exceeded)
    ? { code: "REAPPROVAL_REQUIRED" }
    : null;
}

export interface IssuePlan {
  readonly allocations: readonly Allocation[];
  readonly demand: ReadonlyMap<string, Demand>;
  readonly held: ReadonlyMap<string, number>;
}

/** The quantity conversion issuing an order's current draft would make. */
export async function planIssue(
  ctx: Store,
  orderId: string,
): Promise<Result<IssuePlan, Refusal>> {
  const allocations = (await orderAllocations(ctx, orderId)).filter(
    (row) => row.status === "ACTIVE",
  );
  if (allocations.some((row) => !coversReceipts(row, row.draftUnits)))
    return refuse("BELOW_RECEIVED");
  const demand = await loadDemand(
    ctx,
    allocations.map((row) => row.demandId),
  );
  // Holdings only shrink here: a sent reduction releases its excess.
  const held = applyHoldings(
    demand,
    allocations.map((row) => ({
      demandId: row.demandId,
      before: holdingUnits(row),
      after: row.draftUnits,
    })),
  );
  if (!held.ok) return refuse("INSUFFICIENT_QUANTITY");
  return ok({ allocations, demand, held: held.value });
}

/**
 * The one finalization step for recorded provider acceptance and authorized
 * manual-send evidence: mark the revision issued and convert its
 * reservations to ordered quantities in the caller's mutation. Validate with
 * `planIssue` before any other write.
 */
export async function finalizeIssue(
  ctx: Store,
  plan: IssuePlan,
  input: {
    readonly order: Order;
    readonly revision: Revision;
    readonly issue: Omit<
      NonNullable<Revision["issue"]>,
      "recordedAt" | "recordedByUserId"
    >;
    readonly actorUserId: Id<"users">;
    readonly now: number;
  },
) {
  const { order, revision, actorUserId, now } = input;
  const orderedDelta = new Map<string, number>();
  for (const row of plan.allocations) {
    orderedDelta.set(
      row.demandId,
      (orderedDelta.get(row.demandId) ?? 0) +
        row.draftUnits -
        committedUnits(row),
    );
    await ctx.tenantDb.patch("procurementAllocations", row._id, {
      orderedUnits: row.draftUnits,
      canceledUnits: 0,
      updatedAt: now,
    });
  }
  await writeBalances(ctx, plan.demand, plan.held, orderedDelta);
  await ctx.tenantDb.patch("procurementOrderRevisions", revision._id, {
    issue: { ...input.issue, recordedAt: now, recordedByUserId: actorUserId },
  });
  await ctx.tenantDb.patch("procurementOrders", order._id, {
    issuedRevision: revision.revision,
    dispatchStatus: "ISSUED" as const,
    updatedAt: now,
    updatedByUserId: actorUserId,
  });
  await refreshReceiving(ctx, order._id);
}

/**
 * Append a revision with new prices, terms or source quantities. The lines
 * and their sources stay those of the current revision; an issued order
 * keeps its issued revision active until this change is itself issued.
 */
export const saveRevision = mutationWithOrg({
  ...BUYER,
  target: orderTarget,
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedRevision: v.number(),
    terms: v.object({
      paymentTerms: v.optional(v.string()),
      deliveryDate: v.optional(v.string()),
      supplierNote: v.optional(v.string()),
    }),
    lines: v.array(
      v.object({
        lineKey: v.string(),
        unitPriceMinor: v.number(),
        discountBasisPoints: v.number(),
        taxRateBasisPoints: v.number(),
        sources: v.array(
          v.object({ allocationId: v.string(), quantityUnits: v.number() }),
        ),
      }),
    ),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.order.revise",
        requestId,
        table: "procurementOrders",
        fingerprint: input,
      },
      async (audit) => {
        const current = await currentOrder(
          ctx,
          input.orderId,
          input.expectedRevision,
        );
        if (!current.ok) return current;
        const { order, revision } = current.value;
        // The supplier may already hold the revision being sent.
        const delivery = await currentDispatch(ctx, order);
        if (delivery !== null && unresolved(delivery))
          return refuse("DISPATCH_UNRESOLVED");
        const paymentTerms = text(
          input.terms.paymentTerms,
          "terms.paymentTerms",
          ORDER_LIMITS.paymentTerms,
        );
        if (!paymentTerms.ok) return paymentTerms;
        const supplierNote = text(
          input.terms.supplierNote,
          "terms.supplierNote",
          ORDER_LIMITS.supplierNote,
        );
        if (!supplierNote.ok) return supplierNote;
        const deliveryDate = input.terms.deliveryDate?.trim() || undefined;
        if (deliveryDate !== undefined && !isCalendarDate(deliveryDate))
          return refuse("FIELD_INVALID", "terms.deliveryDate");
        const terms = {
          ...(paymentTerms.value === undefined
            ? {}
            : { paymentTerms: paymentTerms.value }),
          ...(deliveryDate === undefined ? {} : { deliveryDate }),
          ...(supplierNote.value === undefined
            ? {}
            : { supplierNote: supplierNote.value }),
        };
        if (input.lines.length !== revision.lines.length)
          return refuse("FIELD_INVALID", "lines");
        const allocations = new Map(
          (await orderAllocations(ctx, order._id)).map((row) => [row._id, row]),
        );
        const changes: (HoldingChange & { field: string })[] = [];
        const lines: Revision["lines"] = [];
        for (const [index, edit] of input.lines.entries()) {
          const field = `lines.${index}`;
          const base = revision.lines[index]!;
          if (
            edit.lineKey !== base.lineKey ||
            edit.sources.length !== base.sources.length
          )
            return refuse("FIELD_INVALID", field);
          const sources = [];
          for (const [position, source] of edit.sources.entries()) {
            const was = base.sources[position]!;
            const allocation = allocations.get(was.allocationId);
            if (
              source.allocationId !== was.allocationId ||
              allocation === undefined ||
              (!quantity(source.quantityUnits) &&
                !(
                  source.quantityUnits === 0 &&
                  order.issuedRevision !== undefined &&
                  allocation.draftUnits === 0
                ))
            )
              return refuse("FIELD_INVALID", `${field}.sources.${position}`);
            if (!coversReceipts(allocation, source.quantityUnits))
              return refuse("BELOW_RECEIVED", `${field}.sources.${position}`);
            changes.push({
              demandId: allocation.demandId,
              before: holdingUnits(allocation),
              after: holdingUnits({
                ...allocation,
                draftUnits: source.quantityUnits,
              }),
              field: `${field}.sources.${position}`,
            });
            sources.push({ ...was, quantityUnits: source.quantityUnits });
          }
          const quantityUnits = sources.reduce(
            (sum, source) => sum + source.quantityUnits,
            0,
          );
          const price = priceLine({
            quantityUnits: Math.max(1, quantityUnits),
            quantityScale: base.quantityScale,
            ...pick(edit),
          });
          if (price === null) return refuse("FIELD_INVALID", field);
          lines.push({
            ...base,
            ...pick(edit),
            quantityUnits,
            ...(quantityUnits === 0
              ? { netMinor: 0, taxMinor: 0, amountMinor: 0 }
              : price),
            sources,
          });
        }
        if (sumMinor(lines.map((line) => line.amountMinor)) === null)
          return refuse("FIELD_INVALID", "lines");
        const candidate = canonicalArgumentText({ terms, lines });
        const saved = canonicalArgumentText({
          terms: revision.terms,
          lines: revision.lines,
        });
        if (candidate.ok && saved.ok && candidate.value === saved.value)
          return refuse("NO_CHANGES");
        const demand = await loadDemand(
          ctx,
          changes.map((change) => change.demandId),
        );
        const held = applyHoldings(demand, changes);
        if (!held.ok)
          return refuse(
            "INSUFFICIENT_QUANTITY",
            changes.find((change) => change.demandId === held.error.demandId)
              ?.field,
          );

        const now = Date.now();
        for (const line of lines)
          for (const source of line.sources)
            await ctx.tenantDb.patch(
              "procurementAllocations",
              source.allocationId,
              {
                draftUnits: source.quantityUnits,
                unitPriceMinor: line.unitPriceMinor,
                discountBasisPoints: line.discountBasisPoints,
                updatedAt: now,
              },
            );
        await writeBalances(ctx, demand, held.value);
        // A failed send of an unissued revision is superseded by the change.
        if (delivery?.state === "FAILED")
          await writeDispatch(ctx, delivery, {
            state: "CANCELED",
            failureCode: "SUPERSEDED",
          });
        await writeRevision(ctx, audit, {
          order,
          supplier: { ...revision.supplier, currency: revision.currency },
          destination: revision.destination,
          terms,
          lines,
        });
        return ok(order._id);
      },
    ),
});

/**
 * Sign off the exact current revision. The approval envelope is rechecked
 * against every split order now; beyond it only the policy owner may
 * authorize, and only if they neither prepared the pending change nor
 * raised, prepared or edited a source request.
 */
export const authorize = mutationWithOrg({
  ...RELEASER,
  target: orderTarget,
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedRevision: v.number(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.order.authorize",
        requestId,
        table: "procurementOrders",
        fingerprint: input,
      },
      async (audit) => {
        const current = await currentOrder(
          ctx,
          input.orderId,
          input.expectedRevision,
        );
        if (!current.ok) return current;
        const { order, revision } = current.value;
        if (order.dispatchStatus === "ISSUED")
          return refuse("ALREADY_AUTHORIZED");
        const [supplier, settings, exposure] = await Promise.all([
          ctx.tenantDb.get<Doc<"procurementSuppliers">>(
            "procurementSuppliers",
            order.supplierId,
          ),
          loadSettings(ctx.tenantDb),
          revisionEnvelopes(ctx, order._id, revision.lines),
        ]);
        const actor = ctx.tenant.actor._id;
        const exceeded = exposure.some((row) => row.exceeded);
        const policyOwner = exceeded
          ? await eligiblePolicyOwner(ctx, settings?.policyOwnerUserId)
          : settings?.policyOwnerUserId;
        const needsOwner = requiresEnvelopeApproval(
          revision,
          policyOwner,
          exceeded,
        );
        if (order.revisionStatus === "AUTHORIZED" && !needsOwner)
          return refuse("ALREADY_AUTHORIZED");
        if (supplier?.status !== "ACTIVE")
          return refuse("SUPPLIER_UNAVAILABLE");
        if (needsOwner) {
          const conflict =
            actor === policyOwner
              ? await envelopeConflict(ctx, order, revision, actor)
              : "REAPPROVAL_REQUIRED";
          if (conflict !== null) return refuse(conflict);
        }

        const now = Date.now();
        await ctx.tenantDb.patch(
          "procurementOrderRevisions",
          revision._id,
          revision.authorizedAt === undefined
            ? {
                authorizedAt: now,
                authorizedByUserId: actor,
                beyondEnvelope: exceeded,
              }
            : { envelopeApproval: { userId: actor, at: now } },
        );
        await ctx.tenantDb.patch("procurementOrders", order._id, {
          revisionStatus: "AUTHORIZED" as const,
          updatedAt: now,
          updatedByUserId: actor,
        });
        await audit(order._id, ["revisionStatus"]);
        // Automatic release decides after this commit, as the system and
        // without this session; whatever it holds stays for buyer release.
        const rule = await currentRule(ctx, ORGANIZATION_SCOPE);
        if (rule !== null && rule.mode !== "OFF") {
          const [supplierRule, pause] = await Promise.all([
            currentRule(ctx, order.supplierId),
            dispatchPause(ctx, order.supplierId),
          ]);
          if (ctx.scheduler === undefined)
            throw new Error("Authorize runs in an authenticated mutation");
          await ctx.scheduler.runAfter(0, evaluateReference, {
            orderId: order._id,
            revision: revision.revision,
            organizationRuleId: rule._id,
            ...(supplierRule === null
              ? {}
              : { supplierRuleId: supplierRule._id }),
            ...(pause === null ? {} : { pause }),
          });
        }
        return ok(order._id);
      },
    ),
});

/**
 * Record that the authorized revision reached the supplier outside 360. It
 * settles any known failed provider send of the revision and issues
 * through the same finalization step as provider acceptance.
 */
export const recordManualSend = mutationWithOrg({
  ...RELEASER,
  target: orderTarget,
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedRevision: v.number(),
    channel: sendChannel,
    recipient: v.string(),
    sentAt: v.number(),
    evidenceNote: v.string(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.order.manualSend",
        requestId,
        table: "procurementOrders",
        fingerprint: input,
      },
      async (audit) => {
        const current = await currentOrder(
          ctx,
          input.orderId,
          input.expectedRevision,
        );
        if (!current.ok) return current;
        const { order, revision } = current.value;
        if (order.dispatchStatus === "ISSUED") return refuse("ALREADY_ISSUED");
        if (order.revisionStatus !== "AUTHORIZED")
          return refuse("NOT_AUTHORIZED");
        const recipient = text(
          input.recipient,
          "recipient",
          ORDER_LIMITS.recipient,
          true,
        );
        if (!recipient.ok) return recipient;
        const evidenceNote = text(
          input.evidenceNote,
          "evidenceNote",
          ORDER_LIMITS.evidenceNote,
          true,
        );
        if (!evidenceNote.ok) return evidenceNote;
        const now = Date.now();
        if (
          !Number.isSafeInteger(input.sentAt) ||
          input.sentAt > now + SEND_CLOCK_SKEW_MS ||
          input.sentAt < revision.preparedAt - SEND_CLOCK_SKEW_MS
        )
          return refuse("FIELD_INVALID", "sentAt");
        const blocked = await sendBlocker(ctx, order, revision);
        if (blocked !== null) return refuse(blocked.code);
        if (input.sentAt < revision.authorizedAt! - SEND_CLOCK_SKEW_MS)
          return refuse("FIELD_INVALID", "sentAt");
        const plan = await planIssue(ctx, order._id);
        if (!plan.ok) return plan;
        const delivery = await loadDispatch(ctx, order._id, revision.revision);
        const settled = delivery === null ? null : recordManual(delivery);
        if (settled !== null && isRefused(settled))
          return refuse(settled.refused);

        const actor = ctx.tenant.actor._id;
        let dispatchId = delivery?._id;
        if (delivery !== null)
          await writeDispatch(
            ctx,
            delivery,
            {
              ...settled!,
              method: "MANUAL",
              channel: input.channel,
              recipient: recipient.value!,
              failureCode: undefined,
            },
            now,
          );
        else {
          const document = supplierDocument(order, revision);
          dispatchId = (await ctx.tenantDb.insert("procurementDispatches", {
            orderId: order._id,
            orderNumber: order.number,
            destinationWarehouseId: order.destinationWarehouseId,
            revision: revision.revision,
            method: "MANUAL" as const,
            channel: input.channel,
            recipient: recipient.value!,
            idempotencyKey: dispatchKey(order._id, revision.revision),
            snapshotDigest: await snapshotDigest(document),
            state: "MANUAL" as const,
            uncertain: false,
            version: 1,
            attempts: [],
            ownerUserId: actor,
            attention: "NONE" as const,
            createdAt: now,
            updatedAt: now,
          })) as Id<"procurementDispatches">;
        }
        await finalizeIssue(ctx, plan.value, {
          order,
          revision,
          issue: {
            method: "MANUAL" as const,
            channel: input.channel,
            recipient: recipient.value!,
            sentAt: input.sentAt,
            evidenceNote: evidenceNote.value!,
            ...(dispatchId === undefined ? {} : { dispatchId }),
          },
          actorUserId: actor,
          now,
        });
        await audit(order._id, ["dispatchStatus", "issuedRevision"]);
        return ok(order._id);
      },
    ),
});

/** Cancel an initial draft or discard an unissued amendment. */
export const cancelDraft = mutationWithOrg({
  ...BUYER,
  target: orderTarget,
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedRevision: v.number(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.order.cancelDraft",
        requestId,
        table: "procurementOrders",
        fingerprint: input,
      },
      async (audit) => {
        const current = await currentOrder(
          ctx,
          input.orderId,
          input.expectedRevision,
        );
        if (!current.ok) return current;
        const { order, revision } = current.value;
        if (order.dispatchStatus === "ISSUED") return refuse("ALREADY_ISSUED");
        const now = Date.now();
        // An uncertain send stays visible after cancellation, so a late
        // provider acceptance raises a conflict instead of being lost.
        const delivery = await loadDispatch(ctx, order._id, revision.revision);
        const stopped =
          delivery === null ? null : cancelDelivery(delivery, now);
        if (stopped !== null && isRefused(stopped))
          return refuse(stopped.refused);
        const issued =
          order.issuedRevision === undefined
            ? null
            : await loadRevision(ctx, order._id, order.issuedRevision);
        if (issued === null && order.issuedRevision !== undefined)
          return refuse("NOT_FOUND");
        const allocations = (await orderAllocations(ctx, order._id)).filter(
          (row) => row.status === "ACTIVE",
        );
        const demand = await loadDemand(
          ctx,
          allocations.map((row) => row.demandId),
        );
        const held = applyHoldings(
          demand,
          allocations.map((row) => ({
            demandId: row.demandId,
            before: holdingUnits(row),
            after: committedUnits(row),
          })),
        );
        if (!held.ok) return refuse("INSUFFICIENT_QUANTITY");
        const actor = ctx.tenant.actor._id;
        if (stopped !== null) await writeDispatch(ctx, delivery!, stopped, now);
        for (const row of allocations)
          await ctx.tenantDb.patch("procurementAllocations", row._id, {
            ...(issued === null
              ? { status: "RELEASED" as const }
              : { draftUnits: committedUnits(row) }),
            updatedAt: now,
          });
        await writeBalances(ctx, demand, held.value);
        await ctx.tenantDb.patch("procurementOrderRevisions", revision._id, {
          discardedAt: now,
        });
        await ctx.tenantDb.patch("procurementOrders", order._id, {
          ...(issued === null
            ? {
                status: "CANCELED" as const,
                canceledAt: now,
              }
            : {
                revisionStatus: "AUTHORIZED" as const,
                dispatchStatus: "ISSUED" as const,
                totalMinor: issued.totalMinor,
                commandVersion: (order.commandVersion ?? order.revision) + 1,
              }),
          updatedAt: now,
          updatedByUserId: actor,
        });
        await refreshReceiving(ctx, order._id);
        await audit(order._id, ["status", "revision", "allocations"]);
        return ok(order._id);
      },
    ),
});

/**
 * Audited cancellation/withdrawal of unallocated approved demand before order
 * issue. Preserves existing draft/issued allocations intact and records why
 * open units were withdrawn so unorderable demand never permanently clogs
 * buyer queues.
 */
export const withdrawDemand = mutationWithOrg({
  ...BUYER,
  target: {
    table: "procurementDemandLines",
    id: ({ demandId }: { demandId: string }) => demandId,
  },
  args: {
    requestId: v.string(),
    demandId: v.string(),
    quantityUnits: v.optional(v.number()),
    expectedOpenUnits: v.number(),
    reason: v.string(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.demand.withdrawn",
        requestId,
        table: "procurementDemandLines",
        fingerprint: input,
      },
      async (audit) => {
        const reasonText = input.reason.trim();
        if (reasonText.length === 0) return refuse("REASON_REQUIRED", "reason");
        if (reasonText.length > ORDER_LIMITS.evidenceNote)
          return refuse("FIELD_INVALID", "reason");
        const row = await reachable(
          ctx,
          await ctx.tenantDb.get<Demand>(
            "procurementDemandLines",
            input.demandId,
          ),
        );
        if (row === null) return refuse("NOT_FOUND");
        if (row.openUnits <= 0 || row.openUnits !== input.expectedOpenUnits)
          return refuse("INSUFFICIENT_QUANTITY", "quantityUnits");
        const units = input.quantityUnits ?? row.openUnits;
        if (!quantity(units)) return refuse("FIELD_INVALID", "quantityUnits");
        if (units > row.openUnits)
          return refuse("INSUFFICIENT_QUANTITY", "quantityUnits");
        const now = Date.now();
        const nextCanceled = row.canceledUnits + units;
        const nextOpen = openUnits({ ...row, canceledUnits: nextCanceled });
        const nextState =
          nextOpen > 0
            ? ("OPEN" as const)
            : row.heldUnits === 0 && row.orderedUnits === 0
              ? ("WITHDRAWN" as const)
              : ("FILLED" as const);
        await ctx.tenantDb.patch("procurementDemandLines", row._id, {
          canceledUnits: nextCanceled,
          openUnits: nextOpen,
          state: nextState,
          withdrawals: [
            ...(row.withdrawals ?? []),
            {
              units,
              reason: reasonText,
              withdrawnByUserId: ctx.tenant.actor._id,
              withdrawnAt: now,
            },
          ],
          updatedAt: now,
        });
        await audit(row._id, [
          "canceledUnits",
          "openUnits",
          "state",
          "withdrawals",
        ]);
        return ok(row._id);
      },
    ),
});
