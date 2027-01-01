/**
 * The packing bay: a pallet is full, so it gets its number and its job. It
 * waits in the building until somebody stores it or puts it on a truck.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { jobPieces } from "../lib/inventorySchemaValidators";
import { inventoryWriter } from "../lib/inventoryWriter";
import { customerPalletJobsByDay, undatedPalletJobs } from "../lib/palletJobs";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  NEXT_SIGNS,
  nextSignOf,
  type NextChoice,
} from "../model/stock/nextSigns";
import { toMakeOf } from "../model/stock/packJobs";
import { goodsOf, MAX_JOBS } from "../model/stock/palletParts";
import { stickerStyle } from "../model/stock/prints";
import { roundPieces } from "../model/stock/shipping";
import { stockCommand, type StockChange } from "./command";
import { floorReader } from "./customerFloor";
import { endJob, mayEndJobs, type LastPallet } from "./followJobs";
import { checkLot } from "./handlingLots";
import { isRefusal, palletRows, piecesOk } from "./handlingPallets";
import { palletState } from "./handlingPages";
import { insertPallets, usualSize } from "./handlingStock";
import { pageAbout } from "./historyEntries";
import {
  jobOf,
  jobPallet,
  jobReader,
  signedCustomerReader,
} from "./jobsReading";
import {
  isBayRecount,
  numberOnJob,
  ownerReader,
  sharesToCount,
  type Part,
} from "./palletJobs";
import { labelReader, nextOf, pageArgs, pageOf } from "./productsShared";
import { askPrint, baysOf } from "./prints";
import { productReader, stockRules, stockSettingsRow } from "./rules";
import {
  buildingOf,
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { palletsEndingIn } from "./packingFind";
import {
  moreThanOrdered,
  jobNeedsFewer,
  recount,
  machined,
} from "./packingRecount";

type Job = Doc<"stockPackJobs">;
type Line = Doc<"stockPalletLines">;
type Pallet = Doc<"finishedGoodsPallets">;

/** What the book calls a new pallet, of one job, of several, and of none. */
const PACKED = "pallets.packed";
const PACKED_LAST = "pallets.packedLast";
const PACKED_SHARED = "pallets.packedShared";
const PACKED_SPARE = "pallets.packedSpare";
const MAKES_PALLETS = new Set([
  PACKED,
  PACKED_LAST,
  PACKED_SHARED,
  PACKED_SPARE,
]);
export const packsPallets = (key: string) => MAKES_PALLETS.has(key);

/** One job and its pallets, the newest first. */
export const bay = queryWithOrg({
  // From the address of the page or the phone's memory: it may be gone.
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
      .page({ ...pageOf(args), order: "desc" });
    const { flow, nextSigns } = await stockRules(ctx, args.warehouseId);
    return {
      /** The machine signs to choose from, and whether Full asks. */
      next: { signs: nextSigns, must: flow.next === "must" },
      job: await jobReader(ctx, args.warehouseId)(job),
      items: await Promise.all(lines.page.map((line) => jobPallet(ctx, line))),
      cursor: nextOf(lines),
      matches: await matchesOf(ctx, job),
    };
  },
});

/** So many open jobs of a customer are looked at, and so many are offered. */
const LOOKED_AT = 200;
const OFFERED = 8;

/**
 * Jobs whose pieces fit on the last pallet of this one: the same product for
 * the same customer. Empty while this job still fills whole pallets. What is
 * kept without a day is not offered to stand with what leaves on one.
 */
async function matchesOf(ctx: TenantFunctionContext, job: Job) {
  const toMake = toMakeOf(job);
  if (job.status !== "OPEN" || !job.productId) return [];
  if (toMake <= 0 || toMake >= job.perPallet) return [];
  const { warehouseId, customerId } = job;
  const { rows } = await (
    job.deliveryOn === undefined
      ? undatedPalletJobs(ctx.tenantDb, warehouseId, customerId)
      : customerPalletJobsByDay(ctx.tenantDb, warehouseId, customerId)
  ).upTo(LOOKED_AT);
  return rows
    .filter((other) => fitsWith(job, other) && toMakeOf(other) > 0)
    .slice(0, OFFERED)
    .map((other) => ({
      id: other._id,
      number: other.number,
      deliveryOn: other.deliveryOn ?? null,
      toMake: toMakeOf(other),
    }));
}

