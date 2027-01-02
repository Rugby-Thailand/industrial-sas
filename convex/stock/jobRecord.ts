/**
 * The record of a job for Quality: what the paper form FM-PD-02 said of it,
 * read from its pallets and the book of changes. Nothing on it is typed.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isArrival } from "../model/stock/arrivals";
import { piecesOf } from "../model/stock/palletParts";
import { roundPieces } from "../model/stock/shipping";
import { whoReader } from "./byWhom";
import type { HistoryKind } from "./command";
import { jobOf, jobPallet, jobReader } from "./jobsReading";
import { counts, packedAtOf } from "./jobTimes";
import { packsPallets } from "./packing";
import { jobLinesOf, MACHINED } from "./palletJobs";
import { palletTrucks, type PalletTruck } from "./palletTrucks";
import { peopleReader } from "./people";
import { nextOf, pageArgs, pageOf } from "./productsShared";
import { dayOf, ofWarehouse, warehouseArgs } from "./shared";

type History = Doc<"stockHistory">;
type Line = Doc<"stockPalletLines">;

/** Pallets on one page of the answer. The whole record is read before it prints. */
const PALLETS = 10;
/**
 * So many of the first and of the last changes of one pallet are read. The
 * paper says so when there were more between them.
 */
const MAX_CHANGES = 60;

/** Where a pallet stood, and what is planned with it. None of it is its goods. */
const PLACES_ONLY: ReadonlySet<HistoryKind> = new Set([
  "PUT_AWAY",
  "MOVED",
  "PLANNED",
  "SENT_TO_BUILDING",
  "CAME_FROM_BUILDING",
  "SETTINGS",
]);
/** Corrections of something else than the pieces on it. */
const NOT_PIECES: ReadonlySet<string> = new Set([
  MACHINED,
  "pallets.lotSet",
  "pallets.measured",
  "pallets.resized",
]);

/** The job, and its pallets with who packed and checked them, the first one first. */
export const read = queryWithOrg({
  // From the address of the page: a damaged link finds no job.
  args: { ...warehouseArgs, jobId: v.string(), ...pageArgs },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPackJobs", id: (args) => args.jobId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const job = await jobOf(ctx, args);
    if (!job) return null;
    const lines = await ctx.tenantDb
      .byIndex<Line>("stockPalletLines", "by_orgId_jobId_no", [
        { field: "jobId", value: job._id },
      ])
      .page({ ...pageOf({ ...args, limit: PALLETS }), order: "asc" });
    const recordOf = palletRecorder(ctx);
    const packedAt = job.firstPackedAt ?? (await firstPacked(ctx, job._id));
    return {
      job: {
        ...(await jobReader(ctx, args.warehouseId)(job)),
        barcode: job.productBarcode ?? null,
        madeOn:
          job.madeOn ?? (packedAt === undefined ? null : dayOf(ctx, packedAt)),
      },
      items: await Promise.all(lines.page.map(recordOf)),
      cursor: nextOf(lines),
    };
  },
});

/** Jobs from before they said it: when their first pallet was packed. */
async function firstPacked(ctx: TenantFunctionContext, jobId: Line["jobId"]) {
  const line = await ctx.tenantDb
    .byIndex<Line>("stockPalletLines", "by_orgId_jobId_no", [
      { field: "jobId", value: jobId },
    ])
    .first();
  return line
    ? packedAtOf(
        await ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          line.palletId,
        ),
        jobId,
      )
    : undefined;
}

/** What left of a job from one pallet with one truck. */
interface Trip {
  readonly at: number;
  /** As the book of changes names what arrived. */
  readonly number: string;
  readonly undone: boolean;
  /** Without what the customer sent back with the same truck. */
  readonly went: number;
  readonly short: number;
  /** Null: nobody said yet what the customer got. */
  readonly got: number | null;
}

/** `whole`: the pieces are of this job where the paper names none. */
function tripOf(
  { sending, one }: PalletTruck,
  jobId: Line["jobId"],
  whole: boolean,
): Trip[] {
  const of = (sent: Pick<PalletTruck["one"], "pieces" | "jobs">) =>
    sent.jobs ? piecesOf(sent.jobs, jobId) : whole ? sent.pieces : 0;
  const pieces = of(one);
  if (!pieces) return [];
  const short = one.short ? of(one.short) : 0;
  return [
    {
      at: sending.sentAt,
      number: sending.number,
      undone: sending.undoneAt !== undefined,
      went: roundPieces(pieces - (one.short?.back ? short : 0)),
      short,
      got: sending.arrival ? roundPieces(pieces - short) : null,
    },
  ];
}

/**
 * Whether the paper has a line for a change. Packing, leaving and arriving are
 * in the row of the pallet already, unless they were taken back or pieces were
 * short: nothing that was corrected is left out. What a truck did with other
 * jobs on the pallet is on their papers.
 */
function hasLine(
  { kind, text, undoneAt, at }: History,
  trips: readonly Trip[],
) {
  if (PLACES_ONLY.has(kind) || NOT_PIECES.has(text.key)) return false;
  const undone = undoneAt !== undefined;
  if (isArrival(text.key))
    return trips.some(
      ({ number, short }) =>
        number === text.values.number && (undone || short > 0),
    );
  if (kind === "SHIPPED")
    return undone && trips.some((trip) => together(trip.at, at));
  return undone || !packsPallets(text.key);
}

