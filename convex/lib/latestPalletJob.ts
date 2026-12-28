/**
 * The newest open job on pallets of a customer in a warehouse, kept on the
 * row that also has their newest ticket (`customerWarehouseActivity`). The
 * list of customers shows the newer of the two, and a warehouse with such a
 * row is one to choose on the customer's page.
 *
 * `trackFinishedGoodsWrites` keeps it right after every command and undo that
 * writes a job. As with tickets, a job that is closed is not the latest any
 * more: it left, or it was cancelled.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { newestPalletJobs, type PalletJob } from "./palletJobs";
import type { TenantDocumentAccess } from "./tenantDb";

const TABLE = "customerWarehouseActivity";
type Activity = Doc<typeof TABLE>;
type Latest = NonNullable<Activity["latestPalletJob"]>;

/** What a customer has in a warehouse: one row, or none. */
export const customerActivityRow = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
) =>
  db
    .byIndex<Activity>(TABLE, "by_orgId_customerId_warehouseId", [
      { field: "customerId", value: customerId },
      { field: "warehouseId", value: warehouseId },
    ])
    .unique();

/** With none of these a row says nothing, and is deleted. */
export const saysNothing = (row: {
  readonly linkedProductCount: number;
  readonly latestJobScanId?: unknown;
  readonly latestPalletJob?: unknown;
}) =>
  row.linkedProductCount === 0 &&
  row.latestJobScanId === undefined &&
  row.latestPalletJob === undefined;

/** Writes it on the row, or takes it off. */
async function writeLatest(
  db: TenantDocumentAccess,
  row: Activity,
  latestPalletJob: Latest | undefined,
) {
  if (saysNothing({ ...row, latestPalletJob })) await db.delete(TABLE, row._id);
  else await db.patch(TABLE, row._id, { latestPalletJob });
}

/** Two reads, and a write only when it changed. Gives whether it did. */
export async function refreshLatestPalletJob(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
) {
  const [[job], row] = await Promise.all([
    newestPalletJobs(db, warehouseId, customerId).take(1, "desc"),
    customerActivityRow(db, warehouseId, customerId),
  ]);
  const was = row?.latestPalletJob;
  if (was?.jobId === job?._id && was?.number === job?.number) return false;
  const latest = job && {
    jobId: job._id,
    number: job.number,
    createdAt: job.createdAt,
  };
  if (row) await writeLatest(db, row, latest);
  else
    await db.insert(TABLE, {
      warehouseId,
      customerId,
      linkedProductCount: 0,
      latestPalletJob: latest,
    });
  return true;
}

/** Takes it off a row, for the way back of the backfill. */
export const clearLatestPalletJob = (db: TenantDocumentAccess, row: Activity) =>
  writeLatest(db, row, undefined);

/** The jobs of these customers, each customer in a warehouse once. */
export async function refreshLatestPalletJobs(
  db: TenantDocumentAccess,
  jobs: readonly Pick<PalletJob, "warehouseId" | "customerId">[],
) {
  const places = new Map(
    jobs.map((job) => [`${job.warehouseId}|${job.customerId}`, job]),
  );
  let changed = 0;
  for (const { warehouseId, customerId } of places.values())
    if (await refreshLatestPalletJob(db, warehouseId, customerId)) changed += 1;
  return changed;
}

/** What a customer's row can say of a job: nothing of a closed one. */
const said = (job: PalletJob | null) =>
  job?.status === "OPEN" ? `${job.customerId}|${job.number}` : null;

/** Follows the jobs one mutation wrote, however it did (null: not there). */
export const followLatestPalletJobs = (
  db: TenantDocumentAccess,
  jobs: readonly {
    readonly before: PalletJob | null;
    readonly after: PalletJob | null;
  }[],
) =>
  refreshLatestPalletJobs(
    db,
    jobs
      .filter(({ before, after }) => said(before) !== said(after))
      .flatMap(({ before, after }) => [before, after])
      .filter((job) => job !== null),
  );
