/**
 * Opt-in, server-side resumable Job Scan drafts (UX-014).
 *
 * - Disabled until the tenant has an approved retention
 *   (`settings.jobScanDraftRetentionMinutes`); there is no default.
 * - One draft per org, warehouse and actor. Text only: photos, previews, AI
 *   output, attachments and request IDs never enter a draft. A photo ticket
 *   is restored with `needsPhoto` so the operator reselects it.
 * - Optimistic `version` concurrency: a second tab cannot silently overwrite.
 * - `saveJobScans { clearDraft: true }` removes it in the save transaction, so
 *   a saved group never reappears.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { writeOutcomeValidator, written } from "../lib/writeEnvelope";
import { MAX_JOB_SCAN_ITEMS } from "../model/finishedGoods/jobScans";
import { failure } from "./commands";

const MANAGE = "masterData.storageLayout.manage";
const TABLE = "jobScanDrafts";
/** Operator-approved bounds; anything else leaves drafts disabled. */
export const JOB_SCAN_DRAFT_RETENTION_BOUNDS = { min: 5, max: 7 * 24 * 60 };
const MAX_VALUE = 500;
const MAX_LOCATION = 2000;
const FIELDS = new Set([
  "factoryOrder",
  "productBarcodeText",
  "partName",
  "customer",
  "deliveryDate",
  "manufacturingDate",
  "quantity",
  "factoryQuantity",
  "customerQuantity",
]);

const draftTicket = v.object({
  key: v.string(),
  source: v.union(v.literal("AI"), v.literal("BARCODE"), v.literal("MANUAL")),
  storageFormat: v.optional(
    v.union(v.literal("PALLET"), v.literal("BOX"), v.literal("OTHER")),
  ),
  values: v.record(v.string(), v.string()),
  needsPhoto: v.optional(v.literal(true)),
});

export function draftRetentionMinutes(settings: {
  readonly jobScanDraftRetentionMinutes?: number | undefined;
}): number | null {
  const minutes = settings.jobScanDraftRetentionMinutes;
  return minutes !== undefined &&
    Number.isSafeInteger(minutes) &&
    minutes >= JOB_SCAN_DRAFT_RETENTION_BOUNDS.min &&
    minutes <= JOB_SCAN_DRAFT_RETENTION_BOUNDS.max
    ? minutes
    : null;
}

function retention(ctx: TenantFunctionContext) {
  return draftRetentionMinutes(ctx.tenant.organization.settings);
}

export async function actorDraft(
  ctx: TenantFunctionContext,
  warehouseId: string,
) {
  return ctx.tenantDb
    .byIndex<Doc<"jobScanDrafts">>(TABLE, "by_orgId_warehouseId_actorUserId", [
      { field: "warehouseId", value: warehouseId },
      { field: "actorUserId", value: ctx.tenant.actor._id },
    ])
    .unique();
}

/** The caller's own unexpired draft for this warehouse, when enabled. */
export const readJobScanDraft = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.any(),
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    if (retention(ctx) === null) return { enabled: false as const };
    const draft = await actorDraft(ctx, args.warehouseId);
    const live = draft && draft.expiresAt > Date.now() ? draft : null;
    return {
      enabled: true as const,
      draft: live
        ? {
            version: live.version,
            location: live.location,
            tickets: live.tickets,
            updatedAt: live.updatedAt,
            expiresAt: live.expiresAt,
          }
        : null,
    };
  },
});

/** Write the whole draft at the version the tab last read (0 = none). */
export const writeJobScanDraft = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    expectedVersion: v.number(),
    location: v.optional(v.string()),
    tickets: v.array(draftTicket),
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const minutes = retention(ctx);
    if (minutes === null) return failure("DRAFTS_DISABLED");
    if (args.tickets.length > MAX_JOB_SCAN_ITEMS)
      return failure("SCAN_GROUP_SIZE_INVALID");
    if ((args.location?.length ?? 0) > MAX_LOCATION)
      return failure("FIELD_TOO_LONG", "location");
    for (const ticket of args.tickets) {
      if (!ticket.key || ticket.key.length > 100)
        return failure("FIELD_INVALID", "key");
      for (const [field, value] of Object.entries(ticket.values))
        if (!FIELDS.has(field) || value.length > MAX_VALUE)
          return failure("FIELD_INVALID", field);
    }
    const existing = await actorDraft(ctx, args.warehouseId);
    const current =
      existing && existing.expiresAt > Date.now() ? existing.version : 0;
    if (args.expectedVersion !== current) return failure("STALE_REVISION");
    const now = Date.now();
    const fields = {
      warehouseId: args.warehouseId,
      actorUserId: ctx.tenant.actor._id,
      version: current + 1,
      draftFormat: 1 as const,
      location: args.location,
      tickets: args.tickets,
      updatedAt: now,
      expiresAt: now + minutes * 60_000,
    };
    let id: string;
    if (existing) {
      await ctx.tenantDb.replace(TABLE, existing._id, fields);
      id = existing._id;
    } else id = await ctx.tenantDb.insert(TABLE, fields);
    return written({ documentId: id, replayed: false });
  },
});

/** Discard the caller's own draft for this warehouse. */
export const discardJobScanDraft = mutationWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.null(),
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const existing = await actorDraft(ctx, args.warehouseId);
    if (existing) await ctx.tenantDb.delete(TABLE, existing._id);
    return null;
  },
});

/**
 * Operator-only: record the tenant's approved draft retention. `undefined`
 * disables drafts; existing drafts then expire through temporary retention.
 */
export const setJobScanDraftRetention = internalMutation({
  args: {
    orgId: v.id("organizations"),
    minutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const organization = await ctx.db.get(args.orgId);
    if (!organization) throw new Error("Organization not found");
    if (
      args.minutes !== undefined &&
      draftRetentionMinutes({ jobScanDraftRetentionMinutes: args.minutes }) ===
        null
    )
      throw new Error("Retention outside the approved bounds");
    const { jobScanDraftRetentionMinutes: _previous, ...settings } =
      organization.settings;
    await ctx.db.patch(args.orgId, {
      settings:
        args.minutes === undefined
          ? settings
          : { ...settings, jobScanDraftRetentionMinutes: args.minutes },
    });
    return null;
  },
});