/** Written by one change: its records do not all have the same millisecond. */
const together = (a: number, b: number) => Math.abs(a - b) <= 1_000;

function palletRecorder(ctx: TenantFunctionContext) {
  const db = ctx.tenantDb;
  const person = peopleReader(ctx);
  const who = whoReader(ctx);
  const trucksOf = palletTrucks(ctx);
  // A truck is one change of all pallets that left with it.
  const entries = new Map<string, Promise<History | null>>();
  const entryOf = (id: Id<"stockHistory">) => {
    const entry = entries.get(id) ?? db.get<History>("stockHistory", id);
    entries.set(id, entry);
    return entry;
  };
  const signed = async (entry: History | undefined) =>
    entry ? { at: entry.at, by: (await who(entry, entry.party)).name } : null;

  /** The first and the last changes of a pallet, the oldest first. */
  const bookOf = async (palletId: string) => {
    const about = () =>
      db.byIndex<Doc<"stockHistorySubjects">>(
        "stockHistorySubjects",
        "by_orgId_subject_at",
        [{ field: "subject", value: palletId }],
      );
    const { rows, truncated } = await about().upTo(MAX_CHANGES);
    const last = truncated ? await about().take(MAX_CHANGES, "desc") : [];
    const ids = new Set(
      [...rows, ...[...last].reverse()].map(({ historyId }) => historyId),
    );
    const found = await Promise.all([...ids].map(entryOf));
    return {
      book: found.flatMap((entry) => (entry ? [entry] : [])),
      more: truncated && ids.size === rows.length + last.length,
    };
  };

  return async (line: Line) => {
    const { palletId, jobId } = line;
    const [shown, pallet, { book, more }, lines, trucks] = await Promise.all([
      jobPallet(ctx, line),
      db.getX<Doc<"finishedGoodsPallets">>("finishedGoodsPallets", palletId),
      bookOf(palletId),
      jobLinesOf(ctx, palletId),
      trucksOf(palletId),
    ]);
    const first = lines[0]?.jobId === jobId;
    // Its pieces came onto a pallet that was packed for another job.
    const from = first ? 0 : line._creationTime - 1_000;
    // It came back weeks later and stands here for nobody: what happens to it
    // since is not of this job.
    const until =
      (pallet.noJob &&
        book.find(
          ({ kind, text, undoneAt }) =>
            kind === "CUSTOMER_RETURN" &&
            !isArrival(text.key) &&
            undoneAt === undefined,
        )?.at) ||
      Infinity;
    const changes = book.filter(({ at }) => at >= from && at <= until);
    const trips = trucks
      .filter(({ sending }) => sending.sentAt <= until)
      .flatMap((truck) => tripOf(truck, jobId, first));
    const out = trips.filter(({ undone, went }) => !undone && went > 0);
    const told = out.filter(({ got }) => got !== null);
    const sum = (some: readonly Trip[], of: (trip: Trip) => number) =>
      roundPieces(some.reduce((all, trip) => all + of(trip), 0));
    const missing = line.missing ?? 0;
    const others = await Promise.all(
      lines
        .filter((other) => other.jobId !== jobId && counts(other))
        .map((other) =>
          db.getX<Doc<"stockPackJobs">>("stockPackJobs", other.jobId),
        ),
    );
    return {
      ...shown,
      /** Those that shared it, also when their pieces have left. */
      others: others.map(({ number }) => number),
      /** What counts for the job after every correction. */
      came: roundPieces(line.pieces + line.left + missing),
      went: roundPieces(line.left + missing),
      wentAt: out.length ? Math.max(...out.map(({ at }) => at)) : null,
      /** Null: of nothing that left somebody said what the customer got. */
      arrived: told.length ? sum(told, ({ got }) => got ?? 0) : null,
      /** Left, and nobody said yet what the customer got of it. */
      open: sum(out, ({ got, went }) => (got === null ? went : 0)),
      /** Without a name: it was made of others, or of old sheets. */
      packed: (await signed(
        changes.find(({ text }) => packsPallets(text.key)),
      )) ?? { at: line.packedAt ?? packedAtOf(pallet, jobId), by: null },
      /** Who checked the count when it was stored, if that was asked. */
      checked: await signed(
        changes.find(
          ({ text, undoneAt }) =>
            undoneAt === undefined && text.values.counted !== undefined,
        ),
      ),
      changes: await Promise.all(
        changes
          .filter((entry) => hasLine(entry, trips))
          .map(async (entry) => ({
            id: entry._id,
            at: entry.at,
            by: (await who(entry, entry.party)).name,
            text: entry.text,
            reason: entry.reason ?? null,
            undone:
              entry.undoneAt !== undefined && entry.undoneByUserId
                ? {
                    at: entry.undoneAt,
                    by: (await person(entry.undoneByUserId)).name,
                  }
                : null,
          })),
      ),
      /** It has more changes than are read here. */
      more,
    };
  };
}
