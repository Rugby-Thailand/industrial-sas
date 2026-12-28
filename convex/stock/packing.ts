/**
 * The packing bay: a pallet is full, so it gets its number and its job. It
 * waits in the building until somebody stores it or puts it on a truck.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { jobPieces } from "../lib/inventorySchemaValidators";
import { inventoryWriter } from "../lib/inventoryWriter";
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
import { packedOf, toMakeOf } from "../model/stock/packJobs";
import { palletDigits } from "../model/stock/palletDigits";
import {
  goodsOf,
  isShared,
  MAX_JOBS,
  piecesOf,
  sameParts,
  totalOf,
} from "../model/stock/palletParts";
import { stickerStyle } from "../model/stock/prints";
import { roundPieces } from "../model/stock/shipping";
import { stockCommand, type StockChange } from "./command";
import { floorReader } from "./customerFloor";
import {
  endJob,
  mayEndJobs,
  openShortJob,
  type LastPallet,
  type OrderChange,
} from "./followJobs";
import { checkLot } from "./handlingLots";
import {
  buildingWith,
  isRefusal,
  isStored,
  palletRows,
  palletsHere,
  piecesOk,
} from "./handlingPallets";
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
  MACHINED,
  MACHINED_COUNTED,
  numberOnJob,
  ownerReader,
  partsOf,
  partsText,
  RECOUNTED,
  RECOUNTED_SHARED,
  sharesToCount,
  strangerAmong,
  type Part,
} from "./palletJobs";
import { labelReader, nextOf, pageArgs, pageOf } from "./productsShared";
import { askPrint, baysOf } from "./prints";
import { productReader, stockRules, stockSettingsRow } from "./rules";
import { seating } from "./seating";
import {
  buildingOf,
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";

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
 * the same customer. Empty while this job still fills whole pallets.
 */
