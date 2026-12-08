import type { Doc, Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { internal } from "../_generated/api";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { consumeActionQuota } from "../lib/actionQuota";
import { isJobTicketFileReferenced } from "../lib/tenantMutationPorts";

export const ATTACHMENT_GRACE_MS = 7 * 86_400_000;
const MAX_PHOTO_BYTES = 16 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** Expired rows per state per org per hourly run. */
const CLEANUP_BATCH = 50;
const ORPHAN_GRACE_MS = 86_400_000;
const ORPHAN_BATCH = 50;

const uploadScope = {
  permissionCode: "masterData.storageLayout.manage",
  target: { table: "jobTicketAssets" },
  warehouseId: (args: { warehouseId: Id<"warehouses"> }) => args.warehouseId,
} as const;
const warehouse = { warehouseId: v.id("warehouses") };

function fileStorage(ctx: TenantFunctionContext) {
  if (!ctx.files) throw new Error("File storage unavailable");
  return ctx.files;
}

/** Open an upload intent and a short-lived Convex Storage upload URL for it. */
export const beginUpload = mutationWithOrg({
  ...uploadScope,
  args: warehouse,
  returns: v.union(
    v.object({
      status: v.literal("pending"),
      assetId: v.id("jobTicketAssets"),
      uploadUrl: v.string(),
    }),
    v.object({ status: v.literal("limited"), retryAt: v.number() }),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const quota = await consumeActionQuota(
      ctx.tenantDb,
      ctx.tenant.actor._id,
      { key: "finishedGoods.ticketUpload", limit: 100, windowMs: 86400000 },
      now,
    );
    if (!quota.allowed)
      return { status: "limited", retryAt: now + quota.retryAfterMs } as const;
    const assetId = (await ctx.tenantDb.insert("jobTicketAssets", {
      warehouseId: args.warehouseId,
      createdByUserId: ctx.tenant.actor._id,
      state: "PENDING",
      expiresAt: now + ATTACHMENT_GRACE_MS,
    })) as Id<"jobTicketAssets">;
    const uploadUrl = await fileStorage(ctx).generateUploadUrl();
    return { status: "pending", assetId, uploadUrl } as const;
  },
});

/**
 * Bind the uploaded file to the caller's own pending intent. Idempotent, so a
 * client whose first answer was lost retries with the same storage ID.
 * Storage IDs are global: only a file created after the intent opened is
 * accepted, and an unusable file is deleted rather than kept.
 */
export const finishUpload = mutationWithOrg({
  ...uploadScope,
  args: {
    ...warehouse,
    assetId: v.id("jobTicketAssets"),
    storageId: v.id("_storage"),
  },
  returns: v.union(
    v.object({ assetId: v.id("jobTicketAssets"), url: v.string() }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const row = await ctx.tenantDb.get<Doc<"jobTicketAssets">>(
      "jobTicketAssets",
      args.assetId,
    );
    if (
      !row ||
      row.warehouseId !== args.warehouseId ||
      row.createdByUserId !== ctx.tenant.actor._id ||
      row.expiresAt <= Date.now()
    )
      return null;
    if (row.storageId !== undefined)
      return row.storageId === args.storageId &&
        row.state === "READY" &&
        row.url
        ? { assetId: row._id, url: row.url }
        : null;
    if (row.state !== "PENDING") return null;

    const files = fileStorage(ctx);
    if (await files.isJobTicketFileReferenced(args.storageId)) return null;
    const file = await files.metadata(args.storageId);
    if (!file || file._creationTime < row._creationTime) return null;
    const url = await files.getUrl(args.storageId);
    if (
      !url ||
      !PHOTO_TYPES.includes(file.contentType ?? "") ||
      !Number.isSafeInteger(file.size) ||
      file.size < 1 ||
      file.size > MAX_PHOTO_BYTES
    ) {
      await files.delete(args.storageId);
      return null;
    }
    await ctx.tenantDb.patch("jobTicketAssets", row._id, {
      state: "READY",
      storageId: args.storageId,
      url,
      size: file.size,
      mimeType: file.contentType,
    });
    return { assetId: row._id, url };
  },
});

/** Delete one org's expired unattached photos; ATTACHED rows are never eligible. */
export const cleanupExpired = internalMutation({
  args: { orgId: v.id("organizations") },
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    let deleted = 0;
    for (const state of ["PENDING", "READY"] as const) {
      const rows = await ctx.db
        .query("jobTicketAssets")
        .withIndex("by_orgId_state_expiresAt", (q) =>
          q.eq("orgId", args.orgId).eq("state", state).lte("expiresAt", now),
        )
        .take(CLEANUP_BATCH);
      for (const row of rows) {
        await ctx.db.delete(row._id);
        if (
          row.storageId &&
          !(await isJobTicketFileReferenced(ctx.db, row.storageId)) &&
          (await ctx.db.system.get("_storage", row.storageId))
        )
          await ctx.storage.delete(row.storageId);
        deleted++;
      }
    }
    return { deleted };
  },
});

/** Scan one page per hourly run. Pin the cutoff until the cursor reaches it. */
export const sweepOrphanFiles = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const sweep = await ctx.db.query("jobTicketStorageSweep").unique();
    const cutoff = sweep?.cutoff ?? Date.now() - ORPHAN_GRACE_MS;
    // Only job-ticket photos use this deployment's file storage.
    const page = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .paginate({ cursor: sweep?.cursor ?? null, numItems: ORPHAN_BATCH });
    for (const file of page.page) {
      if (!(await isJobTicketFileReferenced(ctx.db, file._id))) {
        await ctx.storage.delete(file._id);
      }
    }
    if (page.isDone) {
      if (sweep) await ctx.db.delete(sweep._id);
    } else {
      const progress = { cutoff, cursor: page.continueCursor };
      if (sweep) await ctx.db.patch(sweep._id, progress);
      else await ctx.db.insert("jobTicketStorageSweep", progress);
    }
    return null;
  },
});

export const dispatchCleanup = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    if (args.cursor === undefined)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.attachments.sweepOrphanFiles,
        {},
      );
    const page = await ctx.db
      .query("organizations")
      .paginate({ cursor: args.cursor ?? null, numItems: 20 });
    for (const org of page.page)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.attachments.cleanupExpired,
        { orgId: org._id },
      );
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        1000,
        internal.finishedGoods.attachments.dispatchCleanup,
        { cursor: page.continueCursor },
      );
    return null;
  },
});
