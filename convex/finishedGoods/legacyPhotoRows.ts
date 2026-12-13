import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { ticketPhotoPrefix } from "../lib/ticketPhotoStorage";
import { ATTACHMENT_GRACE_MS } from "./attachments";

function isUploadThing(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname.endsWith(".ufs.sh") || url.hostname === "utfs.io") &&
      !url.port &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

// Recheck the same conditions in the committing transaction, including the
// tenant and warehouse of both ends of an existing attachment.
async function candidate(
  ctx: Pick<QueryCtx, "db">,
  scan: Doc<"finishedGoodsJobScans">,
) {
  const {
    _id: scanId,
    orgId,
    warehouseId,
    imageAssetId: assetId,
    imageUrl,
  } = scan;
  if (!imageUrl || !isUploadThing(imageUrl)) return null;
  if (assetId) {
    const asset = await ctx.db.get("jobTicketAssets", assetId);
    if (
      !asset ||
      asset.orgId !== orgId ||
      asset.warehouseId !== warehouseId ||
      asset.state !== "ATTACHED" ||
      asset.url !== imageUrl ||
      (asset.jobScanId !== undefined && asset.jobScanId !== scanId) ||
      asset.r2Key !== undefined ||
      asset.storageId !== undefined
    )
      return null;
    const suffix = `legacy-${assetId}`;
    return {
      scanId,
      imageUrl,
      r2Key: ticketPhotoPrefix(orgId) + suffix,
      // The old uploader recorded both; the download must match them.
      ...(asset.size === undefined ? {} : { expectedSize: asset.size }),
      ...(asset.mimeType === undefined ? {} : { expectedType: asset.mimeType }),
    };
  }
  const suffix = `legacy-scan-${scanId}`;
  return { scanId, imageUrl, r2Key: ticketPhotoPrefix(orgId) + suffix };
}

/**
 * A legacy URL this migration will not copy whose scan has no R2 or Convex
 * Storage photo either. Must be zero before UploadThing files are deleted.
 */
async function ineligible(
  ctx: Pick<QueryCtx, "db">,
  scan: Doc<"finishedGoodsJobScans">,
) {
  if (!scan.imageUrl || !isUploadThing(scan.imageUrl)) return false;
  if (!scan.imageAssetId) return true;
  const asset = await ctx.db.get("jobTicketAssets", scan.imageAssetId);
  return !asset?.r2Key && !asset?.storageId;
}

export const page = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("finishedGoodsJobScans")
      .paginate(args.paginationOpts);
    const photos = await Promise.all(
      rows.page.map(async (scan) => {
        const photo = await candidate(ctx, scan);
        return { photo, ineligible: !photo && (await ineligible(ctx, scan)) };
      }),
    );
    return {
      photos: photos.flatMap(({ photo }) => (photo ? [photo] : [])),
      skipped: photos.filter((row) => !row.photo && !row.ineligible).length,
      ineligible: photos.filter((row) => row.ineligible).length,
      cursor: rows.isDone ? null : rows.continueCursor,
    };
  },
});

export const repoint = internalMutation({
  args: {
    scanId: v.id("finishedGoodsJobScans"),
    imageUrl: v.string(),
    r2Key: v.string(),
    mimeType: v.string(),
    size: v.number(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const scan = await ctx.db.get("finishedGoodsJobScans", args.scanId);
    if (!scan || scan.imageUrl !== args.imageUrl) return false;
    const current = await candidate(ctx, scan);
    // The derived key also guards against a changed org or asset ID.
    if (current?.r2Key !== args.r2Key) return false;

    const photo = {
      r2Key: current.r2Key,
      mimeType: args.mimeType,
      size: args.size,
      jobScanId: scan._id,
    };
    let imageAssetId = scan.imageAssetId;
    if (imageAssetId) {
      await ctx.db.patch("jobTicketAssets", imageAssetId, {
        ...photo,
        url: undefined,
        fileKey: undefined,
        awaitingRegistration: undefined,
      });
    } else {
      imageAssetId = await ctx.db.insert("jobTicketAssets", {
        ...photo,
        orgId: scan.orgId,
        warehouseId: scan.warehouseId,
        createdByUserId: scan.createdByUserId,
        state: "ATTACHED",
        expiresAt: Date.now() + ATTACHMENT_GRACE_MS,
      });
    }
    // Neither field contributes to scanSourceHash, search postings or daily history.
    await ctx.db.patch("finishedGoodsJobScans", scan._id, {
      imageAssetId,
      imageUrl: undefined,
    });
    return true;
  },
});