/** Pieces of both can stand on one pallet. */
const fitsWith = (job: Job, other: Job) =>
  other._id !== job._id &&
  other.productId === job.productId &&
  other.customerId === job.customerId;

/** What is written on the stickers of these pallets, in the order given. */
export const stickers = queryWithOrg({
  args: {
    ...warehouseArgs,
    palletIds: v.array(v.id("finishedGoodsPallets")),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const pallets = await palletRows(ctx, args.warehouseId, args.palletIds);
    if (isRefusal(pallets)) return null;
    const label = labelReader(ctx, args.warehouseId);
    const customer = signedCustomerReader(ctx);
    const owner = ownerReader(ctx);
    const undo = await undoOf(ctx, args.warehouseId, pallets);
    const { nextSigns } = await stockRules(ctx, args.warehouseId);
    const floor = floorReader(ctx, args.warehouseId);
    return {
      sticker: stickerStyle(await stockSettingsRow(ctx, args.warehouseId)),
      signs: nextSigns,
      pallets: await Promise.all(
        pallets.map(async (pallet) => {
          const own = await owner(pallet);
          const job = own && own.job;
          const product = await label(pallet.productId);
          return {
            id: pallet._id,
            rev: pallet.updatedAt,
            code: pallet.code,
            pieces: pallet.quantity,
            packedAt: pallet.packedAt ?? pallet.createdAt,
            product,
            /** What the bars say: the customer's own code, or ours. */
            barcode: job?.productBarcode?.trim() || product.sku,
            job: job && {
              id: job._id,
              number: job.number,
              /**
               * The first day, when it is for more than one job. Null: it is
               * kept for the customer until they need it.
               */
              deliveryOn: own.day,
              customer: await customer(job.customerId),
              ordered: job.ordered,
              here: job.here,
              left: job.left,
              /** "Pallet 3". Never "of 3": there can always be one more. */
              no: own.no,
              /** The day on the job's sheet, when it says one. */
              madeOn: job.madeOn ?? null,
              /** This customer wants the old paper sheet beside the sticker. */
              sheet: await floor.sheet(job.customerId),
            },
            /** The jobs that share it, the one above first. */
            shares: sharesToCount(own),
            /** Its pieces can still be set here: see `change`. */
            open: isOpen(pallet),
            /** It is in the warehouse, so it can go to a machine. */
            here: ["waiting", "reserved", "stored"].includes(
              palletState(pallet),
            ),
            /** Its sign. Null: the business uses none. */
            next: nextSigns.length
              ? (nextSignOf(nextSigns, pallet) ?? ("READY" as const))
              : null,
            undone: isUndone(pallet),
          };
        }),
      ),
      undo,
      together: await madeWith(
        ctx,
        args.warehouseId,
        undo ? pallets : pallets.filter(isUndone),
      ),
    };
  },
});

/**
 * For a sticker that is torn off: the pallets whose number ends in what was
 * typed, "418" for P-000418. Pallets that are gone need no sticker.
 */
export const find = queryWithOrg({
  args: { ...warehouseArgs, text: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    return { items: await palletsEndingIn(ctx, args, args.text) };
  },
});

const isOpen = (pallet: Pallet) =>
  ["waiting", "reserved"].includes(palletState(pallet)) && !pallet.shipmentId;

const isUndone = ({ retirementKind }: Pallet) => retirementKind === "UNDONE";

/** More changes than this were not all made at the bay. */
const MAX_BACK = 20;

