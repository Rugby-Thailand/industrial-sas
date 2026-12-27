/**
 * An old paper sheet becomes a pallet. A job goes over with all of its sheets
 * that are here, or with none: one sheet that stays would leave the job on
 * paper and on pallets at once. Each sheet becomes a pallet with its pieces
 * and the moment it was scanned, and waits in its building. Its old spot is
 * where it is probably found, not a claim that it was put there.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { resolveExactCustomerMatch } from "../customers";
import { command } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { palletJobByNumber, sheetsHere } from "../lib/palletJobs";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { customerPartKey } from "../model/customers/partNumbers";
import { JOB_TICKET_CODE_LIMITS } from "../model/finishedGoods/jobTicketCodes";
import {
  codesText,
  inSpotOrder,
  MAX_SHEETS,
  orderedAtFirst,
  orderedChoices,
  piecesOnSheet,
  type SheetSpot,
} from "../model/stock/oldSheets";
import { numberKey } from "../model/stock/packJobs";
import { roundPieces } from "../model/stock/shipping";
import { recordedChange, type StockChange, type StockOutcome } from "./command";
import { checkLot } from "./handlingLots";
import { isRefusal, piecesOk } from "./handlingPallets";
import { insertPallets, usualSize } from "./handlingStock";
import { whyNotUndo } from "./historyUndo";
import { dayOk, insertJob, jobProblem } from "./jobs";
import { jobReader, signedCustomerReader } from "./jobsReading";
import { sheetOf, voidSheets, type Sheet, type Taken } from "./oldSheets";
import { numberOnJob, type JobId } from "./palletJobs";
import { mayRead } from "./people";
import { readOnce } from "./readOnce";
import { productReader, stockRules } from "./rules";
import {
  ofWarehouse,
  refused,
  rollBack,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";

type Building = Doc<"storageBuildings">;
type Warehouse = Id<"warehouses">;

/** What the book says of it. */
const FROM_SHEETS = "pallets.fromSheets";
const MAX_BUILDINGS = 100;
/** More sheets of one number are counted no further. */
const MAX_COUNTED = 300;

/** Whoever makes pallets of sheets also takes the sheets off the list. */
const mayTakeSheets = (ctx: TenantFunctionContext) =>
  mayRead(ctx, CODE.scanRecords.update);

const isNumber = (number: string) =>
  numberKey(number) !== "" &&
  number.trim().length <= JOB_TICKET_CODE_LIMITS.factoryOrder;

/** Where a sheet says its pallet stands, as far as that is still there. */
interface Stands extends SheetSpot {
  /** Null: nobody knows, or that building is not used any more. */
  readonly buildingId: Id<"storageBuildings"> | null;
  /** A spot that still exists. */
  readonly spotId: Id<"locations"> | null;
}

async function buildingsHere(ctx: TenantFunctionContext, id: Warehouse) {
  const { rows } = await ctx.tenantDb
    .byIndex<Building>("storageBuildings", "by_orgId_warehouseId_status_code", [
      { field: "warehouseId", value: id },
      { field: "status", value: "ACTIVE" },
    ])
    .upTo(MAX_BUILDINGS);
  return new Map(rows.map((row) => [row._id, row]));
}

async function standsOn(
  ctx: TenantFunctionContext,
  buildings: Awaited<ReturnType<typeof buildingsHere>>,
  sheet: Sheet,
): Promise<Stands> {
  const location =
    sheet.mapped && sheet.locationId
      ? await ctx.tenantDb.get<Doc<"locations">>("locations", sheet.locationId)
      : null;
  const spot =
    location?.warehouseId === sheet.warehouseId && location.status === "ACTIVE"
      ? location
      : null;
  const building = buildings.get(spot?.buildingId ?? sheet.buildingId!) ?? null;
  return {
    buildingId: building?._id ?? null,
    building: building?.code ?? "",
    spotId: building && spot ? spot._id : null,
    spot: building && spot ? spot.code : "",
    at: sheet.createdAt,
  };
}

