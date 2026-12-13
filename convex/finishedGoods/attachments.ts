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
import {
  deleteTicketPhoto,
  jobPhotoStorage,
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
const ORPHAN_GRACE_MS = 86_400_000;
const ORPHAN_BATCH = 50;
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

function fileStorage(ctx: TenantFunctionContext) {
  if (!ctx.files) throw new Error("File storage unavailable");
  return ctx.files;
}

function isPhoto(
  contentType: string | undefined,
  size: number | undefined,
): size is number {
  return (
    PHOTO_TYPES.includes(contentType ?? "") &&
    Number.isSafeInteger(size) &&
    size! >= 1 &&
    size! <= MAX_PHOTO_BYTES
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

/**
 * Open an upload intent. With `JOB_PHOTO_STORAGE=convex` (default) the browser
 * POSTs the file to a Convex Storage upload URL. With `r2` it PUTs exactly
 * `contentType` and `size` bytes to a presigned R2 URL, and, when the
 * thumbnail fields come too, a JPEG list thumbnail to a second one.
 */
export const beginUpload = mutationWithOrg({
  ...uploadScope,
  args: {
    ...warehouse,
    /** Required for R2: one of image/jpeg, image/png, image/webp. */
    contentType: v.optional(v.string()),
    /** Required for R2: the exact byte length the browser will PUT. */
    size: v.optional(v.number()),
    /** R2 only, optional: `image/jpeg`, with thumbSize and thumbhash. */
    thumbContentType: v.optional(v.string()),
    /** The thumbnail's exact byte length, at most 200 KB. */
    thumbSize: v.optional(v.number()),
    /** Base64 ThumbHash of the photo; may come without a thumbnail. */
    thumbhash: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      status: v.literal("pending"),
      method: v.literal("POST"),
      assetId: v.id("jobTicketAssets"),
      uploadUrl: v.string(),
    }),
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
    const r2 = jobPhotoStorage() === "r2";
    const { contentType, size } = args;
    if (r2 && !isPhoto(contentType, size))
      throw new Error("Unsupported ticket photo");
    const { thumbhash, thumbSize } = r2 ? thumbnailOf(args) : {};
    const now = Date.now();
    const quota = await consumeActionQuota(
      ctx.tenantDb,
      ctx.tenant.actor._id,
      { key: "finishedGoods.ticketUpload", limit: 100, windowMs: 86400000 },
      now,
    );
    if (!quota.allowed)
      return { status: "limited", retryAt: now + quota.retryAfterMs } as const;
    const photos = r2 ? photoObjects(ctx) : undefined;
    const r2Key = photos?.newKey();
    const thumbR2Key =
      r2Key !== undefined && thumbSize !== undefined
        ? ticketThumbKey(r2Key)
        : undefined;
    const assetId = (await ctx.tenantDb.insert("jobTicketAssets", {
      warehouseId: args.warehouseId,
      createdByUserId: ctx.tenant.actor._id,
      state: "PENDING",
      expiresAt: now + ATTACHMENT_GRACE_MS,
      ...(r2Key === undefined ? {} : { r2Key, mimeType: contentType, size }),
      ...(thumbR2Key === undefined ? {} : { thumbR2Key }),
      ...(thumbhash === undefined ? {} : { thumbhash }),
    })) as Id<"jobTicketAssets">;
    if (photos && r2Key !== undefined) {
      const [uploadUrl, thumbUploadUrl] = await Promise.all([
        photos.signUpload(r2Key, contentType!, size!),
        thumbR2Key === undefined
          ? undefined
          : photos.signUpload(thumbR2Key, "image/jpeg", thumbSize!),
      ]);
      return {
        status: "pending",
        method: "PUT",
        assetId,
        uploadUrl,
        contentType: contentType!,
        ...(thumbUploadUrl === undefined
          ? {}
          : {
              thumb: { uploadUrl: thumbUploadUrl, contentType: "image/jpeg" },
            }),
      } as const;
    }
    const uploadUrl = await fileStorage(ctx).generateUploadUrl();
    return { status: "pending", method: "POST", assetId, uploadUrl } as const;
  },
});

/**
 * Bind the uploaded file to the caller's own pending intent. Idempotent, so a
 * client whose first answer was lost retries with the same arguments.
 *
 * Convex Storage intents pass the `storageId` the upload returned. Storage IDs
 * are global: only a file created after the intent opened is accepted, and an
 * unusable file is deleted rather than kept.
 *
 * R2 binds the type and size at beginUpload. We trust the caller to finish
 * only after a successful PUT, without checking the object exists.
 */
export const finishUpload = mutationWithOrg({
  ...uploadScope,
  args: {
    ...warehouse,
    assetId: v.id("jobTicketAssets"),
    storageId: v.optional(v.id("_storage")),
  },
  returns: v.union(
    v.object({ assetId: v.id("jobTicketAssets"), url: v.string() }),
    // R2: no link; saved scans keep the asset id and viewers sign it later.
    v.object({ assetId: v.id("jobTicketAssets") }),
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
    if (row.r2Key !== undefined) {
      if (row.state === "PENDING")
        await ctx.tenantDb.patch("jobTicketAssets", row._id, {
          state: "READY",
        });
      else if (row.state !== "READY") return null;
      return { assetId: row._id };
    }
    if (args.storageId === undefined) return null;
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
    if (!url || !isPhoto(file.contentType, file.size)) {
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

/**
 * Fresh signed links for R2-backed ticket photos the caller may read. A
 * mutation, not a query, so links are never served from a query cache after
 * they expire; it writes nothing beyond the wrapper's authorization audit.
 * Assets outside the warehouse, without an R2 key, not yet uploaded, or
 * unattached (READY) and uploaded by someone else are omitted. Order follows `assetIds`; duplicates are signed once.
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
          !row?.r2Key ||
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

/** Delete one org's expired unattached photos; ATTACHED rows are never eligible. */
export const cleanupExpired = internalMutation({
  args: { orgId: v.id("organizations") },
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    // Without R2 credentials an R2 object cannot be deleted: leave those rows
    // out, so they are not orphaned and cannot fill the batch.
    const withR2 = r2Configured();
    let deleted = 0;
    for (const state of ["PENDING", "READY"] as const) {
      const expired = ctx.db
        .query("jobTicketAssets")
        .withIndex("by_orgId_state_expiresAt", (q) =>
          q.eq("orgId", args.orgId).eq("state", state).lte("expiresAt", now),
        );
      const rows = await (
        withR2
          ? expired
          : expired.filter((q) => q.eq(q.field("r2Key"), undefined))
      ).take(CLEANUP_BATCH);
      for (const row of rows) {
        await ctx.db.delete("jobTicketAssets", row._id);
        if (row.r2Key) await deleteTicketPhoto(ctx, row.r2Key);
        if (row.thumbR2Key) await deleteTicketPhoto(ctx, row.thumbR2Key);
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
