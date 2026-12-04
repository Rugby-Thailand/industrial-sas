"use node";
import { v } from "convex/values";
import { UTApi } from "uploadthing/server";
import type { Id } from "../_generated/dataModel";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";

type KeyType = "fileKey" | "customId";
interface Claimed {
  readonly assetId: Id<"jobTicketAssets">;
  readonly fileKey: string | null;
  readonly retry?: boolean;
}

/** Each provider request times out after 5s; no request starts after this. */
const RUN_BUDGET_MS = 240_000;

/** At most 60 objects per org per hourly run. Failed provider deletions retain their
 * DELETING rows for retry; the database never forgets an unconfirmed deletion.
 * customId finds uploads whose callback never reached Convex.
 *
 * `deleteFiles` answers only `{ success, deletedCount }` for the whole request.
 * New rows share one request per key type, confirmed only when every distinct
 * key is counted. A short count (an object already absent) is reconciled per
 * key now. A failed or unanswered batch may still have deleted objects, so its
 * rows stay DELETING and later runs confirm each claimed DELETING key alone,
 * where success also covers an object that is already gone.
 */
export const cleanup = internalAction({
  args: { orgId: v.id("organizations") },
  returns: v.object({ deleted: v.number(), failed: v.number() }),
  handler: async (ctx, args) => {
    if (!process.env.UPLOADTHING_TOKEN)
      throw new Error("Attachment cleanup unavailable");
    const deadline = Date.now() + RUN_BUDGET_MS;
    const provider = new UTApi({
      fetch: (input, init) => {
        const signal = init && "signal" in init ? init.signal : undefined;
        return fetch(input, {
          ...init,
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(5000)])
            : AbortSignal.timeout(5000),
        });
      },
    });
    const assets: readonly Claimed[] = await ctx.runMutation(
      internal.finishedGoods.attachments.claimExpired,
      args,
    );
    let deleted = 0;
    const finish = async (rows: readonly Claimed[]) => {
      for (const row of rows) {
        try {
          await ctx.runMutation(
            internal.finishedGoods.attachments.finishDeletion,
            { assetId: row.assetId },
          );
          deleted++;
        } catch {
          // Still DELETING; a later run confirms it again.
        }
      }
    };
    const confirmEach = async (
      keyType: KeyType,
      keys: ReadonlyMap<string, readonly Claimed[]>,
    ) => {
      for (const [key, rows] of keys) {
        if (Date.now() >= deadline) return;
        try {
          if ((await provider.deleteFiles(key, { keyType })).success)
            await finish(rows);
        } catch {
          // Unconfirmed; retained for the next run.
        }
      }
    };
    for (const keyType of ["fileKey", "customId"] as const) {
      const byKey = new Map<string, Claimed[]>();
      for (const asset of assets) {
        const assetKeyType = asset.fileKey ? "fileKey" : "customId";
        if (assetKeyType !== keyType) continue;
        const key = asset.fileKey || asset.assetId;
        const rows = byKey.get(key);
        if (rows) rows.push(asset);
        else byKey.set(key, [asset]);
      }
      const retried = new Map<string, readonly Claimed[]>();
      const fresh = new Map<string, readonly Claimed[]>();
      for (const [key, rows] of byKey)
        (rows.some((row) => row.retry) ? retried : fresh).set(key, rows);
      await confirmEach(keyType, retried);
      if (fresh.size === 0 || Date.now() >= deadline) continue;
      let result: { success: boolean; deletedCount: number };
      try {
        result = await provider.deleteFiles([...fresh.keys()], { keyType });
      } catch {
        continue;
      }
      if (!result.success) continue;
      if (fresh.size === 1 || result.deletedCount === fresh.size)
        await finish([...fresh.values()].flat());
      else await confirmEach(keyType, fresh);
    }
    const failed = assets.length - deleted;
    if (failed)
      console.warn(
        JSON.stringify({ event: "jobTicketAssets.cleanup.retry", failed }),
      );
    return { deleted, failed };
  },
});
