/**
 * The write path every record under a customer shares (requirements, sites,
 * contacts, documents, notes, problems, containers): replay, the customer
 * and version checks, an audit row and the idempotency receipt.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  appendDomainAudit,
  createMasterDataRow,
  replayTenantWriteIfPresent,
  updateMasterDataRow,
  type UniquenessCheck,
} from "../lib/masterDataStore";
import type { TenantOwnedDocument } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { CODE } from "../model/authorization/featureRegistry";
import type { Result } from "../model/result";

export type ChildTable =
  | "customerRequirements"
  | "customerSites"
  | "customerContacts"
  | "customerDocuments"
  | "customerNotes"
  | "customerComplaints"
  | "customerContainers";
type Versioned = TenantOwnedDocument & {
  readonly _id: string;
  readonly customerId?: Id<"customers">;
  readonly version?: number;
};
export type FieldFailure = { readonly code: string; readonly field?: string };

export const readCustomerRecords = {
  permissionCode: CODE.customers.read,
  target: { table: "customers" },
} as const;
export const editCustomerRecords = {
  permissionCode: CODE.customers.update,
  target: {
    table: "customers",
    id: ({ customerId }: { customerId: string }) => customerId,
  },
} as const;
export const customerArgs = { customerId: v.id("customers") };
/** Reads take any text: a stale link is a missing customer, not an error. */
export const customerReadArgs = { customerId: v.string() };
export const childWriteArgs = {
  ...customerArgs,
  requestId: v.string(),
  /** The version the editor started from; 0 for a new record. */
  expectedVersion: v.number(),
};

export const childOutcome = v.union(
  v.object({
    ok: v.literal(true),
    documentId: v.string(),
    replayed: v.boolean(),
  }),
  v.object({
    ok: v.literal(false),
    code: v.string(),
    field: v.optional(v.string()),
  }),
);
export const childFailure = ({ code, field }: FieldFailure) => ({
  ok: false as const,
  code,
  ...(field === undefined ? {} : { field }),
});

/** Values that identify a person or are the customer's own words stay out of the audit. */
const REDACTED: Partial<Record<ChildTable, readonly string[]>> = {
  customerContacts: ["name", "position", "phone", "email"],
  customerSites: ["line", "subdistrict", "district", "province", "postcode"],
  customerNotes: ["text"],
  customerComplaints: ["words", "done"],
};

export async function writeCustomerChild<Row extends Versioned>(
  ctx: TenantFunctionContext,
  args: {
    readonly requestId: string;
    readonly customerId: Id<"customers">;
    readonly expectedVersion: number;
  },
  {
    table,
    operation,
    documentId,
    current,
    uniqueness,
    evenArchived = false,
    moves = false,
    refusal,
    fields,
    after,
  }: {
    readonly table: ChildTable;
    readonly operation: string;
    /** An existing record by ID. */
    readonly documentId?: string | undefined;
    /** Finds the record when the customer has at most one. */
    readonly current?: () => Promise<Row | null>;
    readonly uniqueness?: (
      fields: Record<string, unknown>,
    ) => readonly UniquenessCheck[];
    /** Work that was open when the customer was archived can still be ended. */
    readonly evenArchived?: boolean;
    /** The record may come from another customer, and is this one's now. */
    readonly moves?: boolean;
    /** Said before the version is looked at, as no newer one makes it right. */
    readonly refusal?: (before: Row) => string | undefined;
    readonly fields: (
      before: Row | null,
      now: number,
    ) => Promise<Result<Record<string, unknown>, FieldFailure>>;
    /** Derived copies, in the same transaction and at the same time. */
    readonly after?: (documentId: string, now: number) => Promise<void>;
  },
) {
  const context = {
    ...writeContextOf(ctx, { table, operation, requestId: args.requestId }),
    redactedAuditFields: REDACTED[table] ?? [],
  };
  const replay = await replayTenantWriteIfPresent({
    ...context,
    fingerprint: args,
  });
  if (!replay.ok) return childFailure({ code: replay.error.code });
  if (replay.value)
    return {
      ok: true as const,
      documentId: replay.value.documentId,
      replayed: true,
    };

  const customer = await ctx.tenantDb.get<Doc<"customers">>(
    "customers",
    args.customerId,
  );
  if (!customer) return childFailure({ code: "NOT_FOUND" });
  if (customer.status === "ARCHIVED" && !evenArchived)
    return childFailure({ code: "CUSTOMER_ARCHIVED" });
  const before =
    documentId === undefined
      ? ((await current?.()) ?? null)
      : await ctx.tenantDb.get<Row>(table, documentId);
  if (
    documentId !== undefined &&
    (moves ? before === null : before?.customerId !== args.customerId)
  )
    return childFailure({ code: "NOT_FOUND" });
  const refused = before && refusal?.(before);
  if (refused) return childFailure({ code: refused });
  if ((before?.version ?? 0) !== args.expectedVersion)
    return childFailure({ code: "VERSION_CONFLICT" });

  const next = await fields(before, context.now);
  if (!next.ok) return childFailure(next.error);
  const checks = uniqueness?.(next.value) ?? [];
  const stamps = {
    version: args.expectedVersion + 1,
    updatedAt: context.now,
    updatedByUserId: context.actorUserId,
  };
  const write = before
    ? await updateMasterDataRow({
        ...context,
        documentId: before._id,
        fingerprint: args,
        uniqueness: checks,
        patch: {
          ...next.value,
          ...(moves ? { customerId: args.customerId } : {}),
          ...stamps,
        },
      })
    : await createMasterDataRow({
        ...context,
        fingerprint: args,
        uniqueness: checks,
        document: {
          customerId: args.customerId,
          ...Object.fromEntries(
            Object.entries(next.value).filter(
              ([, value]) => value !== undefined,
            ),
          ),
          createdAt: context.now,
          createdByUserId: context.actorUserId,
          ...(table === "customerNotes" ? {} : stamps),
        },
      });
  if (!write.ok)
    return childFailure({
      code: write.error.code,
      ...("field" in write.error && write.error.field
        ? { field: write.error.field }
        : {}),
    });
  // The customer's own history names the change too, so it is one read. Notes
  // are listed there as themselves.
  if (table !== "customerNotes")
    await appendDomainAudit(context, {
      entityTable: "customers",
      entityId: args.customerId,
      changes: [{ field: table, to: write.value.documentId }],
    });
  await after?.(write.value.documentId, context.now);
  return { ok: true as const, ...write.value };
}

/** The same read, made once per key within one request. */
export function readOnce<Key extends string, Value>(
  read: (key: Key) => Promise<Value>,
) {
  const values = new Map<Key, Promise<Value>>();
  return (key: Key) => {
    let value = values.get(key);
    if (!value) values.set(key, (value = read(key)));
    return value;
  };
}

/** Members' names, each read once. */
export const memberNames = (ctx: TenantFunctionContext) =>
  readOnce((userId: string) => ctx.members.displayName(userId));