/** Pieces of this job that left on paper. Null: a sheet does not say it. */
async function goneOnPaper(
  ctx: TenantFunctionContext,
  warehouseId: string,
  number: string,
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Sheet>("finishedGoodsJobScans", "by_orgId_warehouseId_numberKey", [
      { field: "warehouseId", value: warehouseId },
      { field: "numberKey", value: numberKey(number) },
    ])
    .upTo(MAX_COUNTED);
  const pieces = rows
    .filter(({ voided, shippedAt }) => !voided && shippedAt !== undefined)
    .map((sheet) => piecesOnSheet(sheet, ""));
  const known = pieces.filter((one) => one !== null);
  return {
    sheets: pieces.length,
    pieces:
      truncated || known.length < pieces.length
        ? null
        : roundPieces(known.reduce((sum, one) => sum + one, 0)),
  };
}

/** The pallets a job has, the first of them. */
async function palletsOf(ctx: TenantFunctionContext, jobId: JobId) {
  const { rows } = await ctx.tenantDb
    .byIndex<Doc<"stockPalletLines">>("stockPalletLines", "by_orgId_jobId_no", [
      { field: "jobId", value: jobId },
    ])
    .upTo(MAX_SHEETS);
  return Promise.all(
    rows.map(({ palletId }) =>
      ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
        "finishedGoodsPallets",
        palletId,
      ),
    ),
  );
}

const palletCodes = async (ctx: TenantFunctionContext, jobId: JobId) =>
  codesText((await palletsOf(ctx, jobId)).map(({ code }) => code));

/**
 * The pallets that the sheets of a job became, in the order of their numbers:
 * that is the way somebody walks to put the stickers on.
 */
async function madeFrom(
  ctx: TenantFunctionContext,
  buildings: Awaited<ReturnType<typeof buildingsHere>>,
  jobId: JobId,
) {
  const [pallets, first] = await Promise.all([
    palletsOf(ctx, jobId),
    // They made the job, so nothing about it is older.
    ctx.tenantDb
      .byIndex<Doc<"stockHistorySubjects">>(
        "stockHistorySubjects",
        "by_orgId_subject_at",
        [{ field: "subject", value: jobId }],
      )
      .first(),
  ]);
  const entry =
    first &&
    (await ctx.tenantDb.get<Doc<"stockHistory">>(
      "stockHistory",
      first.historyId,
    ));
  const made = await Promise.all(
    pallets.map(async (pallet) => {
      const sheet = await sheetOf(ctx, pallet._id);
      if (!sheet) return [];
      const stands = await standsOn(ctx, buildings, sheet);
      return [
        {
          id: pallet._id,
          code: pallet.code,
          pieces: pallet.quantity,
          building: stands.building,
          spot: stands.spot,
          spotId: stands.spotId,
          place: placeText(sheet),
          /** Nobody stored it yet: it is where its sheet was, or near it. */
          waits:
            pallet.retiredAt === undefined &&
            pallet.transferId === undefined &&
            !pallet.placementId,
          /** It left, or was taken off: nobody needs its sticker. */
          gone: pallet.retiredAt !== undefined,
        },
      ];
    }),
  );
  return {
    pallets: made.flat(),
    /** All of it can still be taken back with this one. */
    undo:
      entry?.fromSheets === jobId &&
      entry.undoneAt === undefined &&
      (await whyNotUndo(ctx, entry)) === null
        ? entry._id
        : null,
  };
}

/** The place as the sheet says it, also one that is gone. */
const placeText = ({ locationCode, locationText }: Sheet) =>
  locationCode?.trim() || locationText.trim();

/** The customer of a sheet, linked or named exactly. Never a likely one. */
function customerReader(ctx: TenantFunctionContext) {
  const signed = signedCustomerReader(ctx);
  const named = new Map<string, Promise<Id<"customers"> | null>>();
  const byName = (text: string) => {
    const known =
      named.get(text) ??
      resolveExactCustomerMatch(ctx.tenantDb, text).then((match) =>
        match.kind === "MATCHED" ? match.customerId : null,
      );
    named.set(text, known);
    return known;
  };
  return async ({ customerId, customer, customerLinkSource }: Sheet) => {
    const linked = customerId
      ? await ctx.tenantDb.get<Doc<"customers">>("customers", customerId)
      : null;
    // Somebody said that the name on this sheet is none of the customers.
    const id = linked
      ? linked.status === "ACTIVE" && linked._id
      : customerLinkSource !== "UNLINKED" && (await byName(customer ?? ""));
    return {
      customer: id ? await signed(id) : null,
      customerText: customer?.trim() || (linked?.name ?? ""),
    };
  };
}

