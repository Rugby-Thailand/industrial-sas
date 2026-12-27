/**
 * Printing a sticker somewhere else: any phone asks for it at a packing bay,
 * and the print station of that bay, a page that stays open on its computer,
 * prints it. Also the names of the bays and what stands on the sticker.
 *
 * A job is taken by one page in `claim`, so two open pages never print it
 * twice. Jobs are deleted a day later by `operations/temporaryRetention`.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  isFree,
  isOpenStation,
  MAX_BAY_NAME,
  MAX_BAYS,
  PRINT_KEPT_MS,
  stickerStyle,
  CLAIM_MS,
  BEAT_MS,
  type Bay,
  type ChosenSticker,
} from "../model/stock/prints";
import { DEFAULT_STOCK_SETTINGS } from "../model/stock/settings";
import { stockCommand } from "./command";
import { isRefusal, palletRows } from "./handlingPallets";
import { bookOf } from "./productsShared";
import { stockSettingsRow } from "./rules";
import { stockTables } from "./schema";
import {
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";

type Job = Doc<"stockPrints">;
type Station = Doc<"stockPrintStations">;
type Warehouse = Id<"warehouses">;

/** So many waiting jobs of one bay are looked at, the newest ones. */
const LOOKED_AT = 100;
/** So many are listed on the station's page, waiting and printed. */
const LISTED = 10;
const PRINTED = 3;
/** A job not taken for this long is late, even at a station that says it is open. */
const LATE_MS = BEAT_MS;

const bayArgs = { ...warehouseArgs, bay: v.string() };

export async function baysOf(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
): Promise<readonly Bay[]> {
  return (await stockSettingsRow(ctx, warehouseId))?.bays ?? [];
}

const stationOf = (
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  bay: string,
) =>
  ctx.tenantDb
    .byIndex<Station>("stockPrintStations", "by_orgId_warehouseId_bay", [
      { field: "warehouseId", value: warehouseId },
      { field: "bay", value: bay },
    ])
    .unique();

const jobsOf = (
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  bay: string,
  done: boolean,
) =>
  ctx.tenantDb.byIndex<Job>("stockPrints", "by_orgId_warehouseId_bay_done", [
    { field: "warehouseId", value: warehouseId },
    { field: "bay", value: bay },
    { field: "done", value: done },
  ]);

const newestFor = (
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  palletId: Id<"finishedGoodsPallets">,
) =>
  ctx.tenantDb
    .byIndex<Job>("stockPrints", "by_orgId_warehouseId_palletId", [
      { field: "warehouseId", value: warehouseId },
      { field: "palletId", value: palletId },
    ])
    .take(5, "desc");

/** Nobody holds it, or whoever did has let it go. */
const unheld = (job: Job, now: number) =>
  !job.done && (job.claimedAt === undefined || now - job.claimedAt >= CLAIM_MS);

/**
 * The sticker is wanted somewhere else now, or nowhere: what still waits for it
 * is taken back, so it does not come out a second time later.
 */
async function takeBack(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  palletId: Id<"finishedGoodsPallets">,
) {
  const now = Date.now();
  for (const job of await newestFor(ctx, warehouseId, palletId))
    if (unheld(job, now)) await ctx.tenantDb.delete("stockPrints", job._id);
}

/** Puts a sticker in the list of a bay. The bay has to be one of the list. */
export async function askPrint(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  bay: string,
  palletIds: readonly Id<"finishedGoodsPallets">[],
) {
  const [first] = palletIds;
  if (!first || !(await baysOf(ctx, warehouseId)).some(({ id }) => id === bay))
    return false;
  await takeBack(ctx, warehouseId, first);
  const now = Date.now();
  await ctx.tenantDb.insert("stockPrints", {
    warehouseId,
    bay,
    palletIds: [...palletIds],
    palletId: first,
    askedByUserId: ctx.tenant.actor._id,
    createdAt: now,
    expiresAt: now + PRINT_KEPT_MS,
    done: false,
  });
  return true;
}

/** The bays and the sticker, for the settings and for whoever prints. */
export const settings = queryWithOrg({
  args: warehouseArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const row = await stockSettingsRow(ctx, args.warehouseId);
    return { bays: row?.bays ?? [], sticker: stickerStyle(row) };
  },
});

/** A bay's name as it is kept, or why it cannot be. */
function bayName(typed: string, others: readonly Bay[]): string | StockRefusal {
  const name = typed.trim().replaceAll(/\s+/g, " ");
  if (!name) return refused("BAY_NAME_NEEDED", undefined, "bay");
  if (name.length > MAX_BAY_NAME)
    return refused("BAY_NAME_LONG", { most: MAX_BAY_NAME }, "bay");
  return others.some(
    (bay) => bay.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
  )
    ? refused("BAY_NAME_TAKEN", { name }, "bay")
    : name;
}

