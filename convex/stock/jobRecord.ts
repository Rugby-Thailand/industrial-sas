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
import { ARRIVED_SHORT, isArrival } from "../model/stock/arrivals";
import { roundPieces } from "../model/stock/shipping";
import type { HistoryKind } from "./command";
import { jobOf, jobPallet, jobReader } from "./jobsReading";
import { packsPallets } from "./packing";
import { MACHINED } from "./palletJobs";
import { peopleReader } from "./people";
import { nextOf, pageArgs, pageOf } from "./productsShared";
import { dayOf, ofWarehouse, warehouseArgs } from "./shared";

type History = Doc<"stockHistory">;
type Line = Doc<"stockPalletLines">;

/** Pallets on one page of the answer. The whole record is read before it prints. */
const PALLETS = 10;
/** More changes than this of one pallet are not read. The paper says so then. */
const MAX_CHANGES = 100;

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

/**
 * Whether the paper has a line for a change. Packing, leaving and arriving are
 * in the row of the pallet already, unless they were taken back or pieces were
 * short: nothing that was corrected is left out.
 */
function hasLine({ kind, text, undoneAt }: History) {
  if (PLACES_ONLY.has(kind) || NOT_PIECES.has(text.key)) return false;
  if (undoneAt !== undefined || text.key === ARRIVED_SHORT) return true;
  return !(packsPallets(text.key) || kind === "SHIPPED" || isArrival(text.key));
}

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
    return {
      job: {
        ...(await jobReader(ctx, args.warehouseId)(job)),
        barcode: job.productBarcode ?? null,
        madeOn:
          job.madeOn ??
          (job.firstPackedAt === undefined
            ? null
            : dayOf(ctx, job.firstPackedAt)),
      },
      items: await Promise.all(lines.page.map(recordOf)),
      cursor: nextOf(lines),
    };
  },
});

function palletRecorder(ctx: TenantFunctionContext) {
  const person = peopleReader(ctx);
  // A truck is one change of all pallets that left with it.
  const entries = new Map<string, Promise<History | null>>();
  const entryOf = (id: Id<"stockHistory">) => {
    const entry =
      entries.get(id) ?? ctx.tenantDb.get<History>("stockHistory", id);
    entries.set(id, entry);
    return entry;
  };
  const signed = async (entry: History | undefined) =>
    entry ? { at: entry.at, by: (await person(entry.byUserId)).name } : null;
  return async (line: Line) => {
    const [pallet, { rows, truncated }] = await Promise.all([
      jobPallet(ctx, line),
      ctx.tenantDb
        .byIndex<Doc<"stockHistorySubjects">>(
          "stockHistorySubjects",
          "by_orgId_subject_at",
          [{ field: "subject", value: line.palletId }],
        )
        .upTo(MAX_CHANGES),
    ]);
    const changes = (
      await Promise.all(rows.map(({ historyId }) => entryOf(historyId)))
    ).flatMap((entry) => (entry ? [entry] : []));
    const standing = changes.filter(({ undoneAt }) => undoneAt === undefined);
    const missing = line.missing ?? 0;
    const sent = standing.filter(({ kind }) => kind === "SHIPPED").at(-1);
    return {
      ...pallet,
      /** What counts for the job after every correction. */
      came: roundPieces(line.pieces + line.left + missing),
      went: roundPieces(line.left + missing),
      wentAt: line.left || missing ? (line.leftAt ?? sent?.at ?? null) : null,
      /** Null: nobody said yet what the customer got of what left last. */
      arrived: standing.some(
        ({ at, text }) => isArrival(text.key) && at >= (sent?.at ?? 0),
      )
        ? line.left
        : null,
      packed: await signed(changes.find(({ text }) => packsPallets(text.key))),
      /** Who checked the count when it was stored, if that was asked. */
      checked: await signed(
        standing.find(({ text }) => text.values.counted !== undefined),
      ),
      changes: await Promise.all(
        changes.filter(hasLine).map(async (entry) => ({
          id: entry._id,
          at: entry.at,
          by: (await person(entry.byUserId)).name,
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
      more: truncated,
    };
  };
}
