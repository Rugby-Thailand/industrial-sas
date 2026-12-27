/**
 * The packing bay: a pallet is full, so it gets its number and its job. It
 * waits in the building until somebody stores it or puts it on a truck.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { toMakeOf } from "../model/stock/packJobs";
import { palletDigits } from "../model/stock/palletDigits";
import { roundPieces } from "../model/stock/shipping";
import { stockCommand, type StockChange } from "./command";
import { endJob, jobLineOf, mayEndJobs, type LastPallet } from "./followJobs";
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
import { labelReader, nextOf, pageArgs, pageOf } from "./productsShared";
import { productReader } from "./rules";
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

/** What the book calls a new pallet, one more without a job, and a recount. */
const PACKED = "pallets.packed";
const PACKED_LAST = "pallets.packedLast";
const PACKED_SPARE = "pallets.packedSpare";
const RECOUNTED = "pallets.recounted";
const MAKES_PALLETS = new Set([PACKED, PACKED_LAST, PACKED_SPARE]);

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
    return {
      job: await jobReader(ctx, args.warehouseId)(job),
      items: await Promise.all(lines.page.map((line) => jobPallet(ctx, line))),
      cursor: nextOf(lines),
    };
  },
});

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
    const undo = await undoOf(ctx, args.warehouseId, pallets);
    return {
      pallets: await Promise.all(
        pallets.map(async (pallet) => {
          const line = await jobLineOf(ctx, pallet._id);
          const job = line && (await jobOf(ctx, { ...args, ...line }));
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
              deliveryOn: job.deliveryOn,
              customer: await customer(job.customerId),
              ordered: job.ordered,
              here: job.here,
              left: job.left,
              /** "Pallet 3". Never "of 3": there can always be one more. */
              no: line.no,
              /** The day on the job's sheet, when it says one. */
              madeOn: job.madeOn ?? null,
            },
            /** Its pieces can still be set here: see `change`. */
            open: isOpen(pallet),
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
    const line = await jobLineOf(ctx, pallet._id);
    const job = line && (await jobOf(ctx, { ...args, ...line }));
    items.push({
      id: pallet._id,
      code: pallet.code,
      pieces: pallet.quantity,
      product: await label(pallet.productId),
      job: job && {
        number: job.number,
        customer: await customer(job.customerId),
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
      own.slice(0, -1).some(({ text }) => text.key !== RECOUNTED)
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
  const ends = [...entries.values()].some(({ endedJob }) => endedJob);
  if (ends && !(await mayEndJobs(ctx))) return null;
  return {
    ids: [...entries.values()]
      .sort((a, b) => b._creationTime - a._creationTime)
      .map(({ _id }) => _id),
    codes: [...codes.values()].sort(),
    /** Somebody said "the job is done" with one of them. */
    endedJob: ends,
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
  return Promise.all(
    (isRefusal(rows) ? [] : rows).map(async (pallet) => ({
      id: pallet._id,
      code: pallet.code,
      pieces: pallet.quantity,
      /** Null without a job. */
      no: (await jobLineOf(ctx, pallet._id))?.no ?? null,
      undone: isUndone(pallet),
    })),
  );
}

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

const packArgs = {
  ...writeArgs,
  jobId: v.id("stockPackJobs"),
  buildingId: v.id("storageBuildings"),
  /** Pieces of the job. 0 only when all of it is `spare`. */
  pieces: v.number(),
  /** More than this many too many are refused with `MORE_THAN_ORDERED`. */
  over: v.optional(v.number()),
  /** Pieces for a second pallet that stays here, without a job. */
  spare: v.optional(v.number()),
  last,
};
interface PackArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly jobId: Id<"stockPackJobs">;
  readonly buildingId: Id<"storageBuildings">;
  readonly pieces: number;
  readonly over?: number | undefined;
  readonly spare?: number | undefined;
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

async function pack(
  ctx: TenantFunctionContext,
  args: PackArgs,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, buildingId, pieces, spare } = args;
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
  const more = pieces ? moreThanOrdered(job, pieces, args.over) : null;
  if (more) return more;
  // Nobody types a lot at the bay. A product that needs one says so.
  const lot = await checkLot(ctx, warehouseId, product, undefined, products);
  if (lot && isRefusal(lot)) return lot;
  const all = { ...job, here: roundPieces(job.here + pieces) };
  const ended = args.last ? await endJob(ctx, all, args.last) : null;
  if (ended && isRefusal(ended)) return ended;

  const packedAt = Date.now();
  const palletIds = await insertPallets(ctx, {
    warehouseId,
    buildingId,
    productId,
    quantities: [...(pieces ? [pieces] : []), ...(spare ? [spare] : [])],
    lot,
    size: usualSize(product),
    packedAt,
    ofJob: pieces > 0,
  });
  const no = job.lastNo + 1;
  if (pieces) {
    // Only the number is given here. `followJobs` counts the pieces. And the
    // job keeps its `updatedAt`, so an open office page can still save.
    await ctx.tenantDb.insert("stockPalletLines", {
      warehouseId,
      palletId: palletIds[0]!,
      jobId: job._id,
      no,
      pieces: 0,
      left: 0,
      here: false,
    });
    await ctx.tenantDb.patch("stockPackJobs", job._id, { lastNo: no });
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
      key: ended ? PACKED_LAST : pieces ? PACKED : PACKED_SPARE,
      ...(ended ? { endedJob: ended } : {}),
      values: {
        pallets: codes.length,
        pallet: codes[0]!,
        product: product.name,
        job: job.number,
        ...(pieces ? { no } : {}),
        ...(codes[1] ? { spare: codes[1] } : {}),
      },
    },
  };
}

/** "Not full": other pieces than were said, while it still waits here. */
export const change = mutationWithOrg({
  args: {
    ...writeArgs,
    palletId: v.id("finishedGoodsPallets"),
    pieces: v.number(),
    over: v.optional(v.number()),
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

async function recount(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces: number;
    readonly over?: number | undefined;
    readonly rev?: number | undefined;
    readonly last?: LastPallet | undefined;
  },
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
  if (pieces === was) return refused("NOTHING_CHANGED");
  const line =
    pieces > was || args.last ? await jobLineOf(ctx, palletId) : null;
  let ended: Awaited<ReturnType<typeof endJob>> = null;
  if (line) {
    const job = await ctx.tenantDb.getX<Job>("stockPackJobs", line.jobId);
    const others = { ...job, here: roundPieces(job.here - line.pieces) };
    const more = pieces > was && moreThanOrdered(others, pieces, args.over);
    if (more) return more;
    const all = { ...job, here: roundPieces(others.here + pieces) };
    // The job was done with this pallet, and still is with fewer on it.
    if (args.last) ended = await endJob(ctx, all, args.last);
    if (ended && isRefusal(ended)) return ended;
  }
  await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
    quantity: pieces,
    ...stamp(ctx),
  });
  return {
    documentId: palletId,
    event: {
      buildingId,
      kind: "CORRECTED",
      key: RECOUNTED,
      ...(ended ? { endedJob: ended } : {}),
      values: {
        pallet: name,
        from: was,
        to: pieces,
        unit: product?.unit ?? "",
      },
    },
  };
}
