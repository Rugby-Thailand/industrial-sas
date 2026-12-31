/**
 * Job reads for the inventory dashboard. A job is on paper sheets or on
 * pallets, never on both (`convex/lib/palletJobs.ts`), so what is due and what
 * is in stock is the sum of the two. A sheet is in stock while it is neither
 * voided nor shipped; every range fixes both as missing, so voided and shipped
 * rows never consume a read. A job on pallets is in stock while one of its
 * pallets is here. Filters that no index covers (building, storage type, late
 * only) are checked on the rows read.
 */
import type { Doc, Id } from "../_generated/dataModel";
import {
  MAX_OPEN_PALLET_JOBS,
  customerPalletJobsByDay,
  isInStock,
  palletJobsByDay,
  startedPalletJobs,
  undatedPalletJobs,
  type PalletJob,
} from "../lib/palletJobs";
import type {
  TenantDocumentAccess,
  TenantIndexBound,
  TenantIndexEquality,
  TenantIndexEqualityTerm,
  TenantIndexRange,
  TenantIndexReader,
} from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  DUE_STEPS,
  leavesPalletJobsOut,
  type DueStep,
} from "../model/dashboard/palletJobs";
import {
  businessDate,
  oldStockBefore,
} from "../model/finishedGoods/dailyHistory";
import { addDays, inclusiveDayCount } from "../model/hr/calendar";
import { palletsOf } from "../model/stock/packJobs";
import {
  customerNames,
  rowsOfAll,
  type DashboardFilters,
  type DashboardInput,
} from "./shared";

const TABLE = "finishedGoodsJobScans";
export type Scan = Doc<typeof TABLE>;
/** Most job rows one widget reads; beyond it the widget reports `capped`. */
export const MAX_JOB_ROWS = 2_000;

type Days = { lower: TenantIndexBound; upper?: TenantIndexBound };

const LIVE = { field: "voided", value: undefined, missing: true } as const;
const IN_STOCK = {
  field: "shippedAt",
  value: undefined,
  missing: true,
} as const;
const BY_DELIVERY = "by_orgId_warehouseId_voided_shippedAt_deliveryOn";
const warehouse = (warehouseId: Id<"warehouses">): TenantIndexEqualityTerm => ({
  field: "warehouseId",
  value: warehouseId,
});

/**
 * Sheets in stock by delivery date, the earliest first. `within` fixes the
 * date (and when it was scanned), `range` is on what follows.
 */
export const sheetsByDay = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  within: TenantIndexEquality = [],
  range?: TenantIndexRange,
) =>
  db.byIndex<Scan>(
    TABLE,
    BY_DELIVERY,
    [warehouse(warehouseId), LIVE, IN_STOCK, ...within],
    range,
  );

/** Sheets in stock whose delivery date is within the bounds, earliest first. */
export const jobsByDeliveryDate = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  days: Days,
) => sheetsByDay(db, warehouseId, [], { field: "deliveryOn", ...days });

/** Late: a delivery date before today. The empty string sorts before every date. */
export const LATE = (today: string) => ({
  lower: { value: "", inclusive: true },
  upper: { value: today, inclusive: false },
});
/** Due soon: today through `soonDays` from today. */
export const DUE_SOON = (today: string, soonDays: number) => ({
  lower: { value: today, inclusive: true },
  upper: { value: addDays(today, soonDays), inclusive: true },
});

type PalletJobsDue = (days: Days) => TenantIndexReader<PalletJob>;

/**
 * The open jobs on pallets of a warehouse, or of one customer there, that are
 * due on some days, the earliest first.
 */
export const palletJobsDue =
  (
    db: TenantDocumentAccess,
    warehouseId: Id<"warehouses">,
    customerId?: Id<"customers">,
  ): PalletJobsDue =>
  (days) => {
    const range = { field: "deliveryOn", ...days };
    return customerId
      ? customerPalletJobsByDay(db, warehouseId, customerId, range)
      : palletJobsByDay(db, warehouseId, [], range);
  };

/** The same for the filters: the warehouse, or each filtered customer. */
export function filteredPalletJobs(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  filters: DashboardFilters,
): PalletJobsDue[] {
  if (leavesPalletJobsOut(filters)) return [];
  return filters.customerIds?.length
    ? [...new Set(filters.customerIds)].map((customerId) =>
        palletJobsDue(db, warehouseId, customerId),
      )
    : [palletJobsDue(db, warehouseId)];
}

/**
 * Open jobs on pallets that have no day yet, for the filters. They are never
 * due, so `filteredPalletJobs` leaves them out; those packed are in stock.
 */
export function filteredUndatedPalletJobs(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  filters: DashboardFilters,
) {
  if (leavesPalletJobsOut(filters) || filters.lateOnly) return [];
  return filters.customerIds?.length
    ? [...new Set(filters.customerIds)].map((customerId) =>
        undatedPalletJobs(db, warehouseId, customerId),
      )
    : [undatedPalletJobs(db, warehouseId)];
}