/**
 * The changes that made these pallets, the newest first: taking them back in
 * this order removes the pallets again. Null once something else happened to
 * one of them. A pallet that was made together with one goes with it.
 */
async function undoOf(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallets: readonly Pallet[],
) {
  const entries = new Map<string, Doc<"stockHistory">>();
  const codes = new Map<string, string>();
  const waiting = [...pallets];
  for (let pallet = waiting.shift(); pallet; pallet = waiting.shift()) {
    if (codes.has(pallet._id)) continue;
    if (!isOpen(pallet)) return null;
    codes.set(pallet._id, pallet.code);
    const { items } = await pageAbout(ctx, warehouseId, pallet._id, {
      limit: MAX_BACK,
    });
    const own = items.filter(({ undoneAt }) => undoneAt === undefined);
    const made = own.at(-1);
    if (
      !made ||
      !packsPallets(made.text.key) ||
      // What a machine said stays: taking Full back would lose its sign.
      own.slice(0, -1).some(({ text }) => !isBayRecount(text.key))
    )
      return null;
    for (const entry of own) entries.set(entry._id, entry);
    const others = made.palletIds.filter((id) => !codes.has(id));
    if (!others.length) continue;
    const together = await palletRows(ctx, warehouseId, others);
    if (isRefusal(together)) return null;
    waiting.push(...together);
  }
  // The job would ask for more again, and that is for who may end it.
  const ended = [...entries.values()].flatMap(
    ({ endedJob }) => endedJob?.jobId ?? [],
  )[0];
  if (ended && !(await mayEndJobs(ctx))) return null;
  return {
    ids: [...entries.values()]
      .sort((a, b) => b._creationTime - a._creationTime)
      .map(({ _id }) => _id),
    codes: [...codes.values()].sort(),
    /** The job of which somebody said "it is done" with one of them. */
    endedJob: ended ?? null,
  };
}

/**
 * The other pallets of the same tap, which nobody asked for here. Undo takes
 * them as well, or took them, so their stickers are thrown away too.
 */
async function madeWith(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallets: readonly Pallet[],
) {
  const asked = new Set(pallets.map(({ _id }) => _id));
  const others = new Set<Id<"finishedGoodsPallets">>();
  for (const { _id } of pallets) {
    const { items } = await pageAbout(ctx, warehouseId, _id, {
      limit: MAX_BACK,
    });
    const made = items.find(({ text }) => packsPallets(text.key));
    for (const id of made?.palletIds ?? []) if (!asked.has(id)) others.add(id);
  }
  const rows = await palletRows(ctx, warehouseId, [...others]);
  const owner = ownerReader(ctx);
  return Promise.all(
    (isRefusal(rows) ? [] : rows).map(async (pallet) => ({
      id: pallet._id,
      code: pallet.code,
      pieces: pallet.quantity,
      /** Null without a job. */
      no: (await owner(pallet))?.no ?? null,
      undone: isUndone(pallet),
    })),
  );
}

const nextChoice = v.union(
  ...NEXT_SIGNS.map((sign) => v.literal(sign)),
  v.literal("READY"),
);

/**
 * "The job is done": this was its last pallet. So much is packed with it, of
 * so many ordered, as the packer was told. Needs the right to plan work.
 */
const last = v.optional(v.object({ packed: v.number(), ordered: v.number() }));

/** How many pieces are of which job. */
const jobParts = v.optional(jobPieces);

