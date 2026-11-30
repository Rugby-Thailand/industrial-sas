import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { fingerprintArguments } from "../lib/idempotency";
import { grantedPermissionsForMembership } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { PROCUREMENT_PERMISSION } from "../model/authorization/navigationPermissions";
import { reservationAfter, unreserve } from "../model/procurement/autoRelease";
import {
  needsAttention,
  nextAction,
  type DeliveryPatch,
} from "../model/procurement/dispatch";
import { ok, type Result } from "../model/result";
import type { SupplierOrderDocument } from "./dispatchTransport";
import { orderAccess } from "./destinations";
import { ledgerTotals, loadLedger, writeLedger } from "./releasePolicy";
import { refuse, type nameReader, type Refusal } from "./shared";
import {
  deliveryAction,
  deliveryState,
  orderTerms,
  sendChannel,
  statusOutcome,
} from "./schema";

/*
 * Dispatch rows shared by the order commands (manual send, revise, cancel)
 * and the dispatch commands and worker. Kept apart from both so neither
 * imports the other.
 */

export type Dispatch = Doc<"procurementDispatches">;
type Order = Doc<"procurementOrders">;
type Revision = Doc<"procurementOrderRevisions">;
type Supplier = Doc<"procurementSuppliers">;
/** Only the tenant-scoped database: worker settlement has no session. */
export type Store = Pick<TenantFunctionContext, "tenantDb">;

export const loadDispatch = (store: Store, orderId: string, revision: number) =>
  store.tenantDb
    .byIndex<Dispatch>("procurementDispatches", "by_orgId_orderId_revision", [
      { field: "orderId", value: orderId },
      { field: "revision", value: revision },
    ])
    .unique();

/** Keep recently settled exceptions visible while their confirmation closes. */
export const orderDispatches = (store: Store, orderId: string, limit = 20) =>
  store.tenantDb
    .byIndex<Dispatch>("procurementDispatches", "by_orgId_orderId_updatedAt", [
      { field: "orderId", value: orderId },
    ])
    .take(limit, "desc");

/** Keep active exceptions reachable even when they fall outside recent history. */
export const openOrderDispatches = (store: Store, orderId: string) =>
  store.tenantDb
    .byIndex<Dispatch>("procurementDispatches", "by_orgId_orderId_attention", [
      { field: "orderId", value: orderId },
      { field: "attention", value: "OPEN" },
    ])
    .take(50);

type RecoveryContext = Pick<
  TenantFunctionContext,
  "tenantDb" | "members" | "tenant"
>;

/**
 * Only the assigned releaser, or a releaser recovering an orphaned send,
 * and only for an order whose destination they reach.
 */
export function canRecoverDispatch(ctx: RecoveryContext) {
  const eligibility = new Map<string, Promise<boolean>>();
  const reachOrder = orderAccess(ctx);
  return async (row: Dispatch) => {
    if (!(await reachOrder(row.orderId))) return false;
    if (row.ownerUserId === ctx.tenant.actor._id) return true;
    if (row.attention !== "OPEN") return false;
    let eligible = eligibility.get(row.ownerUserId);
    if (eligible === undefined) {
      eligible = (async () => {
        const member = await ctx.members.get(row.ownerUserId);
        if (!member?.active) return false;
        const grants = await grantedPermissionsForMembership(
          ctx.tenantDb,
          member.membershipId,
          [PROCUREMENT_PERMISSION.orderRelease],
        );
        return grants.length > 0;
      })();
      eligibility.set(row.ownerUserId, eligible);
    }
    return !(await eligible);
  };
}

/**
 * Settle an automatic send's daily-limit reservation with its transition:
 * kept on acceptance, held while the outcome is unknown, and returned to
 * the day on a known failure or a settled cancellation.
 */
async function settleReservation(store: Store, row: Dispatch, next: Dispatch) {
  const automatic = row.automatic;
  if (automatic?.reservation !== "HELD") return {};
  const after = reservationAfter("HELD", next);
  if (after === "HELD") return {};
  if (after === "RELEASED") {
    const key = { day: automatic.day, currency: automatic.currency };
    const ledger = await loadLedger(store, key.day, key.currency);
    if (ledger !== null)
      await writeLedger(
        store,
        ledger,
        key,
        unreserve(ledgerTotals(ledger), automatic.amountMinor),
      );
  }
  return { automatic: { ...automatic, reservation: after } };
}

/**
 * Apply a transition: every write bumps the version a claim settles against
 * and recomputes whether the owner must act.
 */
export async function writeDispatch(
  store: Store,
  row: Dispatch,
  patch: DeliveryPatch &
    Partial<
      Pick<
        Dispatch,
        | "ownerUserId"
        | "releasedByUserId"
        | "method"
        | "channel"
        | "recipient"
        | "acknowledged"
      >
    >,
  now = Date.now(),
) {
  const next = { ...row, ...patch } as Dispatch;
  const reservation = await settleReservation(store, row, next);
  await store.tenantDb.patch("procurementDispatches", row._id, {
    ...patch,
    ...reservation,
    version: row.version + 1,
    attention: needsAttention(next) ? ("OPEN" as const) : ("NONE" as const),
    updatedAt: now,
  });
}

