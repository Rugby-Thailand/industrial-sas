/**
 * The history as plain rows for a spreadsheet, a page at a time. A page can
 * be shorter than asked, or empty, while there is still a cursor.
 */
import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { historyPage, periodOf } from "./historyEntries";
import { productNamer } from "./reportsReads";
import { type Building } from "./reportsStock";
import { whoReader } from "./byWhom";
import type { HistoryKind } from "./command";
import { maySeeCosts } from "./people";

interface ExportArgs extends Building {
  readonly kinds?: readonly HistoryKind[] | undefined;
  readonly byUserId?: Id<"users"> | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

/** Changes that still count, the newest first, one row for each product. */
export async function exportHistory(
  ctx: TenantFunctionContext,
  args: ExportArgs,
) {
  const { buildingId, kinds, byUserId } = args;
  const [{ items, cursor }, seesCosts] = await Promise.all([
    historyPage(
      ctx,
      { buildingId, kinds, byUserId, ...periodOf(ctx, args) },
      args,
    ),
    maySeeCosts(ctx),
  ]);
  const who = whoReader(ctx);
  const named = productNamer(ctx, args.warehouseId);
  return {
    items: await Promise.all(
      items
        .filter(({ undoneAt }) => undoneAt === undefined)
        .map(async (entry) => ({
          at: entry.at,
          kind: entry.kind,
          by: await who(entry, entry.party),
          text: entry.text,
          ...(entry.reason ? { reason: entry.reason } : {}),
          lines: await Promise.all(
            entry.lines.map(async ({ value, ...line }) => ({
              ...(await named(line)),
              ...(seesCosts && value !== undefined ? { value } : {}),
            })),
          ),
        })),
    ),
    cursor,
  };
}
