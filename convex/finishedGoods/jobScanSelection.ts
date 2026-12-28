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
  const uniqueIds = [...new Set(ids)];
  const fetched = await Promise.all(
    uniqueIds.map((id) =>
      ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(TABLE, id),
    ),
  );
  const records: Doc<"finishedGoodsJobScans">[] = [];
  for (const scan of fetched) {
    // A void sheet is not in stock: a pallet took its place, and Undo of that
    // needs the sheet as it was.
    if (!scan || scan.warehouseId !== warehouseId || scan.voided)
      return failure("NOT_FOUND");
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

/** Validate all save-batch attachments and AI usage links in parallel before inserts. */
export async function validateSaveJobAttachments(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  items: readonly {
    readonly source: string;
    readonly imageAssetId?: Id<"jobTicketAssets"> | undefined;
    readonly aiUsageOperationId?: string | undefined;
  }[],
) {
  const now = Date.now();
  const [fetchedAssets, fetchedOps] = await Promise.all([
    Promise.all(
      items.map((item) =>
        item.imageAssetId
          ? ctx.tenantDb.get<Doc<"jobTicketAssets">>(
              "jobTicketAssets",
              item.imageAssetId,
            )
          : null,
      ),
    ),
    Promise.all(
      items.map((item) =>
        item.aiUsageOperationId
          ? ctx.tenantDb
              .byIndex<Doc<"aiUsageOperations">>(
                "aiUsageOperations",
                "by_orgId_operationId",
                [{ field: "operationId", value: item.aiUsageOperationId }],
              )
              .unique()
          : null,
      ),
    ),
  ]);
  const assets = new Set<Id<"jobTicketAssets">>();
  for (const [index, item] of items.entries()) {
    if (!item.imageAssetId) continue;
    const asset = fetchedAssets[index];
    if (
      !asset ||
      asset.warehouseId !== warehouseId ||
      asset.createdByUserId !== ctx.tenant.actor._id ||
      asset.state !== "READY" ||
      asset.expiresAt <= now ||
      assets.has(asset._id)
    )
      return failure("ATTACHMENT_INVALID", `items.${index}.imageAssetId`);
    assets.add(asset._id);
  }
  const linked = new Map<string, Id<"aiUsageOperations">>();
  for (const [index, item] of items.entries()) {
    if (!item.aiUsageOperationId) continue;
    const op = fetchedOps[index];
    if (
      item.source !== "AI" ||
      !op ||
      op.feature !== "JOB_TICKET_SCAN" ||
      op.actorUserId !== ctx.tenant.actor._id ||
      op.warehouseId !== warehouseId ||
      op.jobScanId ||
      linked.has(op.operationId)
    )
      return failure("AI_USAGE_LINK_INVALID");
    linked.set(op.operationId, op._id);
  }
  return { linked };
}