/** Products that a customer calls by a number on the sheet. */
function partReader(ctx: TenantFunctionContext, warehouseId: Warehouse) {
  const known = new Map<string, Promise<readonly string[]>>();
  const read = async (customerId: string, key: string) => {
    const rows = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        "by_orgId_warehouseId_customerId_customerPartKey",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "customerId", value: customerId },
          { field: "customerPartKey", value: key },
        ],
      )
      .take(2);
    return rows.map(({ _id }) => _id as string);
  };
  return async (
    { productBarcodeText, partName }: Sheet,
    customerId: string | undefined,
  ) => {
    const found = new Set<string>();
    for (const text of customerId ? [productBarcodeText, partName] : []) {
      const key = customerPartKey(text ?? "");
      if (!key) continue;
      const id = `${customerId}|${key}`;
      const ids = known.get(id) ?? read(customerId!, key);
      known.set(id, ids);
      for (const one of await ids) found.add(one);
    }
    return [...found];
  };
}

/**
 * All sheets of a job that are still here, in the order somebody walks to
 * them, with what each of them says. What they do not say, or say in two
 * ways, is chosen on the page.
 */
export const sheets = queryWithOrg({
  // From the address of the page, or from a photo: it may be anything.
  args: { ...warehouseArgs, number: v.string() },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "finishedGoodsJobScans" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { warehouseId } = args;
    const number = args.number.trim();
    if (!isNumber(number) || !(await mayTakeSheets(ctx))) return null;
    const [job, found, gone, buildings] = await Promise.all([
      palletJobByNumber(ctx.tenantDb, warehouseId, number),
      sheetsHere(ctx.tenantDb, warehouseId, number, MAX_COUNTED),
      goneOnPaper(ctx, warehouseId, number),
      buildingsHere(ctx, warehouseId),
    ]);
    const customerOf = customerReader(ctx);
    const partsOf = partReader(ctx, warehouseId);
    const shown = found.rows.length > MAX_SHEETS ? [] : found.rows;
    const rows = await Promise.all(
      shown.map(async (sheet) => {
        const [stands, owner] = await Promise.all([
          standsOn(ctx, buildings, sheet),
          customerOf(sheet),
        ]);
        return {
          ...stands,
          ...owner,
          id: sheet._id,
          version: sheet.version ?? 1,
          place: placeText(sheet),
          quantity: sheet.quantity,
          factoryQuantity: sheet.factoryQuantity,
          /** Null: it says no day, or one that cannot be right. */
          deliveryOn:
            sheet.deliveryOn && dayOk(ctx, sheet.deliveryOn)
              ? sheet.deliveryOn
              : null,
          barcode: sheet.productBarcodeText.trim(),
          partName: sheet.partName?.trim() ?? "",
          productIds: await partsOf(sheet, owner.customer?.id),
        };
      }),
    );
    const { flow } = await stockRules(ctx, warehouseId);
    return {
      number: found.rows[0]?.factoryOrder.trim() ?? job?.number ?? number,
      /** Whether this business stores pallets on a spot at all. */
      storing: flow.store !== "off",
      /** It is on pallets already. */
      job: job && {
        ...(await jobReader(ctx, warehouseId)(job)),
        codes: await palletCodes(ctx, job._id),
        ...(await madeFrom(ctx, buildings, job._id)),
      },
      count: found.rows.length,
      most: MAX_SHEETS,
      sheets: rows.sort(inSpotOrder),
      gone,
      buildings: [...buildings.values()].map(({ _id, name }) => ({
        id: _id,
        name,
      })),
    };
  },
});

const convertArgs = {
  ...writeArgs,
  number: v.string(),
  /** All sheets that are here, as the person saw them. */
  sheets: v.array(
    v.object({
      id: v.id("finishedGoodsJobScans"),
      version: v.number(),
      /** Only for a sheet that does not say how many are on its pallet. */
      pieces: v.optional(v.number()),
    }),
  ),
  customerId: v.id("customers"),
  productId: v.id("finishedGoodsProducts"),
  deliveryOn: v.string(),
  ordered: v.number(),
  /** Where the pallets are whose sheet names no building of today. */
  buildingId: v.optional(v.id("storageBuildings")),
};
interface ConvertArgs {
  readonly warehouseId: Warehouse;
  readonly number: string;
  readonly sheets: readonly {
    readonly id: Id<"finishedGoodsJobScans">;
    readonly version: number;
    readonly pieces?: number | undefined;
  }[];
  readonly customerId: Id<"customers">;
  readonly productId: Id<"finishedGoodsProducts">;
  readonly deliveryOn: string;
  readonly ordered: number;
  readonly buildingId?: Id<"storageBuildings"> | undefined;
}