interface BayChange {
  readonly addBay?: string | undefined;
  readonly renameBay?: Bay | undefined;
  readonly removeBay?: string | undefined;
}

function changedBays(
  before: readonly Bay[],
  { addBay, renameBay, removeBay }: BayChange,
): readonly Bay[] | StockRefusal {
  let bays = before;
  if (removeBay !== undefined) bays = bays.filter(({ id }) => id !== removeBay);
  if (renameBay) {
    if (!bays.some(({ id }) => id === renameBay.id))
      return refused("BAY_NOT_FOUND");
    const name = bayName(
      renameBay.name,
      bays.filter(({ id }) => id !== renameBay.id),
    );
    if (typeof name !== "string") return name;
    bays = bays.map((bay) =>
      bay.id === renameBay.id ? { id: bay.id, name } : bay,
    );
  }
  if (addBay !== undefined) {
    if (bays.length >= MAX_BAYS)
      return refused("TOO_MANY_BAYS", { most: MAX_BAYS }, "bay");
    const name = bayName(addBay, bays);
    if (typeof name !== "string") return name;
    bays = [...bays, { id: crypto.randomUUID(), name }];
  }
  return bays;
}

export const saveSettings = mutationWithOrg({
  args: {
    ...writeArgs,
    /** The building whose history shows the change. */
    buildingId: v.optional(v.id("storageBuildings")),
    /** Only what changes. */
    set: v.object({
      addBay: v.optional(v.string()),
      renameBay: v.optional(v.object({ id: v.string(), name: v.string() })),
      removeBay: v.optional(v.string()),
      sticker: stockTables.stockSettings.validator.fields.sticker,
    }),
  },
  returns: v.any(),
  permissionCode: CODE.stock.changePlaces,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.prints.saveSettings",
      "stockSettings",
      async (ctx) => {
        const { warehouseId, set } = args;
        const [own, buildingId] = await Promise.all([
          stockSettingsRow(ctx, warehouseId),
          bookOf(ctx, warehouseId, args.buildingId),
        ]);
        if (!buildingId) return refused("BUILDING_NOT_FOUND");
        const before = own?.bays ?? [];
        const bays = changedBays(before, set);
        if (isRefusal(bays)) return bays;
        const style = stickerStyle(own);
        const switched = (
          Object.keys(set.sticker ?? {}) as (keyof ChosenSticker)[]
        ).filter((key) => set.sticker![key] !== style[key]);
        const changed =
          switched.length +
          (JSON.stringify(bays) === JSON.stringify(before) ? 0 : 1);
        if (!changed) return refused("NOTHING_CHANGED");
        const next = {
          ...(bays === before ? {} : { bays: [...bays] }),
          ...(switched.length
            ? { sticker: { ...own?.sticker, ...set.sticker } }
            : {}),
        };
        const documentId =
          own?._id ??
          (await ctx.tenantDb.insert("stockSettings", {
            warehouseId,
            ...DEFAULT_STOCK_SETTINGS,
            ...next,
            ...created(ctx),
          }));
        if (own)
          await ctx.tenantDb.patch("stockSettings", own._id, {
            ...next,
            ...stamp(ctx),
          });
        // Its station goes with it. What waits for it is swept in a day.
        const gone =
          set.removeBay === undefined
            ? null
            : await stationOf(ctx, warehouseId, set.removeBay);
        if (gone) await ctx.tenantDb.delete("stockPrintStations", gone._id);
        return {
          documentId,
          event: {
            buildingId,
            kind: "SETTINGS" as const,
            key: "counts.settings",
            values: { changed },
          },
        };
      },
    ),
});

/**
 * For whoever asked for a sticker: which bays have an open station, and what
 * became of this pallet's sticker. `tick` changes every few seconds, so the
 * answer is made again and the time in it is the server's.
 */
export const watch = queryWithOrg({
  args: {
    ...warehouseArgs,
    palletId: v.optional(v.id("finishedGoodsPallets")),
    tick: v.number(),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPrints" },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, palletId }) => {
    const now = Date.now();
    const bays = await Promise.all(
      (await baysOf(ctx, warehouseId)).map(async (bay) => ({
        ...bay,
        open: isOpenStation(
          (await stationOf(ctx, warehouseId, bay.id))?.seenAt,
          now,
        ),
      })),
    );
    const [job] = palletId ? await newestFor(ctx, warehouseId, palletId) : [];
    return {
      bays,
      job: job
        ? {
            bay: job.bay,
            state: job.done
              ? ("sent" as const)
              : unheld(job, now)
                ? ("waiting" as const)
                : ("printing" as const),
            late: unheld(job, now) && now - job.createdAt >= LATE_MS,
            askedAt: job.createdAt,
          }
        : null,
    };
  },
});

