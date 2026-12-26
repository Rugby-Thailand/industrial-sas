/** The reads behind the History tab of the Access page. */
import type { Doc } from "../_generated/dataModel";
import type { TenantIndexBound } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";

export const HISTORY_LIMIT = 50;
const BATCH = 100;
/** Rows read per table before the list settles for fewer changes. */
const SCAN_LIMIT = 500;

/** What an access change is about; HR settings write `membershipRoles`. */
const HISTORY_TABLES = [
  "roles",
  "memberships",
  "membershipRoles",
  "roleChangeApprovals",
  "featureSwitches",
] as const;

/** Authorization rows of reads and refusals carry no change. */
const isChange = (row: Doc<"auditEvents">) =>
  row.changes !== undefined || row.severity !== undefined;

/**
 * The newest changes of one table. Every command also writes a row without
 * changes, so it reads on until it has enough or reaches the scan limit.
 */
async function changesOf(
  ctx: TenantFunctionContext,
  entityTable: (typeof HISTORY_TABLES)[number],
): Promise<Doc<"auditEvents">[]> {
  const found = new Map<string, Doc<"auditEvents">>();
  const seen = new Set<string>();
  let upper: TenantIndexBound | undefined;
  while (found.size < HISTORY_LIMIT && seen.size < SCAN_LIMIT) {
    const rows = await ctx.tenantDb
      .byIndex<Doc<"auditEvents">>(
        "auditEvents",
        "by_orgId_entityTable_occurredAt",
        [{ field: "entityTable", value: entityTable }],
        upper === undefined ? undefined : { field: "occurredAt", upper },
      )
      .take(BATCH, "desc");
    for (const row of rows) {
      seen.add(row._id);
      if (isChange(row)) found.set(row._id, row);
    }
    const oldest = rows.at(-1);
    if (oldest === undefined || rows.length < BATCH) break;
    // Rows of one millisecond can fall in two batches, so it is read again,
    // unless it filled this whole batch.
    upper = {
      value: oldest.occurredAt,
      inclusive: rows[0]!.occurredAt !== oldest.occurredAt,
    };
  }
  return [...found.values()];
}

/** The newest access changes of the organization, newest first. */
export async function accessHistory(ctx: TenantFunctionContext) {
  return (
    await Promise.all(HISTORY_TABLES.map((table) => changesOf(ctx, table)))
  )
    .flat()
    .sort((left, right) => right.occurredAt - left.occurredAt)
    .slice(0, HISTORY_LIMIT);
}

/** The name of the member a change is about, for the rows that have one. */
export function affectedMembers(ctx: TenantFunctionContext) {
  const names = new Map<string, Promise<string | null>>();
  const load = async (membershipId: string) => {
    const membership = await ctx.tenantDb.get<Doc<"memberships">>(
      "memberships",
      membershipId,
    );
    return membership === null
      ? null
      : await ctx.members.displayName(membership.userId);
  };
  return async (row: Doc<"auditEvents">): Promise<string | null> => {
    const membershipId =
      row.entityTable === "memberships"
        ? row.entityId
        : row.changes?.find(({ field }) => field === "targetMembershipId")?.to;
    if (membershipId === undefined) return null;
    let name = names.get(membershipId);
    if (name === undefined) {
      name = load(membershipId);
      names.set(membershipId, name);
    }
    return await name;
  };
}