/** The sheets somebody saw, if they still are all that are here. */
async function sheetsSeen(
  ctx: TenantFunctionContext,
  { warehouseId, number, sheets: seen }: ConvertArgs,
): Promise<readonly Sheet[] | StockRefusal> {
  const found = await sheetsHere(
    ctx.tenantDb,
    warehouseId,
    number,
    MAX_COUNTED,
  );
  if (found.rows.length > MAX_SHEETS)
    return refused("TOO_MANY_SHEETS", {
      sheets: found.rows.length,
      most: MAX_SHEETS,
    });
  // Somebody else was faster: they get the numbers of the pallets.
  const job = await palletJobByNumber(ctx.tenantDb, warehouseId, number);
  if (job) {
    const pallets = await palletCodes(ctx, job._id);
    const values = { number: job.number, pallets, jobId: job._id };
    return refused(pallets ? "SHEET_HAS_A_PALLET" : "JOB_EXISTS", values);
  }
  if (!found.rows.length)
    return refused("NO_SHEETS_HERE", { number: number.trim() });
  // One that stays would be counted beside the pallets.
  if (found.unknown)
    return refused("JOB_SHEETS_NOT_READY", { number: number.trim() });
  const versions = new Map(seen.map(({ id, version }) => [id, version]));
  return versions.size === found.rows.length &&
    versions.size === seen.length &&
    found.rows.every(
      (sheet) => versions.get(sheet._id) === (sheet.version ?? 1),
    )
    ? found.rows
    : refused("SHEETS_CHANGED", { number: number.trim() });
}

interface Going {
  readonly sheet: Sheet;
  readonly pieces: number;
  readonly stands: Stands & { readonly buildingId: Id<"storageBuildings"> };
}

/** Each sheet with its pieces and its building, in the order of the spots. */
async function goingOver(
  ctx: TenantFunctionContext,
  args: ConvertArgs,
  rows: readonly Sheet[],
  unit: string,
): Promise<readonly Going[] | StockRefusal> {
  const buildings = await buildingsHere(ctx, args.warehouseId);
  const chosen = args.buildingId && buildings.get(args.buildingId);
  if (args.buildingId && !chosen)
    return refused("BUILDING_NOT_FOUND", undefined, "buildingId");
  const typed = new Map(args.sheets.map(({ id, pieces }) => [id, pieces]));
  const going: Going[] = [];
  for (const sheet of rows) {
    const said = piecesOnSheet(sheet, unit);
    const own = typed.get(sheet._id);
    // Nobody types over what a sheet says without seeing it.
    if (said !== null && own !== undefined)
      return refused("SHEETS_CHANGED", { number: args.number.trim() });
    const pieces = said ?? own;
    if (pieces === undefined || !piecesOk(pieces, unit))
      return refused("PIECES_INVALID", undefined, "pieces");
    const stands = await standsOn(ctx, buildings, sheet);
    const buildingId = stands.buildingId ?? chosen?._id;
    if (!buildingId)
      return refused("BUILDING_NOT_FOUND", undefined, "buildingId");
    going.push({
      sheet,
      pieces,
      stands: {
        ...stands,
        buildingId,
        building: buildings.get(buildingId)!.code,
      },
    });
  }
  return going.sort((a, b) => inSpotOrder(a.stands, b.stands));
}

/** What the sheets say, if all that say something say the same. */
const agreedOf = (texts: readonly (string | undefined)[]) => {
  const said = new Set(texts.flatMap((text) => text?.trim() || []));
  return said.size === 1 ? [...said][0] : undefined;
};

/**
 * One tap: the job, a pallet for each of its sheets, and the sheets are void.
 * All of it, or nothing.
 */
export const convert = mutationWithOrg({
  args: convertArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args): Promise<StockOutcome> =>
    outcomeOf(
      command(ctx, args, "stock.jobsFromSheets.convert", "stockPackJobs", () =>
        convertSheets({ ...ctx, tenantDb: readOnce(ctx.tenantDb) }, args),
      ),
    ),
});