const STEP_DAYS: Record<DueStep, (today: string, soonDays: number) => Days> = {
  late: LATE,
  soon: DUE_SOON,
  later: (today, soonDays) => ({
    lower: { value: addDays(today, soonDays), inclusive: false },
  }),
};

/**
 * Open jobs on pallets of several customers or warehouses within one limit:
 * what is late for all of them, then what is due soon, then the rest. So many
 * jobs for next month never hide a late one. `cut` is the first step that has
 * more jobs than were read; null when every job was read.
 */
export async function palletJobsByUrgency(
  sources: readonly {
    readonly soonDays: number;
    readonly due: PalletJobsDue;
  }[],
  today: string,
  steps: readonly DueStep[] = DUE_STEPS,
): Promise<{ readonly jobs: PalletJob[]; readonly cut: DueStep | null }> {
  const jobs: PalletJob[] = [];
  for (const step of steps)
    for (const { soonDays, due } of sources) {
      const { rows, truncated } = await due(
        STEP_DAYS[step](today, soonDays),
      ).upTo(MAX_OPEN_PALLET_JOBS - jobs.length);
      jobs.push(...rows);
      if (truncated) return { jobs, cut: step };
    }
  return { jobs, cut: null };
}

/** Sheets in stock without a readable delivery date (missing, unreadable or never read). */
export const undatedJobs = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
) =>
  sheetsByDay(db, warehouseId, [
    { field: "deliveryOn", value: undefined, missing: true },
  ]);

/**
 * Sheets in stock, oldest scan first: one range per filtered customer, or the
 * whole warehouse. `scannedBefore` keeps only scans before that instant.
 */
export function stockJobs(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerIds: readonly Id<"customers">[] | undefined,
  scannedBefore?: number,
) {
  const range =
    scannedBefore === undefined
      ? undefined
      : {
          field: "createdAt",
          upper: { value: scannedBefore, inclusive: false },
        };
  if (!customerIds?.length)
    return [
      db.byIndex<Scan>(
        TABLE,
        "by_orgId_warehouseId_voided_shippedAt_createdAt",
        [warehouse(warehouseId), LIVE, IN_STOCK],
        range,
      ),
    ];
  return [...new Set(customerIds)].map((customerId) =>
    db.byIndex<Scan>(
      TABLE,
      "by_orgId_warehouseId_customerId_voided_shippedAt_createdAt",
      [
        warehouse(warehouseId),
        { field: "customerId", value: customerId },
        LIVE,
        IN_STOCK,
      ],
      range,
    ),
  );
}

/** One zone's sheets in stock, oldest scan first. */
export const zoneStockJobs = (
  db: TenantDocumentAccess,
  zoneId: Id<"storageZones">,
) =>
  db.byIndex<Scan>(TABLE, "by_orgId_zoneId_voided_shippedAt_createdAt", [
    { field: "zoneId", value: zoneId },
    LIVE,
    IN_STOCK,
  ]);

/** What came in before this instant has been in stock at least `days` days. */
export const inStockSince = (timezone: string, today: string, days: number) =>
  oldStockBefore(timezone, today, days);

/** What the filters see of a job on pallets: it has no building. */
export const palletJobFacts = ({ customerId, deliveryOn }: PalletJob) => ({
  customerId,
  deliveryOn,
  storageFormat: "PALLET" as const,
});

export function matchesFilters(
  scan: {
    readonly [
      Field in "customerId" | "buildingId" | "storageFormat" | "deliveryOn"
    ]?: Scan[Field] | undefined;
  },
  filters: DashboardFilters,
  today: string,
) {
  const has = <T>(list: readonly T[] | undefined, value: T | undefined) =>
    !list?.length || (value !== undefined && list.includes(value));
  return (
    has(filters.customerIds, scan.customerId) &&
    has(filters.buildingIds, scan.buildingId) &&
    has(filters.storageFormats, scan.storageFormat) &&
    (!filters.lateOnly ||
      (scan.deliveryOn !== undefined && scan.deliveryOn < today))
  );
}

/** Whole business days between two dates; 0 when `to` is not later. */
export const daysAfter = (from: string, to: string) =>
  Math.max(0, inclusiveDayCount(from, to) - 1);

const daysSince = (since: number, timezone: string, today: string) =>
  daysAfter(businessDate(timezone, since), today);

type ListedJob =
  | { readonly kind: "SHEET"; readonly row: Scan }
  | { readonly kind: "PALLETS"; readonly row: PalletJob };
/** A job in stock: since when, and for how many days. */
export type StockJob = ListedJob & {
  readonly since: number;
  readonly days: number;
};

