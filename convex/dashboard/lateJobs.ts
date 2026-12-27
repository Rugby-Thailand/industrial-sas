/**
 * Late jobs a page at a time, paper sheets and jobs on pallets in one order:
 * by delivery day, on one day the sheets first, then as they were added.
 *
 * A cursor is the place of the last row of a page. It is a place in both
 * lists, so every job comes once, however many have the same day. A job whose
 * day changes while somebody turns the pages is at its new place from then on;
 * no other job is left out or comes twice because of it.
 */
import type { Id } from "../_generated/dataModel";
import { palletJobsByDay, type PalletJob } from "../lib/palletJobs";
import {
  TenantDbError,
  type TenantDocumentAccess,
  type TenantIndexEquality,
  type TenantIndexRange,
  type TenantIndexReader,
  type TenantOwnedDocument,
} from "../lib/tenantDb";
import { LATE, sheetsByDay, type Scan } from "./jobReads";

type LateJob =
  | { readonly kind: "SHEET"; readonly row: Scan }
  | { readonly kind: "PALLETS"; readonly row: PalletJob };
/** Which comes first on one day. */
const RANK = { SHEET: 0, PALLETS: 1 } as const;
type Rank = (typeof RANK)[keyof typeof RANK];

/** Day, kind, when it was added, ID. */
type Place = readonly [day: string, rank: Rank, addedAt: number, id: string];
const placeOf = ({ kind, row }: LateJob): Place => [
  row.deliveryOn ?? "",
  RANK[kind],
  row._creationTime,
  row._id,
];
function inOrder(a: Place, b: Place) {
  const at = a.findIndex((part, index) => part !== b[index]);
  return at === -1 ? 0 : a[at]! < b[at]! ? -1 : 1;
}

/**
 * Null for a cursor this list did not write: the list starts again. Whether
 * its ID is one of a row of that kind only the read can tell (`lateJobsPage`).
 */
function placeIn(cursor: string | null, today: string): Place | null {
  if (cursor === null) return null;
  let place: unknown;
  try {
    place = JSON.parse(cursor);
  } catch {
    return null;
  }
  if (!Array.isArray(place)) return null;
  const [day, rank, addedAt, id] = place as unknown[];
  return typeof day === "string" &&
    day < today &&
    (rank === RANK.SHEET || rank === RANK.PALLETS) &&
    typeof addedAt === "number" &&
    typeof id === "string"
    ? [day, rank, addedAt, id]
    : null;
}

type Part = readonly [within: TenantIndexEquality, range: TenantIndexRange];
/** What comes after a place in the list of one kind, part by part. */
function partsAfter(place: Place | null, rank: Rank, today: string): Part[] {
  const { lower, upper } = LATE(today);
  if (!place) return [[[], { field: "deliveryOn", lower, upper }]];
  const [day, placeRank, addedAt, id] = place;
  const daysFrom = (inclusive: boolean): Part => [
    [],
    { field: "deliveryOn", lower: { value: day, inclusive }, upper },
  ];
  // The kind that comes second still has all of that day to come.
  if (rank !== placeRank) return [daysFrom(rank > placeRank)];
  const sameDay = { field: "deliveryOn", value: day };
  const after = (value: string | number) => ({ value, inclusive: false });
  return [
    [
      [sameDay, { field: "_creationTime", value: addedAt }],
      { field: "_id", lower: after(id) },
    ],
    [[sameDay], { field: "_creationTime", lower: after(addedAt) }],
    daysFrom(false),
  ];
}

/** The first `limit` rows of the parts, one part after the other. */
async function firstRows<Row extends TenantOwnedDocument>(
  parts: readonly Part[],
  open: (...part: Part) => TenantIndexReader<Row>,
  limit: number,
) {
  const rows: Row[] = [];
  for (const part of parts)
    if (rows.length < limit)
      rows.push(...(await open(...part).take(limit - rows.length)));
  return rows;
}

interface PageOptions {
  readonly today: string;
  readonly limit: number;
  /** False where a filter leaves every job on pallets out. */
  readonly palletJobs: boolean;
}

/**
 * At most `limit` jobs of both kinds together. Reads one more of each kind, to
 * know whether more follow.
 */
export async function lateJobsPage(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  { cursor, ...options }: PageOptions & { readonly cursor: string | null },
) {
  const place = placeIn(cursor, options.today);
  try {
    return await pageAfter(db, warehouseId, place, options);
  } catch (error) {
    // Refused before anything is read: the ID in it is not one.
    if (
      place &&
      error instanceof TenantDbError &&
      error.code === "INVALID_INDEX_QUERY"
    )
      return pageAfter(db, warehouseId, null, options);
    throw error;
  }
}

async function pageAfter(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  place: Place | null,
  { today, limit, palletJobs }: PageOptions,
) {
  const [sheets, pallets] = await Promise.all([
    firstRows(
      partsAfter(place, RANK.SHEET, today),
      (...part) => sheetsByDay(db, warehouseId, ...part),
      limit + 1,
    ),
    palletJobs
      ? firstRows(
          partsAfter(place, RANK.PALLETS, today),
          (...part) => palletJobsByDay(db, warehouseId, ...part),
          limit + 1,
        )
      : [],
  ]);
  const jobs = [
    ...sheets.map((row): LateJob => ({ kind: "SHEET", row })),
    ...pallets.map((row): LateJob => ({ kind: "PALLETS", row })),
  ].sort((a, b) => inOrder(placeOf(a), placeOf(b)));
  const page = jobs.slice(0, limit);
  const isDone = jobs.length <= limit;
  return {
    page,
    isDone,
    continueCursor: isDone ? "" : JSON.stringify(placeOf(page.at(-1)!)),
  };
}
