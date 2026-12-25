/**
 * Puts a change on the pages of pallets and places it was about but did not
 * write to: a picked-up move, a reported problem, the limits of a place. The
 * stock command links what it wrote by itself.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { StockOutcome } from "./command";

export async function alsoAbout(
  ctx: TenantFunctionContext,
  outcome: StockOutcome,
  about: {
    readonly pallets?: readonly Id<"finishedGoodsPallets">[];
    readonly places?: readonly Id<"locations">[];
  },
): Promise<StockOutcome> {
  if (!outcome.written || outcome.replayed || !outcome.historyId)
    return outcome;
  const db = ctx.tenantDb;
  const { historyId } = outcome;
  const [entry, linked] = await Promise.all([
    db.getX<Doc<"stockHistory">>("stockHistory", historyId),
    db
      .byIndex<Doc<"stockHistorySubjects">>(
        "stockHistorySubjects",
        "by_orgId_historyId",
        [{ field: "historyId", value: historyId }],
      )
      .all(1_000),
  ]);
  const palletIds = [
    ...new Set([...entry.palletIds, ...(about.pallets ?? [])]),
  ];
  const locationIds = [
    ...new Set([...entry.locationIds, ...(about.places ?? [])]),
  ];
  await db.patch("stockHistory", historyId, { palletIds, locationIds });
  const known = new Set(linked.map(({ subject }) => subject));
  for (const subject of [...palletIds, ...locationIds])
    if (!known.has(subject))
      await db.insert("stockHistorySubjects", {
        warehouseId: entry.warehouseId,
        historyId: entry._id,
        subject,
        at: entry.at,
      });
  return outcome;
}