/** Like `stockCommand`: what was answered is on the outcome itself. */
async function outcomeOf(
  running: ReturnType<typeof command>,
): Promise<StockOutcome> {
  const outcome = await running;
  if (!outcome.written) return outcome;
  const { documentId, replayed, answer } = outcome;
  return { written: true, documentId, replayed, ...answer };
}

async function convertSheets(ctx: TenantFunctionContext, args: ConvertArgs) {
  const { warehouseId, productId, customerId, deliveryOn, ordered } = args;
  if (!(await mayTakeSheets(ctx))) return refused("NOT_ALLOWED");
  if (!isNumber(args.number))
    return refused("JOB_NUMBER_NEEDED", undefined, "number");
  const rows = await sheetsSeen(ctx, args);
  if ("written" in rows) return rows;
  const products = productReader(ctx, warehouseId);
  const product = await products(productId);
  if (!product) return refused("PRODUCT_NOT_FOUND", undefined, "productId");
  const going = await goingOver(ctx, args, rows, product.unit);
  if ("written" in going) return going;

  // The day and the pieces of the job stay as they were on its sheets.
  const days = rows.flatMap((sheet) =>
    sheet.deliveryOn && dayOk(ctx, sheet.deliveryOn) ? [sheet.deliveryOn] : [],
  );
  if (days.length && !days.includes(deliveryOn))
    return refused("DATE_INVALID", undefined, "deliveryOn");
  const totals = rows.map(({ quantity }) => quantity);
  const here = roundPieces(going.reduce((sum, { pieces }) => sum + pieces, 0));
  const { pieces: gone } = await goneOnPaper(ctx, warehouseId, args.number);
  const choices = orderedChoices({ totals, here, gone }, product.unit);
  if (!choices.includes(ordered))
    return refused("PIECES_INVALID", undefined, "ordered");
  const fields = {
    // As it is on the sheets.
    number: rows[0]!.factoryOrder,
    ...{ customerId, productId, ordered, deliveryOn },
    perPallet: Math.max(...going.map(({ pieces }) => pieces)),
  };
  const problem = await jobProblem(ctx, warehouseId, fields, undefined, true);
  if (problem) return problem;
  const lot = await checkLot(
    ctx,
    warehouseId,
    product,
    undefined,
    products,
    true,
  );
  if (lot && isRefusal(lot)) return lot;

  const first = orderedAtFirst(totals, ordered);
  const text = agreedOf(rows.map(({ partName }) => partName));
  const bars = agreedOf(rows.map(({ productBarcodeText: bar }) => bar));
  const madeOn = agreedOf(rows.map(({ manufacturedOn }) => manufacturedOn));
  const jobId = (await insertJob(ctx, warehouseId, fields, {
    source: "SHEET",
    ...(first === undefined ? {} : { orderedFirst: first }),
    ...(text ? { productText: text } : {}),
    ...(bars ? { productBarcode: bars } : {}),
    ...(madeOn ? { madeOn } : {}),
  })) as JobId;
  const palletIds: string[] = [];
  let historyId: string | undefined;
  // One entry in the book of each building. Undo of one takes all back.
  for (const buildingId of new Set(going.map((one) => one.stands.buildingId))) {
    const some = going.filter((one) => one.stands.buildingId === buildingId);
    const done = await recordedChange(
      ctx,
      warehouseId,
      async (own): Promise<StockChange> => {
        const ids = await insertPallets(own, {
          ...{ warehouseId, buildingId, productId, lot },
          quantities: some.map(({ pieces }) => pieces),
          cameAt: some.map(({ sheet }) => sheet.createdAt),
          size: usualSize(product),
        });
        const taken: Taken[] = [];
        for (const [i, palletId] of ids.entries()) {
          await numberOnJob(own, { _id: palletId, warehouseId }, jobId);
          taken.push({ sheet: some[i]!.sheet, palletId });
        }
        await voidSheets(own, taken);
        palletIds.push(...ids);
        return {
          documentId: jobId,
          event: {
            buildingId,
            kind: "RECEIVED",
            key: FROM_SHEETS,
            values: {
              pallets: ids.length,
              product: product.name,
              job: fields.number.trim(),
            },
            fromSheets: jobId,
          },
        };
      },
    );
    if ("written" in done) return rollBack(done.error.code, done.error.values);
    historyId ??= done.answer.historyId;
  }
  return {
    documentId: jobId,
    answer: { palletIds, ...(historyId ? { historyId } : {}) },
  };
}
