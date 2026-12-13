"use node";

import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { readBoundedBody } from "../lib/readBoundedBody";
import {
  MAX_PHOTO_BYTES,
  PHOTO_TYPES,
  putVerifiedTicketPhoto,
  r2Configured,
} from "../lib/ticketPhotoStorage";

const totals = v.object({
  copied: v.number(),
  wouldCopy: v.number(),
  skipped: v.number(),
  /** Legacy URLs this run cannot copy; must be 0 before deleting UploadThing files. */
  ineligible: v.number(),
  /** Copied, but the row changed before it could be repointed. */
  raced: v.number(),
  failed: v.number(),
  totalBytes: v.number(),
  reasons: v.object({
    fetch: v.number(),
    notImage: v.number(),
    invalidSize: v.number(),
    uploadOrVerify: v.number(),
    repoint: v.number(),
  }),
});
type Totals = Infer<typeof totals>;

async function download(
  {
    imageUrl,
    expectedSize,
    expectedType,
  }: { imageUrl: string; expectedSize?: number; expectedType?: string },
  signal: AbortSignal,
) {
  const response = await fetch(imageUrl, {
    method: "GET",
    redirect: "error",
    signal,
  });
  try {
    if (response.status !== 200) return "fetch";
    const mimeType = response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase();
    // Only the types the app accepts; never active content such as SVG.
    if (
      !mimeType ||
      !PHOTO_TYPES.includes(mimeType) ||
      (expectedType !== undefined && mimeType !== expectedType)
    )
      return "notImage";
    const body = await readBoundedBody(response, MAX_PHOTO_BYTES);
    if (
      !body?.byteLength ||
      (expectedSize !== undefined && body.byteLength !== expectedSize)
    )
      return "invalidSize";
    return { mimeType, body };
  } finally {
    if (!response.bodyUsed) await response.body?.cancel();
  }
}

/** Operator entry point. Carry only a cursor and cumulative counts between pages. */
export const run = internalAction({
  args: {
    dryRun: v.boolean(),
    continuation: v.optional(v.object({ cursor: v.string(), totals })),
  },
  returns: totals,
  handler: async (ctx, { dryRun, continuation }): Promise<Totals> => {
    if (!dryRun && !r2Configured()) throw new Error("R2 is not configured");
    const counts = continuation?.totals ?? {
      copied: 0,
      wouldCopy: 0,
      skipped: 0,
      ineligible: 0,
      raced: 0,
      failed: 0,
      totalBytes: 0,
      reasons: {
        fetch: 0,
        notImage: 0,
        invalidSize: 0,
        uploadOrVerify: 0,
        repoint: 0,
      },
    };
    const rows = internal.finishedGoods.legacyPhotoRows;
    const page = await ctx.runQuery(rows.page, {
      paginationOpts: { cursor: continuation?.cursor ?? null, numItems: 10 },
    });
    counts.skipped += page.skipped;
    counts.ineligible += page.ineligible;
    // Keep one image in memory. Even ten timeouts fit within an action.
    for (const photo of page.photos) {
      let stage: keyof Totals["reasons"] = "fetch";
      try {
        const signal = AbortSignal.timeout(40_000);
        const image = await download(photo, signal);
        if (typeof image === "string") {
          counts.failed++;
          counts.reasons[image]++;
          continue;
        }
        const { body, mimeType } = image;
        if (dryRun) {
          counts.wouldCopy++;
        } else {
          stage = "uploadOrVerify";
          if (
            !(await putVerifiedTicketPhoto(photo.r2Key, mimeType, body, signal))
          ) {
            counts.failed++;
            counts.reasons[stage]++;
            continue;
          }
          stage = "repoint";
          if (
            !(await ctx.runMutation(rows.repoint, {
              scanId: photo.scanId,
              imageUrl: photo.imageUrl,
              r2Key: photo.r2Key,
              mimeType,
              size: body.byteLength,
            }))
          ) {
            counts.raced++;
            continue;
          }
          counts.copied++;
        }
        counts.totalBytes += body.byteLength;
      } catch {
        // Provider errors may include signed URLs. Report only the failed stage.
        counts.failed++;
        counts.reasons[stage]++;
      }
    }
    if (page.cursor !== null) {
      await ctx.scheduler.runAfter(0, internal.finishedGoods.legacyPhotos.run, {
        dryRun,
        continuation: { cursor: page.cursor, totals: counts },
      });
    } else {
      console.log(
        dryRun
          ? "Legacy photos dry run complete"
          : "Legacy photos migration complete",
        counts,
      );
    }
    return counts;
  },
});