/** The list of a bay, for the page of its station. */
export const waiting = queryWithOrg({
  args: bayArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPrints" },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, bay }) => {
    const found = (await baysOf(ctx, warehouseId)).find(({ id }) => id === bay);
    if (!found) return null;
    const now = Date.now();
    const row = async (job: Job) => ({
      id: job._id,
      palletIds: job.palletIds,
      codes: (
        await Promise.all(
          job.palletIds.map((id) =>
            ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
              "finishedGoodsPallets",
              id,
            ),
          ),
        )
      ).flatMap((pallet) => (pallet ? [pallet.code] : [])),
      /** Some page has it, or had it. */
      claimed: job.claimedAt !== undefined,
    });
    const [open, done] = await Promise.all([
      jobsOf(ctx, warehouseId, bay, false).take(LISTED, "desc"),
      jobsOf(ctx, warehouseId, bay, true).take(PRINTED, "desc"),
    ]);
    return {
      bay: found,
      waiting: await Promise.all(
        open
          .filter((job) => now - job.createdAt < PRINT_KEPT_MS)
          .reverse()
          .map(row),
      ),
      printed: await Promise.all(done.map(row)),
    };
  },
});

/** "Print at bay B", and every sticker a page asks a station for. */
export const ask = mutationWithOrg({
  args: {
    ...bayArgs,
    palletIds: v.array(v.id("finishedGoodsPallets")),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPrints" },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, bay, palletIds }) => {
    const pallets = await palletRows(ctx, warehouseId, palletIds);
    if (isRefusal(pallets)) return { asked: false };
    return {
      asked: await askPrint(
        ctx,
        warehouseId,
        bay,
        pallets.map(({ _id }) => _id),
      ),
    };
  },
});

/** It is printed on the phone instead. */
export const cancel = mutationWithOrg({
  args: { ...warehouseArgs, palletId: v.id("finishedGoodsPallets") },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPrints" },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, palletId }) => {
    await takeBack(ctx, warehouseId, palletId);
    return null;
  },
});

/** The oldest job a page may take now. */
async function nextFree(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  bay: string,
  now: number,
) {
  const newest = await jobsOf(ctx, warehouseId, bay, false).take(
    LOOKED_AT,
    "desc",
  );
  return [...newest].reverse().find((job) => isFree(job, now)) ?? null;
}

/**
 * A station's sign of life, twice a minute while its page is seen. It answers
 * whether a job waits, also one that another page let go without a word.
 */
export const alive = mutationWithOrg({
  args: bayArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPrintStations" },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, bay }) => {
    if (!(await baysOf(ctx, warehouseId)).some(({ id }) => id === bay))
      return { free: false };
    const now = Date.now();
    const station = await stationOf(ctx, warehouseId, bay);
    if (!station)
      await ctx.tenantDb.insert("stockPrintStations", {
        warehouseId,
        bay,
        seenAt: now,
      });
    else
      await ctx.tenantDb.patch("stockPrintStations", station._id, {
        seenAt: now,
      });
    return { free: (await nextFree(ctx, warehouseId, bay, now)) !== null };
  },
});

/** One page takes one job. Two that ask at once get one each, or one nothing. */
export const claim = mutationWithOrg({
  args: bayArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPrints" },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, bay }) => {
    const now = Date.now();
    const job = await nextFree(ctx, warehouseId, bay, now);
    if (!job) return null;
    await ctx.tenantDb.patch("stockPrints", job._id, { claimedAt: now });
    return {
      id: job._id,
      palletIds: job.palletIds,
      /** A page had it before and never said "printed". */
      again: job.claimedAt !== undefined,
    };
  },
});

/** The print window has closed: it is not printed again. */
export const done = mutationWithOrg({
  args: { ...warehouseArgs, printId: v.id("stockPrints") },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPrints", id: (args) => args.printId },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, printId }) => {
    const job = await ctx.tenantDb.get<Job>("stockPrints", printId);
    if (job?.warehouseId === warehouseId && !job.done)
      await ctx.tenantDb.patch("stockPrints", job._id, {
        done: true,
        doneAt: Date.now(),
      });
    return null;
  },
});