async function matchesOf(ctx: TenantFunctionContext, job: Job) {
  const toMake = toMakeOf(job);
  if (job.status !== "OPEN" || !job.productId) return [];
  if (toMake <= 0 || toMake >= job.perPallet) return [];
  const { rows } = await ctx.tenantDb
    .byIndex<Job>(
      "stockPackJobs",
      "by_orgId_warehouseId_customerId_status_deliveryOn",
      [
        { field: "warehouseId", value: job.warehouseId },
        { field: "customerId", value: job.customerId },
        { field: "status", value: "OPEN" },
      ],
    )
    .upTo(LOOKED_AT);
  return rows
    .filter((other) => fitsWith(job, other) && toMakeOf(other) > 0)
    .slice(0, OFFERED)
    .map((other) => ({
      id: other._id,
      number: other.number,
      deliveryOn: other.deliveryOn,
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
              /** The first day, when it is for more than one job. */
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

/** How many are listed, and how many numbers are tried for them. */
const FOUND = 8;
const TRIED = 100;
/** Pallet numbers have at least this many digits (`nextPalletCodes`). */
const DIGITS = 6;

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

/** Up to five pallets in stock whose number ends in these digits. */
export async function palletsEndingIn(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Id<"warehouses"> },
  text: string,
) {
  const digits = palletDigits(text);
  if (!digits) return [];
  const counter = await ctx.tenantDb
    .byIndex<Doc<"finishedGoodsCounters">>(
      "finishedGoodsCounters",
      "by_orgId_warehouseId",
      [{ field: "warehouseId", value: args.warehouseId }],
    )
    .unique();
  const last = counter?.palletSequence ?? 0;
  const label = labelReader(ctx, args.warehouseId);
  const customer = signedCustomerReader(ctx);
  const owner = ownerReader(ctx);
  const items = [];
  for (const number of endingIn(digits, last)) {
    const [pallet] = await ctx.tenantDb
      .byIndex<Pallet>("finishedGoodsPallets", "by_orgId_warehouseId_code", [
        { field: "warehouseId", value: args.warehouseId },
        {
          field: "code",
          value: `P-${String(number).padStart(DIGITS, "0")}`,
        },
      ])
      .take(1);
    if (!pallet || palletState(pallet) === "gone") continue;
    const own = await owner(pallet);
    items.push({
      id: pallet._id,
      code: pallet.code,
      pieces: pallet.quantity,
      product: await label(pallet.productId),
      job: own && {
        number: own.job.number,
        /** So many other jobs share it. */
        more: own.all.length - 1,
        customer: await customer(own.job.customerId),
      },
    });
    if (items.length === FOUND) break;
  }
  return items;
}

/**
 * The numbers up to `last` that end in these digits: the number itself first,
 * because that is mostly meant, then the newest.
 */
function endingIn(digits: string, last: number) {
  const typed = Number(digits);
  const step = 10 ** digits.length;
  const numbers = typed > 0 && typed <= last ? [typed] : [];
  for (
    let number = Math.floor((last - typed) / step) * step + typed;
    number > typed && numbers.length < TRIED;
    number -= step
  )
    numbers.push(number);
  return numbers;
}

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
      !MAKES_PALLETS.has(made.text.key) ||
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
    const made = items.find(({ text }) => MAKES_PALLETS.has(text.key));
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
 * Asks once, with the number the packer has to agree to: `over` is what they
 * agreed to, and no more than that goes through.
 */
function moreThanOrdered(
  job: Pick<Job, "ordered" | "here" | "left">,
  pieces: number,
  over = 0,
): StockRefusal | null {
  const more = roundPieces(pieces - toMakeOf(job));
  return more > over
    ? refused("MORE_THAN_ORDERED", { more, ordered: job.ordered }, "pieces")
    : null;
}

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

/** More of one of several jobs than can be on this pallet. */
const jobNeedsFewer = (job: Job, most: number, field: string) =>
  refused("JOB_NEEDS_FEWER", { job: job.number, pieces: most }, field);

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

interface RecountArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly palletId: Id<"finishedGoodsPallets">;
  readonly pieces: number;
  readonly over?: number | undefined;
  readonly jobs?: readonly Part[] | undefined;
  readonly rev?: number | undefined;
  readonly last?: LastPallet | undefined;
}

async function recount(
  ctx: TenantFunctionContext,
  args: RecountArgs,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, palletId, pieces } = args;
  const { places } = seating(ctx, warehouseId);
  const here = await palletsHere(ctx, args, [palletId], places);
  if (isRefusal(here)) return here;
  const item = here[0]!;
  const { pallet } = item;
  const { code: name, quantity: was } = pallet;
  if (args.rev !== undefined && args.rev !== pallet.updatedAt)
    return refused("CHANGED_MEANWHILE", { pallet: name });
  // Its place counts on what stands there: it is corrected on the map.
  if (isStored(item)) return refused("PALLET_IS_STORED", { pallet: name });
  if (pallet.shipmentId) return refused("PALLET_BOOKED", { pallet: name });
  const buildingId = buildingWith(item);
  if (!buildingId) return refused("PALLET_NOT_PLACED", { pallet: name });
  const product = await productReader(ctx, warehouseId)(pallet.productId);
  if (!piecesOk(pieces, product?.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  const parts = await partsOf(ctx, pallet);
  const shared = isShared(pallet);
  if (shared && !args.jobs)
    return refused("SAY_WHICH_JOB", { pallet: name }, "jobs");
  const now = partsSaid(parts, args, product?.unit);
  if (!now) return refused("PIECES_INVALID", undefined, "pieces");
  const { jobs } = goodsOf(now);
  const goods = { quantity: pieces, jobs };
  if (pieces === was && sameParts(pallet, goods))
    return refused("NOTHING_CHANGED");
  const differ = await strangerAmong(ctx, now);
  if (differ) return refused("JOBS_DO_NOT_MATCH", differ);
  // What is said of its end is about the job that was said first.
  const about =
    args.jobs?.[0]?.jobId ?? now.find((part) => part.pieces > 0)?.jobId;
  // The order of a job only changes when all of them can be as they were said.
  let done: { readonly job: Job; readonly last: LastPallet } | undefined;
  const cameOff: Job[] = [];
  for (const [i, { jobId, pieces: some }] of now.entries()) {
    const had = parts[i]!.pieces;
    const last = jobId === about ? args.last : undefined;
    if (some === had && !last) continue;
    const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
    const others = { ...job, here: roundPieces(job.here - had) };
    // Of one of several nobody is asked: the office can order more.
    const several = shared || isShared(goods);
    const more =
      some > had && moreThanOrdered(others, some, several ? 0 : args.over);
    if (more)
      return several ? jobNeedsFewer(job, toMakeOf(others), "jobs") : more;
    const all = { ...job, here: roundPieces(others.here + some) };
    // The job was done with this pallet, and still is with fewer on it. With
    // nothing packed at all it is not.
    if (last && packedOf(all) > 0) done = { job: all, last };
    else if (had > 0 && some === 0) cameOff.push(job);
  }
  const ended = done ? await endJob(ctx, done.job, done.last) : null;
  if (ended && isRefusal(ended)) return ended;
  const openedJobs: OrderChange[] = [];
  for (const job of cameOff) {
    const opened = await openShortJob(ctx, job);
    if (opened) openedJobs.push(opened);
  }
  await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
    quantity: pieces,
    jobs,
    ...stamp(ctx),
  });
  return {
    documentId: palletId,
    event: {
      buildingId,
      kind: "CORRECTED",
      key: shared ? RECOUNTED_SHARED : RECOUNTED,
      ...(ended ? { endedJob: ended } : {}),
      openedJobs,
      values: {
        pallet: name,
        from: was,
        to: pieces,
        unit: product?.unit ?? "",
        ...(shared ? { jobs: await partsText(ctx, now) } : {}),
      },
    },
  };
}

/**
 * The parts of a pallet with these pieces on it. Null: what was said does not
 * add up, says a job twice, or is of one that is not on it. One job alone gets
 * them all.
 */
function partsSaid(
  parts: readonly Part[],
  { pieces, jobs }: Pick<RecountArgs, "pieces" | "jobs">,
  unit: string | undefined,
): readonly Part[] | null {
  if (!parts.length) return parts;
  const alone = parts.find((part) => part.pieces > 0)?.jobId;
  const said = jobs ?? (alone ? [{ jobId: alone, pieces }] : []);
  const ok =
    new Set(said.map(({ jobId }) => jobId)).size === said.length &&
    said.every(
      (one) =>
        (one.pieces === 0 || piecesOk(one.pieces, unit)) &&
        parts.some(({ jobId }) => jobId === one.jobId),
    );
  const now = parts.map(({ jobId }) => ({
    jobId,
    pieces: piecesOf(said, jobId),
  }));
  return ok && totalOf(now) === pieces ? now : null;
}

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

async function machined(
  ctx: TenantFunctionContext,
  args: Omit<RecountArgs, "pieces"> & {
    readonly pieces?: number | undefined;
    readonly next: NextChoice;
    readonly rev: number;
  },
): Promise<StockRefusal | StockChange> {
  const { warehouseId, palletId, pieces } = args;
  const { places } = seating(ctx, warehouseId);
  const here = await palletsHere(ctx, args, [palletId], places);
  if (isRefusal(here)) return here;
  const item = here[0]!;
  const { pallet } = item;
  const { code: name, quantity: was } = pallet;
  // Two machines can scan one pallet: the second reads the new sign first.
  if (args.rev !== pallet.updatedAt)
    return refused("CHANGED_MEANWHILE", { pallet: name });
  const buildingId = buildingWith(item);
  if (!buildingId) return refused("PALLET_NOT_PLACED", { pallet: name });
  const { nextSigns } = await stockRules(ctx, warehouseId);
  const next = nextSigns.find((sign) => sign === args.next);
  if (args.next !== "READY" && !next)
    return refused("SIGN_IS_OFF", undefined, "next");
  const before = nextSignOf(nextSigns, pallet);
  const all = pieces ?? was;
  let recounted = all !== was;
  // Said parts are checked, also when the total is the one it has.
  if (args.jobs) {
    const parts = await partsOf(ctx, pallet);
    const product = await productReader(ctx, warehouseId)(pallet.productId);
    const said = { pieces: all, jobs: args.jobs };
    const now = partsSaid(parts, said, product?.unit);
    if (!now || (!parts.length && args.jobs.length))
      return refused("PIECES_INVALID", undefined, "pieces");
    recounted ||= now.some((part, i) => part.pieces !== parts[i]!.pieces);
  }
  if (!recounted && (next ?? null) === before)
    return refused("NOTHING_CHANGED");
  const counted = recounted
    ? await recount(ctx, { ...args, pieces: all })
    : null;
  if (counted && isRefusal(counted)) return counted;
  await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
    next,
    ...stamp(ctx),
  });
  return {
    documentId: palletId,
    event: {
      buildingId,
      kind: "CORRECTED",
      key: counted ? MACHINED_COUNTED : MACHINED,
      openedJobs: counted?.event?.openedJobs,
      values: {
        ...counted?.event?.values,
        pallet: name,
        before: before ?? "READY",
        after: next ?? "READY",
      },
    },
  };
}
