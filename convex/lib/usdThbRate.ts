import type { GenericDatabaseReader } from "convex/server";

import type { DataModel } from "../schema";
import { revalidateFxQuote, type FxQuote } from "../model/aiUsage/fxQuote";
import { spendRate, type SpendRate } from "../model/chat/agents";

/**
 * The USD/THB rate Staff LINE agent spend is priced at (5.12). The daily
 * row comes from convex/chat/usdThbRate.ts; `STAFF_CHAT_USD_THB_RATE`
 * (default 36) applies until one is stored and once it is 7 days old.
 */

/** The stored daily quote, re-validated, or null. */
export async function storedUsdThbRate(
  db: GenericDatabaseReader<DataModel>,
): Promise<FxQuote | null> {
  return revalidateFxQuote(await db.query("usdThbRates").first());
}

export function fallbackUsdThbRate(
  value = process.env.STAFF_CHAT_USD_THB_RATE,
) {
  const rate = Number(value);
  return Number.isFinite(rate) && rate > 0 && rate < 1000 ? rate : 36;
}

export const spendUsdThbRate = async (
  db: GenericDatabaseReader<DataModel>,
  now: number,
): Promise<SpendRate> =>
  spendRate(await storedUsdThbRate(db), now, fallbackUsdThbRate());
