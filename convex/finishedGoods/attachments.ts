import type { Doc, Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { consumeActionQuota } from "../lib/actionQuota";
import {
  deleteTicketPhoto,
  MAX_PHOTO_BYTES,
  PHOTO_TYPES,
  r2Configured,
} from "../lib/ticketPhotoStorage";
import { CODE } from "../model/authorization/featureRegistry";

export const ATTACHMENT_GRACE_MS = 7 * 86_400_000;
const MAX_THUMB_BYTES = 200 * 1024;

/** A ThumbHash is 5–25 bytes; reject anything else so the placeholder decodes. */
function isThumbhash(value: string) {
  if (value.length > 64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  try {
    const bytes = atob(value).length;
    return bytes >= 5 && bytes <= 25;
  } catch {
    return false;
  }
}
/** Expired rows per state per org per hourly run. */
const CLEANUP_BATCH = 50;
/** Most photo links one `signTicketPhotoUrls` call signs. */
export const MAX_SIGNED_PHOTOS = 50;

const warehouseScope = {
  target: { table: "jobTicketAssets" },
  warehouseId: (args: { warehouseId: Id<"warehouses"> }) => args.warehouseId,
} as const;
/** Uploading a ticket photo is part of saving job scans (`saveJobScans`). */
const uploadScope = {
  ...warehouseScope,
  permissionCode: CODE.scanRecords.create,
} as const;
const warehouse = { warehouseId: v.id("warehouses") };

function isPhoto(contentType: string, size: number) {
  return (
    PHOTO_TYPES.includes(contentType) &&
    Number.isSafeInteger(size) &&
    size >= 1 &&
    size <= MAX_PHOTO_BYTES
  );
}

/** The list thumbnail sits next to its photo, inside the same org prefix. */
function ticketThumbKey(photoKey: string): string {
  return `${photoKey}-thumb`;
}

/**
 * The optional thumbnail fields of an R2 upload. A thumbhash may come alone.
 * A thumbnail is a JPEG of at most 200 KB and comes with its thumbhash.
 */
function thumbnailOf(args: {
  thumbContentType?: string;
  thumbSize?: number;
  thumbhash?: string;
}): { thumbhash?: string; thumbSize?: number } {
  const { thumbContentType, thumbSize, thumbhash } = args;
  if (thumbhash !== undefined && !isThumbhash(thumbhash))
    throw new Error("Unsupported ticket thumbhash");
  if (thumbContentType === undefined && thumbSize === undefined)
    return thumbhash === undefined ? {} : { thumbhash };
  if (
    thumbContentType !== "image/jpeg" ||
    thumbhash === undefined ||
    !Number.isSafeInteger(thumbSize) ||
    thumbSize! < 1 ||
    thumbSize! > MAX_THUMB_BYTES
  )
    throw new Error("Unsupported ticket thumbnail");
  return { thumbhash, thumbSize: thumbSize! };
}

function photoObjects(ctx: TenantFunctionContext) {
  if (!ctx.photos) throw new Error("Photo storage unavailable");
  return ctx.photos;
}

/** Sign a PUT for the photo and optionally a second PUT for its list thumbnail. */
export const beginUpload = mutationWithOrg({
  ...uploadScope,
  args: {
    ...warehouse,
    contentType: v.string(),
    size: v.number(),
    thumbContentType: v.optional(v.string()),
    /** The thumbnail's exact byte length, at most 200 KB. */
    thumbSize: v.optional(v.number()),
    /** Base64 ThumbHash of the photo; may come without a thumbnail. */
    thumbhash: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      status: v.literal("pending"),
      method: v.literal("PUT"),
      assetId: v.id("jobTicketAssets"),
      uploadUrl: v.string(),
      /** Send as the PUT's Content-Type; R2 refuses any other. */
      contentType: v.string(),
      /** A second PUT for the list thumbnail; failing it loses no photo. */
      thumb: v.optional(
        v.object({ uploadUrl: v.string(), contentType: v.string() }),
      ),
    }),
    v.object({ status: v.literal("limited"), retryAt: v.number() }),
  ),
  handler: async (ctx, args) => {
    const { contentType, size } = args;
    if (!isPhoto(contentType, size))
      throw new Error("Unsupported ticket photo");
    const { thumbhash, thumbSize } = thumbnailOf(args);
    const now = Date.now();
    const quota = await consumeActionQuota(
      ctx.tenantDb,
      ctx.tenant.actor._id,
      { key: "finishedGoods.ticketUpload", limit: 100, windowMs: 86400000 },
      now,
    );
    if (!quota.allowed)
      return { status: "limited", retryAt: now + quota.retryAfterMs } as const;
    const photos = photoObjects(ctx);
    const r2Key = photos.newKey();
    const thumbR2Key =
      thumbSize !== undefined ? ticketThumbKey(r2Key) : undefined;
    const assetId = (await ctx.tenantDb.insert("jobTicketAssets", {
      warehouseId: args.warehouseId,
      createdByUserId: ctx.tenant.actor._id,
      state: "PENDING",
      expiresAt: now + ATTACHMENT_GRACE_MS,
      r2Key,
      mimeType: contentType,
      size,
      ...(thumbR2Key === undefined ? {} : { thumbR2Key }),
      ...(thumbhash === undefined ? {} : { thumbhash }),
    })) as Id<"jobTicketAssets">;
    const [uploadUrl, thumbUploadUrl] = await Promise.all([
      photos.signUpload(r2Key, contentType, size),
      thumbR2Key === undefined
        ? undefined
        : photos.signUpload(thumbR2Key, "image/jpeg", thumbSize!),
    ]);
    return {
      status: "pending",
      method: "PUT",
      assetId,
      uploadUrl,
      contentType,
      ...(thumbUploadUrl === undefined
        ? {}
        : {
            thumb: { uploadUrl: thumbUploadUrl, contentType: "image/jpeg" },
          }),
    } as const;
  },
});

