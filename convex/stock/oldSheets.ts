/**
 * Paper sheets that became pallets. A job is on sheets or on pallets, never
 * on both, or it is counted twice: its sheets are void in the change that
 * makes its pallets, and they come back in the change that takes the pallets
 * away. No list and no sum has a void sheet in it. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { customerReviewState, refreshCustomerLatestJob } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ON_PALLET } from "../model/stock/oldSheets";
import { packedOf } from "../model/stock/packJobs";
import { rollBack } from "./shared";

const TABLE = "finishedGoodsJobScans";
export type Sheet = Doc<typeof TABLE>;
type History = Doc<"stockHistory">;
type Job = Doc<"stockPackJobs">;
type JobId = Id<"stockPackJobs">;

/** Entries of one job: more than there are buildings with sheets of it. */
const MOST_ENTRIES = 50;
/** More pallets than one job has. */
const MOST_LINES = 1_000;

/** Whoever has the sheet open hears that it is another one now. */
const changed = (ctx: TenantFunctionContext, sheet: Sheet) => ({
  version: (sheet.version ?? 1) + 1,
  updatedAt: Math.max(Date.now(), sheet.updatedAt + 1),
  updatedByUserId: ctx.tenant.actor._id,
});

/** The newest job of a customer is one that is in stock, on paper. */
async function refreshCustomers(
  ctx: TenantFunctionContext,
  sheets: readonly Sheet[],
) {
  const customers = new Map(
    sheets.flatMap(({ customerId, warehouseId }) =>
      customerId ? [[customerId, warehouseId]] : [],
    ),
  );
  for (const [customerId, warehouseId] of customers)
    await refreshCustomerLatestJob(ctx.tenantDb, warehouseId, customerId);
}

export interface Taken {
  readonly sheet: Sheet;
  /** The pallet that stands for it from now on. */
  readonly palletId: Id<"finishedGoodsPallets">;
}

export async function voidSheets(
  ctx: TenantFunctionContext,
  taken: readonly Taken[],
) {
  for (const { sheet, palletId } of taken)
    await ctx.tenantDb.patch(TABLE, sheet._id, {
      voided: true,
      voidReason: ON_PALLET,
      voidedAt: Date.now(),
      voidedByUserId: ctx.tenant.actor._id,
      palletId,
      // Nobody has to look for the customer of a sheet that is not there.
      customerReviewPending: customerReviewState({ ...sheet, voided: true }),
      ...changed(ctx, sheet),
    });
  await refreshCustomers(
    ctx,
    taken.map(({ sheet }) => sheet),
  );
}

/** The sheet that was this pallet's before it had a number. */
export const sheetOf = (ctx: TenantFunctionContext, palletId: string) =>
  ctx.tenantDb
    .byIndex<Sheet>(TABLE, "by_orgId_palletId", [
      { field: "palletId", value: palletId },
    ])
    .first();

/**
 * All that was written into the books when the sheets of a job became
 * pallets, this entry first: one for each building. Any other entry is alone.
 */
export async function madeTogether(
  ctx: TenantFunctionContext,
  entry: History,
): Promise<readonly History[]> {
  if (!entry.fromSheets) return [entry];
  const rows = await ctx.tenantDb
    .byIndex<Doc<"stockHistorySubjects">>(
      "stockHistorySubjects",
      "by_orgId_subject_at",
      [{ field: "subject", value: entry.fromSheets }],
    )
    // They made the job, so nothing about it is older.
    .take(MOST_ENTRIES);
  const others = await Promise.all(
    rows
      .filter(({ historyId }) => historyId !== entry._id)
      .map(({ historyId }) =>
        ctx.tenantDb.get<History>("stockHistory", historyId),
      ),
  );
  return [
    entry,
    ...others.filter(
      (other): other is History =>
        other !== null &&
        other.fromSheets === entry.fromSheets &&
        other.undoneAt === undefined,
    ),
  ];
}

/**
 * What was built on the job since its sheets became pallets, though none of
 * those pallets changed: the office set something, or it has another pallet.
 * That would be lost with it. Null: nothing, so the sheets can come back.
 */
export async function builtOnJob(
  ctx: TenantFunctionContext,
  jobId: JobId,
  entries: readonly History[],
): Promise<string | null> {
  const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  if (job.updatedAt !== job.createdAt) return jobId;
  const own = new Set<string>(entries.flatMap(({ palletIds }) => palletIds));
  if (job.lastNo <= own.size) return null;
  const lines = await ctx.tenantDb
    .byIndex<Doc<"stockPalletLines">>("stockPalletLines", "by_orgId_jobId_no", [
      { field: "jobId", value: jobId },
    ])
    .all(MOST_LINES);
  for (const { palletId } of lines) {
    if (own.has(palletId)) continue;
    const pallet = await ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
      "finishedGoodsPallets",
      palletId,
    );
    if (pallet.retirementKind !== "UNDONE") return palletId;
  }
  return null;
}

/**
 * The pallets of this entry are gone, so their sheets are in stock again, as
 * they were. Once no pallet is left the job never was one: it is cancelled,
 * which gives its number back to the sheets.
 */
export async function bringSheetsBack(
  ctx: TenantFunctionContext,
  jobId: JobId,
  { palletIds }: Pick<History, "palletIds">,
) {
  const sheets: Sheet[] = [];
  for (const palletId of palletIds) {
    const sheet = await sheetOf(ctx, palletId);
    // Nothing takes a void sheet away. If one is gone, all of it stays.
    if (!sheet) return rollBack("CHANGED_SINCE");
    await ctx.tenantDb.patch(TABLE, sheet._id, {
      voided: undefined,
      voidReason: undefined,
      voidedAt: undefined,
      voidedByUserId: undefined,
      palletId: undefined,
      customerReviewPending: customerReviewState({
        ...sheet,
        voided: undefined,
      }),
      ...changed(ctx, sheet),
    });
    sheets.push(sheet);
  }
  await refreshCustomers(ctx, sheets);
  const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  if (packedOf(job) > 0) return;
  const now = Date.now();
  await ctx.tenantDb.patch("stockPackJobs", jobId, {
    status: "CLOSED",
    closedAt: now,
    closedBecause: "CANCELLED",
    numberKey: undefined,
    updatedAt: Math.max(now, job.updatedAt + 1),
    updatedByUserId: ctx.tenant.actor._id,
  });
}
