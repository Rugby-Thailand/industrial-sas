import type { Doc, Id } from "../_generated/dataModel";
import { createFunctionHandle } from "convex/server";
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
  r2Configured,
  ticketPhotoMetadata,
} from "../lib/ticketPhotoStorage";
import { CODE } from "../model/authorization/featureRegistry";

export const ATTACHMENT_GRACE_MS = 7 * 86_400_000;
const MAX_PHOTO_BYTES = 16 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** Expired rows per state per org per hourly run. */
const CLEANUP_BATCH = 50;
const ORPHAN_GRACE_MS = 86_400_000;
const ORPHAN_BATCH = 50;
/** A `finishUpload` retry asks R2 for metadata again only after this long. */
const VERIFY_RETRY_MS = 10_000;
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

function photoObjects(ctx: TenantFunctionContext) {
  if (!ctx.photos) throw new Error("Photo storage unavailable");
  return ctx.photos;
}

/**
 * Open an upload intent. With `JOB_PHOTO_STORAGE=convex` (default) the browser
 * POSTs the file to a Convex Storage upload URL. With `r2` it PUTs exactly
 * `contentType` and `size` bytes to a presigned R2 URL.
 */
export const beginUpload = mutationWithOrg({
  ...uploadScope,
  args: {
    ...warehouse,
    /** Required for R2: one of image/jpeg, image/png, image/webp. */
    contentType: v.optional(v.string()),
    /** Required for R2: the exact byte length the browser will PUT. */
    size: v.optional(v.number()),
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
    }),
    v.object({ status: v.literal("limited"), retryAt: v.number() }),
  ),
  handler: async (ctx, args) => {
    const r2 = jobPhotoStorage() === "r2";
    const { contentType, size } = args;
    if (r2 && !isPhoto(contentType, size))
      throw new Error("Unsupported ticket photo");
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
    const assetId = (await ctx.tenantDb.insert("jobTicketAssets", {
      warehouseId: args.warehouseId,
      createdByUserId: ctx.tenant.actor._id,
      state: "PENDING",
      expiresAt: now + ATTACHMENT_GRACE_MS,
      ...(r2Key === undefined ? {} : { r2Key }),
    })) as Id<"jobTicketAssets">;
    if (photos && r2Key !== undefined)
      return {
        status: "pending",
        method: "PUT",
        assetId,
        uploadUrl: await photos.signUpload(r2Key, contentType!, size!),
        contentType: contentType!,
      } as const;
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
 * R2 intents (rows with `r2Key`) pass no `storageId`. The answer is
 * `{ status: "verifying" }` until the object's size and type are confirmed;
 * the client calls again until it gets `{ assetId, url }` or null.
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
    v.object({ status: v.literal("verifying") }),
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
      const photos = photoObjects(ctx);
      const key = row.r2Key;
      const ready = async () =>
        ({ assetId: row._id, url: (await photos.signView(key)).url }) as const;
      if (row.state === "READY") return await ready();
      if (row.state !== "PENDING") return null;
      const meta = await photos.metadata(key);
      if (!meta) {
        const now = Date.now();
        if ((row.verifyRequestedAt ?? 0) <= now - VERIFY_RETRY_MS) {
          await photos.requestSync(
            key,
            await createFunctionHandle(
              internal.finishedGoods.attachments.verifyTicketPhoto,
            ),
          );
          await ctx.tenantDb.patch("jobTicketAssets", row._id, {
            verifyRequestedAt: now,
          });
        }
        return { status: "verifying" } as const;
      }
      if (!isPhoto(meta.contentType, meta.size)) {
        await photos.delete(key);
        await ctx.tenantDb.delete("jobTicketAssets", row._id);
        return null;
      }
      await ctx.tenantDb.patch("jobTicketAssets", row._id, {
        state: "READY",
        size: meta.size,
        mimeType: meta.contentType,
      });
      return await ready();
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
      /** Epoch ms after which `url` stops working. */
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    if (args.assetIds.length > MAX_SIGNED_PHOTOS)
      throw new Error("Too many photo links requested");
    const photos = photoObjects(ctx);
    const signed = [];
    for (const assetId of new Set(args.assetIds)) {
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
        continue;
      const { url, expiresAt } = await photos.signView(row.r2Key);
      signed.push({ assetId, url, expiresAt });
    }
    return signed;
  },
});

/**
 * The photo fields of a `listJobScans` row. Convex Storage photos carry their
 * stored `imageUrl`; legacy UploadThing URLs are hidden. R2 photos carry
 * `photoAssetId` instead, which the client signs with `signTicketPhotoUrls`;
 * a row never holds a signed link, so the list stays a cacheable query.
 */
export function jobScanPhotoFields(
  scan: {
    readonly imageAssetId?: Id<"jobTicketAssets">;
    readonly imageUrl?: string;
  },
  asset: Pick<Doc<"jobTicketAssets">, "storageId" | "r2Key"> | null,
): {
  readonly imageUrl: string | undefined;
  readonly photoAssetId?: Id<"jobTicketAssets">;
} {
  if (scan.imageAssetId && asset?.r2Key)
    return { imageUrl: undefined, photoAssetId: scan.imageAssetId };
  return {
    imageUrl:
      !scan.imageAssetId || asset?.storageId ? scan.imageUrl : undefined,
  };
}

/**
 * `onComplete` of the R2 metadata sync that `finishUpload` requests: promote
 * the PENDING row once R2 reports an acceptable photo, otherwise delete the
 * object and the row. Without metadata (no object) the row stays PENDING and
 * expires.
 */
export const verifyTicketPhoto = internalMutation({
  args: { key: v.string(), bucket: v.string(), isNew: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const orgId = ctx.db.normalizeId(
      "organizations",
      /^org\/([^/]+)\/job-tickets\//.exec(args.key)?.[1] ?? "",
    );
    if (!orgId) return null;
    const row = await ctx.db
      .query("jobTicketAssets")
      .withIndex("by_orgId_r2Key", (q) =>
        q.eq("orgId", orgId).eq("r2Key", args.key),
      )
      .unique();
    if (row && row.state !== "PENDING") return null;
    const meta = await ticketPhotoMetadata(ctx, args.key);
    if (!meta) return null;
    if (row && isPhoto(meta.contentType, meta.size)) {
      await ctx.db.patch("jobTicketAssets", row._id, {
        state: "READY",
        size: meta.size,
        mimeType: meta.contentType,
      });
      return null;
    }
    // Unusable, or its row already expired: R2 must not keep it.
    await deleteTicketPhoto(ctx, args.key);
    if (row) await ctx.db.delete("jobTicketAssets", row._id);
    return null;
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
        // Without R2 credentials the object cannot be deleted; keep the row so
        // it is not orphaned, and let Convex Storage rows clean up as usual.
        if (row.r2Key && !r2Configured()) continue;
        await ctx.db.delete("jobTicketAssets", row._id);
        if (row.r2Key) await deleteTicketPhoto(ctx, row.r2Key);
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
