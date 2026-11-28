/**
 * Opt-in, server-side resumable Job Scan drafts (UX-014).
 *
 * - Disabled until the tenant has an approved retention
 *   (`settings.jobScanDraftRetentionMinutes`); there is no default.
 * - One draft per org, warehouse and actor. Text only: photos, previews, AI
 *   output, attachments and request IDs never enter a draft. A photo ticket
 *   is restored with `needsPhoto` so the operator reselects it.
 * - Optimistic `version` concurrency: a second tab cannot silently overwrite.
 * - A fenced save consumes the draft generation in its transaction: the draft
 *   is retired and the generation can never be saved again (its receipt
 *   answers DRAFT_ALREADY_SAVED), so a saved group never reappears.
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

/** A generation is an opaque random token; anything else fails closed. */
export const validGeneration = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Za-z0-9-]{16,100}$/.test(value);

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

/** Retired generations remembered per actor and warehouse. */
const RETIRED_GENERATIONS = 50;

/**
 * The readable draft. Tombstones, expired rows and legacy rows without a
 * generation are unavailable (a legacy row expires through retention).
 */
export function liveDraft(row: Doc<"jobScanDrafts"> | null) {
  return row && !row.retired && row.generation && row.expiresAt > Date.now()
    ? row
    : null;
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
    const live = liveDraft(draft);
    return {
      enabled: true as const,
      draft: live
        ? {
            version: live.version,
            // Absent on legacy rows: such a draft can be discarded only by
            // writing a fresh generation over it after it expires.
            ...(live.generation ? { generation: live.generation } : {}),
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
    /** The writing tab's random token, so its own later clear is recognized. */
    tabId: v.optional(v.string()),
    /**
     * Required: the draft's generation. A create (expectedVersion 0) mints
     * it; an update must present the stored one. Optional only for argument
     * compatibility: a write without it is refused.
     */
    generation: v.optional(v.string()),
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
    if ((args.tabId?.length ?? 0) > 100)
      return failure("FIELD_INVALID", "tabId");
    if ((args.location?.length ?? 0) > MAX_LOCATION)
      return failure("FIELD_TOO_LONG", "location");
    for (const ticket of args.tickets) {
      if (!ticket.key || ticket.key.length > 100)
        return failure("FIELD_INVALID", "key");
      for (const [field, value] of Object.entries(ticket.values))
        if (!FIELDS.has(field) || value.length > MAX_VALUE)
          return failure("FIELD_INVALID", field);
    }
    if (!validGeneration(args.generation))
      return failure("FIELD_INVALID", "generation");
    const existing = await actorDraft(ctx, args.warehouseId);
    const live = liveDraft(existing);
    const current = live ? live.version : 0;
    // A generation that was discarded, saved or expired is never reused: a
    // late or replayed initial write of a discarded group cannot resurrect it.
    const retired = [
      ...(existing?.retiredGenerations ?? []),
      ...(existing && !live && existing.generation
        ? [existing.generation]
        : []),
    ];
    if (!live && retired.includes(args.generation))
      return failure("STALE_REVISION");
    if (args.expectedVersion !== current) return failure("STALE_REVISION");
    // An update continues the same generation; a create starts a new one.
    if (live && live.generation !== args.generation)
      return failure("STALE_REVISION");
    const now = Date.now();
    const fields = {
      warehouseId: args.warehouseId,
      actorUserId: ctx.tenant.actor._id,
      version: current + 1,
      draftFormat: 1 as const,
      writerTabId: args.tabId,
      generation: args.generation,
      ...(retired.length
        ? {
            retiredGenerations: [...new Set(retired)].slice(
              -RETIRED_GENERATIONS,
            ),
          }
        : {}),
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

/**
 * Delete the caller's own draft only at the exact version this tab observed.
 * A draft another tab advanced (or one this tab never saw) is never removed.
 */
export async function deleteDraftAt(
  ctx: TenantFunctionContext,
  warehouseId: string,
  fence: {
    readonly generation: string | undefined;
    readonly expectedVersion: number;
    readonly tabId?: string | undefined;
  },
) {
  // Unfenced (older) calls delete nothing.
  if (!validGeneration(fence.generation)) return "STALE" as const;
  const row = await actorDraft(ctx, warehouseId);
  const existing = liveDraft(row);
  if (!existing) return "ABSENT" as const;
  // A recreated draft has another generation: an old fence never matches it.
  if (existing.generation !== fence.generation) return "STALE" as const;
  // Within the generation: the exact observed version, or a revision this
  // same tab wrote (one client's mutations apply in order, so its own
  // pending first write or autosave lands first). Another tab's revision
  // is never removed.
  const own = fence.tabId !== undefined && existing.writerTabId === fence.tabId;
  if (existing.version !== fence.expectedVersion && !own)
    return "STALE" as const;
  await retire(ctx, existing);
  return "DELETED" as const;
}

/**
 * A committed save consumes its draft generation: the caller's live draft of
 * that generation is retired at any version (every tab holding it holds the
 * saved group), so it is never offered, continued or saved again.
 */
export async function consumeDraftGeneration(
  ctx: TenantFunctionContext,
  warehouseId: string,
  generation: string,
) {
  const existing = liveDraft(await actorDraft(ctx, warehouseId));
  if (existing?.generation === generation) await retire(ctx, existing);
}

/** Keep a text-free tombstone until retention expiry instead of deleting. */
async function retire(
  ctx: TenantFunctionContext,
  existing: Doc<"jobScanDrafts">,
) {
  const minutes = draftRetentionMinutes(ctx.tenant.organization.settings);
  await ctx.tenantDb.patch(TABLE, existing._id, {
    retired: true,
    tickets: [],
    location: undefined,
    retiredGenerations: [
      ...new Set([
        ...(existing.retiredGenerations ?? []),
        existing.generation!,
      ]),
    ].slice(-RETIRED_GENERATIONS),
    updatedAt: Date.now(),
    expiresAt: Math.max(
      existing.expiresAt,
      Date.now() + (minutes ?? JOB_SCAN_DRAFT_RETENTION_BOUNDS.min) * 60_000,
    ),
  });
}

/** Fenced discard: deletes the caller's draft only at the observed version. */
export const discardJobScanDraftAt = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    expectedVersion: v.number(),
    tabId: v.optional(v.string()),
    /** Required; a call without it deletes nothing (STALE_REVISION). */
    generation: v.optional(v.string()),
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const result = await deleteDraftAt(ctx, args.warehouseId, {
      generation: args.generation,
      expectedVersion: args.expectedVersion,
      tabId: args.tabId,
    });
    if (result === "STALE") return failure("STALE_REVISION");
    // Absent is success: an earlier discard (or save) already removed it.
    return written({ documentId: args.warehouseId, replayed: false });
  },
});

/**
 * Superseded unfenced discard (never released). Kept for argument/result
 * compatibility only: it carries no generation, so it never deletes.
 */
export const discardJobScanDraft = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    expectedVersion: v.optional(v.number()),
  },
  returns: v.null(),
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async () => null,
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