/** The supplier contact a provider send may use: active and verified. */
export function verifiedRecipient(
  supplier: Supplier | null,
): Result<string, Refusal> {
  if (supplier === null || supplier.status !== "ACTIVE")
    return refuse("SUPPLIER_UNAVAILABLE");
  const email = supplier.contactEmail;
  const verified = supplier.contactVerification?.email;
  if (email === undefined || verified === undefined || verified !== email)
    return refuse("RECIPIENT_UNVERIFIED");
  return ok(email);
}

/** The frozen supplier-facing copy of a revision, without PR references. */
export function supplierDocument(
  order: Pick<Order, "number">,
  revision: Revision,
): SupplierOrderDocument {
  return {
    number: order.number,
    revision: revision.revision,
    supplier: revision.supplier,
    currency: revision.currency,
    destination: revision.destination,
    terms: revision.terms,
    lines: revision.lines.map((line) => ({
      lineKey: line.lineKey,
      description: line.description,
      unit: line.unit,
      quantityUnits: line.quantityUnits,
      quantityScale: line.quantityScale,
      unitPriceMinor: line.unitPriceMinor,
      discountBasisPoints: line.discountBasisPoints,
      taxRateBasisPoints: line.taxRateBasisPoints,
      amountMinor: line.amountMinor,
    })),
    subtotalMinor: revision.subtotalMinor,
    taxMinor: revision.taxMinor,
    totalMinor: revision.totalMinor,
  };
}

/** The claim hands the worker exactly this document. */
export const supplierDocumentValidator = v.object({
  number: v.string(),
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
      quantityUnits: v.number(),
      quantityScale: v.number(),
      unitPriceMinor: v.number(),
      discountBasisPoints: v.number(),
      taxRateBasisPoints: v.number(),
      amountMinor: v.number(),
    }),
  ),
  subtotalMinor: v.number(),
  taxMinor: v.number(),
  totalMinor: v.number(),
});

export async function snapshotDigest(document: SupplierOrderDocument) {
  const digest = await fingerprintArguments(document);
  if (!digest.ok) throw new Error("Unreadable supplier-facing revision");
  return digest.value;
}

/* Projection ------------------------------------------------------------ */

const person = v.object({ userId: v.string(), name: v.string() });

export const deliveryView = v.object({
  dispatchId: v.string(),
  revision: v.number(),
  method: v.union(v.literal("PROVIDER"), v.literal("MANUAL")),
  channel: sendChannel,
  recipient: v.string(),
  state: deliveryState,
  nextAction: deliveryAction,
  uncertain: v.boolean(),
  version: v.number(),
  failureCode: v.optional(v.string()),
  conflict: v.optional(v.literal("ACCEPTED_AFTER_CANCEL")),
  acceptedAt: v.optional(v.number()),
  attempts: v.array(
    v.object({
      number: v.number(),
      startedAt: v.number(),
      recipient: v.string(),
      outcome: v.optional(
        v.union(
          v.literal("ACCEPTED"),
          v.literal("FAILED"),
          v.literal("UNKNOWN"),
        ),
      ),
      code: v.optional(v.string()),
      settledAt: v.optional(v.number()),
    }),
  ),
  checking: v.boolean(),
  lastCheck: v.optional(v.object({ at: v.number(), outcome: statusOutcome })),
  acknowledged: v.optional(
    v.object({ at: v.number(), by: person, note: v.string() }),
  ),
  owner: person,
  ownedByViewer: v.boolean(),
  recoverableByViewer: v.optional(v.boolean()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export async function describeDelivery(
  names: ReturnType<typeof nameReader>,
  row: Dispatch,
  viewerUserId: string,
  recoverableByViewer: boolean,
  now = Date.now(),
) {
  const who = async (userId: string) => ({ userId, name: await names(userId) });
  return {
    dispatchId: row._id,
    revision: row.revision,
    method: row.method,
    channel: row.channel,
    recipient: row.recipient,
    state: row.state,
    nextAction: nextAction(row),
    uncertain: row.uncertain,
    version: row.version,
    ...(row.failureCode === undefined ? {} : { failureCode: row.failureCode }),
    ...(row.conflict === undefined ? {} : { conflict: row.conflict }),
    ...(row.accepted === undefined ? {} : { acceptedAt: row.accepted.at }),
    attempts: row.attempts.map(
      ({
        leaseId: _lease,
        claimVersion: _version,
        workerReported: _reported,
        providerMessageId: _message,
        ...attempt
      }) => attempt,
    ),
    checking: row.check !== undefined && row.check.expiresAt > now,
    ...(row.lastCheck === undefined ? {} : { lastCheck: row.lastCheck }),
    ...(row.acknowledged === undefined
      ? {}
      : {
          acknowledged: {
            at: row.acknowledged.at,
            by: await who(row.acknowledged.byUserId),
            note: row.acknowledged.note,
          },
        }),
    owner: await who(row.ownerUserId),
    ownedByViewer: row.ownerUserId === viewerUserId,
    ...(recoverableByViewer ? { recoverableByViewer } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