const packArgs = {
  ...writeArgs,
  jobId: v.id("stockPackJobs"),
  buildingId: v.id("storageBuildings"),
  /** Pieces of the job. 0 only when all of it is `spare`. */
  pieces: v.number(),
  /**
   * More than this many too many are refused with `MORE_THAN_ORDERED`. It
   * counts for a pallet of one job only.
   */
  over: v.optional(v.number()),
  /** Pieces for a second pallet that stays here, without a job. */
  spare: v.optional(v.number()),
  /** Pieces of other jobs that stand on the same pallet, besides `pieces`. */
  also: jobParts,
  /** The machine it goes to next. Left out: ready, unless that is asked. */
  next: v.optional(nextChoice),
  /** The packing bay it is packed at. */
  bay: v.optional(v.string()),
  /** The bay whose station prints the sticker. Left out: the phone does. */
  printAt: v.optional(v.string()),
  last,
};
interface PackArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly jobId: Id<"stockPackJobs">;
  readonly buildingId: Id<"storageBuildings">;
  readonly pieces: number;
  readonly over?: number | undefined;
  readonly spare?: number | undefined;
  readonly also?: readonly Part[] | undefined;
  readonly next?: NextChoice | undefined;
  readonly bay?: string | undefined;
  readonly printAt?: string | undefined;
  readonly last?: LastPallet | undefined;
}

/** The pallet is full: it gets a number, and it waits in the building. */
export const full = mutationWithOrg({
  args: packArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPackJobs", id: (args) => args.jobId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.packing.full", "stockPackJobs", (inner) =>
      pack(inner, args),
    ),
});

/** The other jobs of a pallet, when their pieces may stand on it with `job`. */
async function jobsWith(
  ctx: TenantFunctionContext,
  { warehouseId, pieces }: PackArgs,
  job: Job,
  also: readonly Part[],
  unit: string | undefined,
): Promise<readonly Job[] | StockRefusal> {
  if (also.length >= MAX_JOBS)
    return refused("TOO_MANY_JOBS", { most: MAX_JOBS });
  if (also.length && !pieces)
    return refused("PIECES_INVALID", undefined, "pieces");
  const others: Job[] = [];
  for (const { jobId, pieces: some } of also) {
    const other = await jobOf(ctx, { warehouseId, jobId });
    if (!other) return refused("JOB_NOT_FOUND");
    if (!fitsWith(job, other) || others.some(({ _id }) => _id === jobId))
      return refused("JOBS_DO_NOT_MATCH", {
        job: job.number,
        other: other.number,
      });
    if (other.status !== "OPEN")
      return refused("JOB_CLOSED", { job: other.number });
    if (!piecesOk(some, unit))
      return refused("PIECES_INVALID", undefined, "also");
    if (some > toMakeOf(other))
      return jobNeedsFewer(other, toMakeOf(other), "also");
    others.push(other);
  }
  return others;
}

