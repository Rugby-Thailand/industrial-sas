import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { failure } from "./commands";

const TABLE = "finishedGoodsJobScans";
const MAX_SELECTION = 300;

export const reviewedVersions = v.array(
  v.object({ id: v.id(TABLE), version: v.number() }),
);

/** Resolve every row and compare the whole review before any destructive write. */
export async function readJobScanSelection(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  ids: readonly Id<"finishedGoodsJobScans">[],
  expectedVersions?: Infer<typeof reviewedVersions>,
) {
  if (!ids.length || ids.length > MAX_SELECTION)
    return failure("SCAN_GROUP_SIZE_INVALID");
  const records: Doc<"finishedGoodsJobScans">[] = [];
  for (const id of new Set(ids)) {
    const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
      TABLE,
      id,
    );
    if (!scan || scan.warehouseId !== warehouseId) return failure("NOT_FOUND");
    records.push(scan);
  }
  if (expectedVersions) {
    const versions = new Map(
      expectedVersions.map(({ id, version }) => [id, version]),
    );
    if (
      versions.size !== records.length ||
      versions.size !== expectedVersions.length ||
      records.some((scan) => versions.get(scan._id) !== (scan.version ?? 1))
    )
      return failure("STALE_REVISION");
  }
  return { records };
}
