import { v } from "convex/values";

import { internal } from "../_generated/api";
import {
  internalAction,
  internalMutation,
  type MutationCtx,
} from "../_generated/server";
import {
  FX_SOURCE_URL,
  parseFxQuote,
  revalidateFxQuote,
} from "../model/aiUsage/fxQuote";

/**
 * The USD/THB rate Staff LINE agent spend is priced at (5.12): fetched once
 * a day from Frankfurter, the source of the web's AI usage estimate, and
 * kept in one global row. A failed or invalid fetch keeps the stored row;
 * convex/lib/usdThbRate.ts falls back once it is 7 days old.
 */

const FETCH_TIMEOUT_MS = 10_000;

export const refresh = internalAction({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    let payload: unknown;
    try {
      const response = await fetch(FX_SOURCE_URL, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      payload = response.ok ? await response.json() : null;
    } catch {
      payload = null;
    }
    const quote = parseFxQuote(payload, Date.now());
    if (!quote) {
      console.warn("USD/THB rate not refreshed; the stored rate stays.");
      return false;
    }
    await ctx.runMutation(internal.chat.usdThbRate.store, { ...quote });
    return true;
  },
});

export const store = internalMutation({
  args: { rate: v.number(), date: v.string(), fetchedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const quote = revalidateFxQuote(args);
    if (!quote) return null;
    const row = await ctx.db.query("usdThbRates").first();
    if (!row) await ctx.db.insert("usdThbRates", { ...quote });
    else if (row.fetchedAt < quote.fetchedAt)
      await ctx.db.patch("usdThbRates", row._id, { ...quote });
    return null;
  },
});

/** At Staff LINE enable: fetch the rate now if none was ever stored. */
export async function scheduleFirstRate(ctx: MutationCtx) {
  if ((await ctx.db.query("usdThbRates").first()) === null)
    await ctx.scheduler.runAfter(0, internal.chat.usdThbRate.refresh, {});
}