/**
 * Sheets and jobs on pallets in stock together, what is here longest first: a
 * sheet since its scan, a job on pallets since its first pallet was packed.
 */
export const stockByAge = (
  sheets: readonly Scan[],
  palletJobs: readonly PalletJob[],
  { timezone, today }: Pick<DashboardInput, "timezone" | "today">,
): StockJob[] =>
  [
    ...sheets.map((row) => ({
      kind: "SHEET" as const,
      row,
      since: row.createdAt,
    })),
    ...palletJobs.map((row) => ({
      kind: "PALLETS" as const,
      row,
      since: row.firstPackedAt!,
    })),
  ]
    .sort((a, b) => a.since - b.since)
    .map((job) => ({ ...job, days: daysSince(job.since, timezone, today) }));

/**
 * Jobs on pallets in stock that match the filters, or null when more were
 * started than one read covers. `packedBefore` keeps those here since before
 * that instant.
 */
export async function palletJobsInStock(
  db: TenantDocumentAccess,
  { warehouseId, filters, today }: DashboardInput,
  packedBefore?: number,
): Promise<PalletJob[] | null> {
  if (leavesPalletJobsOut(filters)) return [];
  const customers = filters.customerIds?.length
    ? [...new Set(filters.customerIds)]
    : [undefined];
  const started = await rowsOfAll(
    customers.map((customerId) =>
      startedPalletJobs(db, warehouseId, customerId, packedBefore),
    ),
    MAX_JOB_ROWS,
  );
  return (
    started &&
    started.filter(
      (job) =>
        isInStock(job) && matchesFilters(palletJobFacts(job), filters, today),
    )
  );
}

/** One sheet in stock as the dashboard lists it. */
function jobRow(
  scan: Scan,
  timezone: string,
  today: string,
  customerNames: ReadonlyMap<string, string>,
) {
  return {
    kind: "SHEET" as const,
    id: scan._id,
    factoryOrder: scan.factoryOrder,
    customerId: scan.customerId ?? null,
    customerName:
      (scan.customerId && customerNames.get(scan.customerId)) ??
      scan.customer ??
      null,
    partName: scan.partName ?? null,
    quantity: scan.quantity ?? null,
    deliveryOn: scan.deliveryOn ?? null,
    daysLate:
      scan.deliveryOn === undefined ? 0 : daysAfter(scan.deliveryOn, today),
    scannedOn: businessDate(timezone, scan.createdAt),
    daysInStock: daysSince(scan.createdAt, timezone, today),
    buildingId: scan.buildingId ?? null,
    zoneId: scan.zoneId ?? null,
    location: scan.locationCode ?? scan.locationText,
    storageFormat: scan.storageFormat ?? null,
  };
}

/** One open job on pallets as the dashboard lists it: how much of it left. */
function palletJobRow(
  job: PalletJob,
  today: string,
  customerNames: ReadonlyMap<string, string>,
  productName: string | null,
) {
  return {
    kind: "PALLETS" as const,
    id: job._id,
    factoryOrder: job.number,
    customerId: job.customerId,
    customerName: customerNames.get(job.customerId) ?? null,
    partName: productName,
    quantity: job.ordered,
    deliveryOn: job.deliveryOn ?? null,
    daysLate:
      job.deliveryOn === undefined ? 0 : daysAfter(job.deliveryOn, today),
    pallets: palletsOf(job),
  };
}

/** Jobs as the dashboard lists them, with their customer and product names. */
export async function listedJobs(
  ctx: TenantFunctionContext,
  jobs: readonly ListedJob[],
  { timezone, today }: Pick<DashboardInput, "timezone" | "today">,
) {
  const [names, products] = await Promise.all([
    customerNames(
      ctx,
      jobs.map(({ row }) => row.customerId),
    ),
    Promise.all(
      jobs.map((job) =>
        job.kind === "PALLETS" && job.row.productId
          ? ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
              "finishedGoodsProducts",
              job.row.productId,
            )
          : null,
      ),
    ),
  ]);
  return jobs.map((job, index) =>
    job.kind === "SHEET"
      ? jobRow(job.row, timezone, today, names)
      : palletJobRow(
          job.row,
          today,
          names,
          // The office has not chosen a product yet: what the sheet says.
          products[index]?.name ?? job.row.productText ?? null,
        ),
  );
}

/** The same for jobs in stock: for how long, and on how many pallets. */
export const listedStock = async (
  ctx: TenantFunctionContext,
  jobs: readonly StockJob[],
  input: Pick<DashboardInput, "timezone" | "today">,
) =>
  (await listedJobs(ctx, jobs, input)).map((row, index) => {
    const job = jobs[index]!;
    return {
      ...row,
      daysInStock: job.days,
      /** Null: a sheet does not say. */
      palletsHere: job.kind === "PALLETS" ? job.row.palletsHere : null,
    };
  });