async function pack(
  ctx: TenantFunctionContext,
  args: PackArgs,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, buildingId, pieces, spare, also = [] } = args;
  const job = await jobOf(ctx, args);
  if (!job) return refused("JOB_NOT_FOUND");
  if (job.status !== "OPEN") return refused("JOB_CLOSED", { job: job.number });
  const building = await buildingOf(ctx, args);
  if (building?.status !== "ACTIVE") return refused("BUILDING_NOT_FOUND");
  const { productId } = job;
  if (!productId) return refused("JOB_NEEDS_PRODUCT", { job: job.number });
  const products = productReader(ctx, warehouseId);
  const product = await products(productId);
  if (!product) return refused("PRODUCT_NOT_FOUND");
  if (!(pieces === 0 && spare) && !piecesOk(pieces, product.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  if (spare !== undefined && !piecesOk(spare, product.unit))
    return refused("PIECES_INVALID", undefined, "spare");
  const others = await jobsWith(ctx, args, job, also, product.unit);
  if (isRefusal(others)) return others;
  const goods = goodsOf([{ jobId: job._id, pieces }, ...also]);
  if (others.length && !piecesOk(goods.quantity, product.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  // Of one of several nobody is asked: the office can order more.
  const more = pieces
    ? moreThanOrdered(job, pieces, others.length ? 0 : args.over)
    : null;
  if (more)
    return others.length ? jobNeedsFewer(job, toMakeOf(job), "pieces") : more;
  const { flow, nextSigns } = await stockRules(ctx, warehouseId);
  if (flow.next === "must" && nextSigns.length && !args.next)
    return refused("SAY_WHAT_NEXT", undefined, "next");
  // A sign that was switched off meanwhile counts as ready anyway.
  const next = nextSigns.find((sign) => sign === args.next);
  // Nobody types a lot at the bay. A product that needs one says so.
  const lot = await checkLot(ctx, warehouseId, product, undefined, products);
  if (lot && isRefusal(lot)) return lot;
  const all = { ...job, here: roundPieces(job.here + pieces) };
  const ended = args.last ? await endJob(ctx, all, args.last) : null;
  if (ended && isRefusal(ended)) return ended;

  const bay = args.bay
    ? (await baysOf(ctx, warehouseId)).find(({ id }) => id === args.bay)?.id
    : undefined;
  const packedAt = Date.now();
  const palletIds = await insertPallets(ctx, {
    warehouseId,
    buildingId,
    productId,
    quantities: [
      ...(pieces ? [goods.quantity] : []),
      ...(spare ? [spare] : []),
    ],
    lot,
    size: usualSize(product),
    packedAt,
    ...(pieces ? { ofJob: true, jobs: goods.jobs } : {}),
    next,
    bay,
  });
  // In the same write, so it prints even if the phone loses its signal.
  if (args.printAt) await askPrint(ctx, warehouseId, args.printAt, palletIds);
  let no = 0;
  if (pieces) {
    const pallet = { _id: palletIds[0]!, warehouseId };
    no = await numberOnJob(ctx, pallet, job._id);
    for (const { _id } of others) await numberOnJob(ctx, pallet, _id);
  }
  const codes = await Promise.all(
    palletIds.map(async (id) => {
      const { code } = await ctx.tenantDb.getX<Pallet>(
        "finishedGoodsPallets",
        id,
      );
      return code;
    }),
  );
  return {
    documentId: job._id,
    answer: { palletIds },
    event: {
      buildingId,
      kind: "RECEIVED",
      key: others.length
        ? PACKED_SHARED
        : ended
          ? PACKED_LAST
          : pieces
            ? PACKED
            : PACKED_SPARE,
      ...(ended ? { endedJob: ended } : {}),
      values: {
        pallets: codes.length,
        pallet: codes[0]!,
        product: product.name,
        job: job.number,
        ...(pieces ? { no } : {}),
        ...(codes[1] ? { spare: codes[1] } : {}),
        ...(others.length
          ? {
              last: ended ? "yes" : "no",
              others: others.map(({ number }) => number).join(", "),
            }
          : {}),
      },
    },
  };
}

/** "Not full": other pieces than were said, while it still waits here. */
export const change = mutationWithOrg({
  args: {
    ...writeArgs,
    palletId: v.id("finishedGoodsPallets"),
    /** All that is on it. */
    pieces: v.number(),
    over: v.optional(v.number()),
    /** Of which jobs they are. Needed when several share the pallet. */
    jobs: jobParts,
    /** The `rev` of the pallet that was changed. */
    rev: v.optional(v.number()),
    last,
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "finishedGoodsPallets", id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.packing.change",
      "finishedGoodsPallets",
      (inner) => recount(inner, args),
    ),
});

/**
 * At a machine: what comes next for the pallet, or that it is finished. It
 * keeps its number. Fewer pieces after the machine are said with it, by the
 * rules of `change`, and both are one entry in the book.
 */
export const machineDone = mutationWithOrg({
  args: {
    ...writeArgs,
    palletId: v.id("finishedGoodsPallets"),
    next: nextChoice,
    /** The `rev` of the pallet that was looked at. */
    rev: v.number(),
    /** All that is on it now. Left out: nobody said another number. */
    pieces: v.optional(v.number()),
    over: v.optional(v.number()),
    jobs: jobParts,
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "finishedGoodsPallets", id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.packing.machineDone",
      "finishedGoodsPallets",
      (inner) => machined(inner, args),
    ),
});