/**
 * Bind the uploaded file to the caller's own pending intent. Idempotent, so a
 * client whose first answer was lost retries with the same arguments.
 *
 * R2 binds the type and size at beginUpload. We trust the caller to finish
 * only after a successful PUT, without checking the object exists.
 */
export const finishUpload = mutationWithOrg({
  ...uploadScope,
  args: {
    ...warehouse,
    assetId: v.id("jobTicketAssets"),
  },
  returns: v.union(v.object({ assetId: v.id("jobTicketAssets") }), v.null()),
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
    if (row.state === "PENDING")
      await ctx.tenantDb.patch("jobTicketAssets", row._id, {
        state: "READY",
      });
    else if (row.state !== "READY") return null;
    return { assetId: row._id };
  },
});

/**
 * Fresh signed links for R2-backed ticket photos the caller may read. A
 * mutation, not a query, so links are never served from a query cache after
 * they expire; it writes nothing beyond the wrapper's authorization audit.
 * Assets outside the warehouse, not yet uploaded, or unattached (READY) and
 * uploaded by someone else are omitted. Order follows `assetIds`; duplicates
 * are signed once.
 */
export const signTicketPhotoUrls = mutationWithOrg({
  ...warehouseScope,
  permissionCode: CODE.scanRecords.read,
  args: {
    ...warehouse,
    /** At most MAX_SIGNED_PHOTOS (50). */
    assetIds: v.array(v.id("jobTicketAssets")),
  },
  returns: v.array(
    v.object({
      assetId: v.id("jobTicketAssets"),
      url: v.string(),
      /** The list thumbnail, signed like `url`; its object may be missing. */
      thumbUrl: v.optional(v.string()),
      /** Epoch ms after which `url` stops working. */
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    if (args.assetIds.length > MAX_SIGNED_PHOTOS)
      throw new Error("Too many photo links requested");
    const photos = photoObjects(ctx);
    const signed = await Promise.all(
      [...new Set(args.assetIds)].map(async (assetId) => {
        const row = await ctx.tenantDb.get<Doc<"jobTicketAssets">>(
          "jobTicketAssets",
          assetId,
        );
        if (
          !row ||
          row.warehouseId !== args.warehouseId ||
          // Saved scans are shared in the warehouse; unsaved ones stay private.
          (row.state !== "ATTACHED" &&
            (row.state !== "READY" ||
              row.createdByUserId !== ctx.tenant.actor._id))
        )
          return null;
        const [photo, thumb] = await Promise.all([
          photos.signView(row.r2Key),
          row.thumbR2Key ? photos.signView(row.thumbR2Key) : undefined,
        ]);
        return {
          assetId,
          url: photo.url,
          ...(thumb ? { thumbUrl: thumb.url } : {}),
          expiresAt: photo.expiresAt,
        };
      }),
    );
    return signed.filter((link) => link !== null);
  },
});

const EXPIRING_STATES = ["PENDING", "READY"] as const;

function expiredAssets(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  state: (typeof EXPIRING_STATES)[number],
  now: number,
) {
  return ctx.db
    .query("jobTicketAssets")
    .withIndex("by_orgId_state_expiresAt", (q) =>
      q.eq("orgId", orgId).eq("state", state).lte("expiresAt", now),
    );
}

async function hasExpiredAssets(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  now: number,
) {
  for (const state of EXPIRING_STATES)
    if (await expiredAssets(ctx, orgId, state, now).first()) return true;
  return false;
}

/** Delete one org's expired unattached photos; ATTACHED rows are never eligible. */
export const cleanupExpired = internalMutation({
  args: { orgId: v.id("organizations") },
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    // Keep the keys for retry when the deployment can delete objects again.
    if (!r2Configured()) return { deleted: 0 };
    let deleted = 0;
    for (const state of EXPIRING_STATES) {
      const rows = await expiredAssets(ctx, args.orgId, state, now).take(
        CLEANUP_BATCH,
      );
      for (const row of rows) {
        await ctx.db.delete("jobTicketAssets", row._id);
        await deleteTicketPhoto(ctx, row.r2Key);
        if (row.thumbR2Key) await deleteTicketPhoto(ctx, row.thumbR2Key);
        deleted++;
      }
    }
    return { deleted };
  },
});

/**
 * Hourly: schedule `cleanupExpired` only for orgs with an expired row, found
 * with one index probe per state, so idle orgs cost no mutation.
 */
export const dispatchCleanup = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    // Keys stay for a later run when the deployment cannot delete objects.
    if (!r2Configured()) return null;
    const now = Date.now();
    const page = await ctx.db
      .query("organizations")
      .paginate({ cursor: args.cursor ?? null, numItems: 20 });
    for (const org of page.page) {
      if (!(await hasExpiredAssets(ctx, org._id, now))) continue;
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.attachments.cleanupExpired,
        { orgId: org._id },
      );
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        1000,
        internal.finishedGoods.attachments.dispatchCleanup,
        { cursor: page.continueCursor },
      );
    return null;
  },
});
