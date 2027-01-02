/**
 * The evening question, "Did these leave today?", the late jobs beside it, and
 * what a business chose about trucks. The server alone says which day it is
 * and whether the hour has come.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { mayAnswer } from "../customerLine";
import { command, created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { ANY_DAY, palletJobsByDay } from "../lib/palletJobs";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { businessClock } from "../model/finishedGoods/dailyHistory";
import type { IsoDate } from "../model/hr/calendar";
import {
  CARRIER_LIMITS,
  carriersProblem,
  sameCarriers,
} from "../model/stock/carriers";
import { DEFAULT_STOCK_SETTINGS } from "../model/stock/settings";
import {
  isAsked,
  SIZE_LIMITS as MOST,
  sameSizes,
  sizesProblem,
  TRUCK_HOURS,
  TRUCK_TOLD_LATER,
  type TruckRules,
} from "../model/stock/trucks";
import {
  recordedChange,
  stockCommand,
  type StockChange,
  type StockOutcome,
} from "./command";
import { duePallets, fillingIn, MAX_ANSWER, offerOf } from "./dayChecksOffer";
import { trucksOf } from "./dayChecksRules";
import { whyNotUndo } from "./historyUndo";
import { loadOf } from "./loadsShared";
import { openLoad, takeOffLoad, truckLeaves } from "./loadsWriting";
import { peopleReader } from "./people";
import { bookOf } from "./productsShared";
import { readOnce } from "./readOnce";
import { stockRules, stockSettingsRow } from "./rules";
import { carrier, truckSize } from "./settingsSchema";
import { book, bookingsOf } from "./shipmentsBooking";
import {
  buildingOf,
  MAX_PALLETS,
  ofWarehouse,
  refused,
  rollBack,
  rowOf,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { undoChange } from "./undoing";

type Check = Doc<"stockDayChecks">;
type Warehouse = Id<"warehouses">;
type BuildingId = Id<"storageBuildings">;

const TABLE = "stockDayChecks";
const MAX_BUILDINGS = 50;
/** More late jobs than this is "99 and more". */
const MAX_LATE = 99;

/**
 * What the business's clock says. `at` in the arguments of a query is the time
 * the page shows: it only makes the page ask again, and is never believed.
 */
const clockOf = (ctx: TenantFunctionContext) =>
  businessClock(ctx.tenant.organization.settings.timezone, Date.now());

const timeOf = (ctx: TenantFunctionContext, at: number) =>
  businessClock(ctx.tenant.organization.settings.timezone, at).time;

/** The answer of a day, while nothing of it was taken back. */
async function answerOf(
  ctx: TenantFunctionContext,
  buildingId: BuildingId,
  day: IsoDate,
): Promise<{ readonly row: Check | null; readonly stands: boolean }> {
  const row = await ctx.tenantDb
    .byIndex<Check>(TABLE, "by_orgId_buildingId_day", [
      { field: "buildingId", value: buildingId },
      { field: "day", value: day },
    ])
    .unique();
  if (!row) return { row, stands: false };
  const entries = await Promise.all(
    row.historyIds.map((id) =>
      ctx.tenantDb.getX<Doc<"stockHistory">>("stockHistory", id),
    ),
  );
  return { row, stands: entries.every((e) => e.undoneAt === undefined) };
}

/** The trucks of an answer that are still gone after some were taken back. */
async function stillGone(ctx: TenantFunctionContext, row: Check | null) {
  const historyIds: Id<"stockHistory">[] = [];
  const madeIds: Id<"stockShipments">[] = [];
  let pallets = 0;
  for (const id of row?.historyIds ?? []) {
    const entry = await ctx.tenantDb.getX<Doc<"stockHistory">>(
      "stockHistory",
      id,
    );
    if (entry.undoneAt !== undefined) continue;
    historyIds.push(id);
    pallets += Number(entry.text.values["pallets"] ?? 0);
  }
  for (const id of row?.madeIds ?? []) {
    const load = await ctx.tenantDb.getX<Doc<"stockShipments">>(
      "stockShipments",
      id,
    );
    // One that was taken back is somebody's truck now.
    if (load.status === "SENT") madeIds.push(id);
  }
  return { historyIds, madeIds, pallets };
}

const answered = async (ctx: TenantFunctionContext, row: Check) => ({
  at: row.answeredAt,
  by: await peopleReader(ctx)(row.answeredByUserId),
  pallets: row.pallets,
});

async function lateJobs(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  today: IsoDate,
) {
  const { rows, truncated } = await palletJobsByDay(
    ctx.tenantDb,
    warehouseId,
    [],
    {
      ...ANY_DAY,
      upper: { value: today, inclusive: false },
    },
  ).upTo(MAX_LATE);
  return rows.length
    ? { jobs: rows.length, more: truncated, jobId: rows[0]!._id }
    : null;
}

/** The buildings with a question today, open or answered. */
async function dayRows(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  today: IsoDate,
) {
  const buildings = await ctx.tenantDb
    .byIndex<Doc<"storageBuildings">>(
      "storageBuildings",
      "by_orgId_warehouseId_status_code",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "status", value: "ACTIVE" },
      ],
    )
    .take(MAX_BUILDINGS);
  const answers = await Promise.all(
    buildings.map(({ _id }) => answerOf(ctx, _id, today)),
  );
  // Where every building has answered, no pallet is read at all.
  const open = buildings.filter((_, i) => !answers[i]!.stands);
  const due = open.length
    ? await duePallets(
        ctx,
        warehouseId,
        today,
        open.map(({ _id }) => _id),
      )
    : null;
  const rows = await Promise.all(
    buildings.map(async ({ _id, name }, i) => {
      const { row, stands } = answers[i]!;
      const shown = {
        buildingId: _id,
        building: buildings.length > 1 ? name : null,
      };
      if (stands)
        return [{ ...shown, pallets: 0, answered: await answered(ctx, row!) }];
      const trucks = await fillingIn(ctx, _id);
      const onTruck = new Set(
        trucks.flatMap(({ booked }) => booked.map(({ pallet }) => pallet._id)),
      );
      const pallets =
        trucks.reduce((sum, truck) => sum + truck.pallets, 0) +
        due!.get(_id)!.pallets.filter((one) => !onTruck.has(one.pallet._id))
          .length;
      return pallets ? [{ ...shown, pallets, answered: null }] : [];
    }),
  );
  return rows.flat();
}

/**
 * The rows of the Jobs page, "In and out" and the start screen of the floor:
 * the question of each building, and the late jobs.
 */
export const rows = queryWithOrg({
  args: { ...warehouseArgs, at: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId }) => {
    const rules = await trucksOf(ctx, warehouseId);
    const { today, time } = clockOf(ctx);
    const asked = isAsked(rules, time);
    const [late, days] = await Promise.all([
      rules.late ? lateJobs(ctx, warehouseId, today) : null,
      asked ? dayRows(ctx, warehouseId, today) : [],
    ]);
    return {
      late,
      days,
      /** Whether the question is asked by now, and its hour. Null: never. */
      asked,
      hour: rules.evening ? rules.hour : null,
    };
  },
});

/** The question of one building, or who answered it. */
export const question = queryWithOrg({
  // The building comes from an address.
  args: { ...warehouseArgs, buildingId: v.string(), at: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, buildingId }) => {
    const [rules, building] = await Promise.all([
      trucksOf(ctx, warehouseId),
      rowOf<Doc<"storageBuildings">>(
        ctx,
        "storageBuildings",
        warehouseId,
        buildingId,
      ),
    ]);
    if (!building) return null;
    const { today, time } = clockOf(ctx);
    const base = {
      day: today,
      time,
      hour: rules.hour,
      building: { id: building._id, name: building.name },
      mayUndo: rules.undo,
    };
    const none = { customers: [], trucks: [], more: false, mustScan: false };
    if (!rules.evening)
      return { ...base, ...none, status: "off" as const, answered: null };
    const { row, stands } = await answerOf(ctx, building._id, today);
    if (stands)
      return {
        ...base,
        ...none,
        status: "answered" as const,
        answered: await answered(ctx, row!),
      };
    if (!isAsked(rules, time))
      return { ...base, ...none, status: "early" as const, answered: null };
    const [offer, { flow }] = await Promise.all([
      offerOf(ctx, warehouseId, building._id, today),
      stockRules(ctx, warehouseId),
    ]);
    return {
      ...base,
      ...offer,
      mustScan: flow.scan === "must",
      status: "ask" as const,
      answered: null,
    };
  },
});

/** A truck that is gone already: an ordinary leave, noted as told later. */
const toldLater =
  (warehouseId: Warehouse, shipmentId: Id<"stockShipments">) =>
  async (ctx: TenantFunctionContext): Promise<StockRefusal | StockChange> => {
    const unscanned = (await bookingsOf(ctx, shipmentId)).filter(
      ({ row }) => row.scannedAt === undefined,
    ).length;
    const change = await truckLeaves(ctx, {
      warehouseId,
      shipmentId,
      toldLater: true,
    });
    if ("written" in change) return change;
    const event = change.event!;
    return {
      ...change,
      event: {
        ...event,
        key: TRUCK_TOLD_LATER,
        values: { ...event.values, unscanned },
      },
    };
  };

/** Truck by truck, each its own entry in the book; all of them or none. */
async function send(
  own: TenantFunctionContext,
  warehouseId: Warehouse,
  shipmentId: Id<"stockShipments">,
) {
  const done = await recordedChange(
    own,
    warehouseId,
    toldLater(warehouseId, shipmentId),
  );
  if ("written" in done) return rollBack(done.error.code, done.error.values);
  return done.answer.historyId as Id<"stockHistory">;
}

/**
 * Who left, ticked: trucks that were being filled, and pallets that nobody
 * loaded. Both empty: nothing left.
 */
export const answer = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    /** The day the question showed. */
    day: v.string(),
    truckIds: v.array(v.id("stockShipments")),
    palletIds: v.array(v.id("finishedGoodsPallets")),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args): Promise<StockOutcome> =>
    command(ctx, args, "stock.dayChecks.answer", TABLE, async () => {
      const own = { ...ctx, tenantDb: readOnce(ctx.tenantDb) };
      const { warehouseId, buildingId } = args;
      const [rules, building] = await Promise.all([
        trucksOf(own, warehouseId),
        buildingOf(own, args),
      ]);
      if (building?.status !== "ACTIVE") return refused("BUILDING_NOT_FOUND");
      const { today, time } = clockOf(own);
      if (args.day !== today) return refused("DAY_IS_OVER");
      const { row, stands } = await answerOf(own, buildingId, today);
      // Somebody else was faster.
      if (stands)
        return refused("DAY_ANSWERED", {
          name: (await answered(own, row!)).by.name,
          time: timeOf(own, row!.answeredAt),
        });
      if (!isAsked(rules, time)) return refused("NOT_ASKED_YET");

      const offer = await offerOf(own, warehouseId, buildingId, today);
      const truckIds = [...new Set(args.truckIds)];
      const palletIds = [...new Set(args.palletIds)];
      const trucks = new Map(offer.trucks.map((truck) => [truck.id, truck]));
      const free = new Set(offer.customers.flatMap((c) => c.palletIds));
      if (
        truckIds.some((id) => !trucks.has(id) || trucks.get(id)!.blocked) ||
        palletIds.some((id) => !free.has(id))
      )
        return refused("QUESTION_CHANGED");
      const pallets = truckIds.reduce(
        (sum, id) => sum + trucks.get(id)!.pallets,
        palletIds.length,
      );
      if (pallets > MAX_ANSWER)
        return refused("TOO_MANY_AT_ONCE", { most: MAX_ANSWER });

      const historyIds: Id<"stockHistory">[] = [];
      const sends = async (shipmentId: Id<"stockShipments">) => {
        historyIds.push(await send(own, warehouseId, shipmentId));
      };
      for (const id of truckIds) await sends(id);
      const madeIds: Id<"stockShipments">[] = [];
      for (let i = 0; i < palletIds.length; i += MAX_PALLETS) {
        const shipmentId = await openLoad(own, warehouseId, buildingId);
        // Not in the entry: taking it back leaves a truck being filled.
        await book(
          own,
          { _id: shipmentId, warehouseId, buildingId },
          palletIds
            .slice(i, i + MAX_PALLETS)
            .map((palletId) => ({ palletId, byHand: true, loaded: {} })),
        );
        await sends(shipmentId);
        madeIds.push(shipmentId);
      }

      // More than one answer can send: what is left is asked again.
      if (offer.more && pallets) return { documentId: buildingId };
      // What of an earlier answer of today still stands stays part of it.
      const kept = await stillGone(own, row);
      const said = {
        answeredAt: Date.now(),
        answeredByUserId: own.tenant.actor._id,
        pallets: pallets + kept.pallets,
        historyIds: [...kept.historyIds, ...historyIds],
        madeIds: [...kept.madeIds, ...madeIds],
      };
      if (row) {
        await own.tenantDb.patch(TABLE, row._id, said);
        return { documentId: row._id };
      }
      const documentId = (await own.tenantDb.insert(TABLE, {
        warehouseId,
        buildingId,
        day: today,
        ...said,
      })) as string;
      return { documentId };
    }),
});

/**
 * Takes today's answer back: its trucks are not gone, the trucks it made are
 * taken apart again, and the question is asked once more.
 */
export const reopen = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    day: v.string(),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args): Promise<StockOutcome> =>
    command(ctx, args, "stock.dayChecks.reopen", TABLE, async () => {
      const own = { ...ctx, tenantDb: readOnce(ctx.tenantDb) };
      const { warehouseId, buildingId } = args;
      if (!(await buildingOf(own, args))) return refused("BUILDING_NOT_FOUND");
      if (args.day !== clockOf(own).today) return refused("DAY_IS_OVER");
      const { row, stands } = await answerOf(own, buildingId, args.day);
      // Somebody else, or a second tap, was faster.
      if (!row || !stands) return { documentId: row?._id ?? buildingId };
      if (row.historyIds.length && !(await trucksOf(own, warehouseId)).undo)
        return refused("TRUCK_UNDO_OFF");
      for (const [i, id] of [...row.historyIds].reverse().entries()) {
        const entry = await own.tenantDb.getX<Doc<"stockHistory">>(
          "stockHistory",
          id,
        );
        const problem = await whyNotUndo(own, entry);
        if (problem) return i ? rollBack(problem.code) : refused(problem.code);
        await undoChange(own, entry);
      }
      for (const shipmentId of row.madeIds) {
        const load = await loadOf(own, { warehouseId, shipmentId });
        if (load?.status !== "LOADING") continue;
        const on = await bookingsOf(own, shipmentId);
        await takeOffLoad(own, {
          warehouseId,
          shipmentId,
          palletIds: on.map(({ pallet }) => pallet._id),
        });
      }
      await own.tenantDb.delete(TABLE, row._id);
      return { documentId: row._id };
    }),
});

/** What the page "Trucks" of the settings shows. */
export const settings = queryWithOrg({
  args: warehouseArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  handler: async (
    ctx,
    args,
  ): Promise<TruckRules & { readonly mayAsk: boolean }> => ({
    ...(await trucksOf(ctx, args.warehouseId)),
    /** Whether the reader may switch `ask` on. */
    mayAsk: await mayAnswer(ctx),
  }),
});

export const saveSettings = mutationWithOrg({
  args: {
    ...writeArgs,
    /** The building whose history shows the change. */
    buildingId: v.optional(v.id("storageBuildings")),
    /** Only what changes. */
    set: v.object({
      evening: v.optional(v.boolean()),
      hour: v.optional(v.number()),
      late: v.optional(v.boolean()),
      undo: v.optional(v.boolean()),
      driver: v.optional(v.boolean()),
      /** All of them: a size that is left out is not offered any more. */
      sizes: v.optional(v.array(truckSize)),
      /** All of them too. What left with one keeps its name. */
      carriers: v.optional(v.array(carrier)),
      ask: v.optional(v.boolean()),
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
      "stock.dayChecks.saveSettings",
      "stockSettings",
      async (ctx) => {
        const { warehouseId, set } = args;
        const { min, max } = TRUCK_HOURS;
        const { hour } = set;
        if (
          hour !== undefined &&
          (!Number.isInteger(hour) || hour < min || hour > max)
        )
          return refused(
            "SETTING_OUT_OF_RANGE",
            { least: min, most: max },
            "hour",
          );
        const wrong = set.sizes && sizesProblem(set.sizes);
        if (wrong)
          return refused(
            wrong,
            {
              most: wrong === "TRUCK_SIZE_WEIGHT" ? MOST.kg : MOST.pallets,
              sizes: MOST.sizes,
            },
            "sizes",
          );
        const company = set.carriers && carriersProblem(set.carriers);
        if (company)
          return refused(
            company,
            {
              most:
                company === "CARRIER_HOURS"
                  ? CARRIER_LIMITS.hours
                  : CARRIER_LIMITS.carriers,
            },
            "carriers",
          );
        const [own, rules, buildingId] = await Promise.all([
          stockSettingsRow(ctx, warehouseId),
          trucksOf(ctx, warehouseId),
          bookOf(ctx, warehouseId, args.buildingId),
        ]);
        if (!buildingId) return refused("BUILDING_NOT_FOUND");
        const changed = (Object.keys(set) as (keyof typeof set)[]).filter(
          (key) =>
            key === "sizes" && set.sizes
              ? !sameSizes(set.sizes, rules.sizes)
              : key === "carriers" && set.carriers
                ? !sameCarriers(set.carriers, rules.carriers)
                : set[key] !== rules[key],
        ).length;
        if (!changed) return refused("NOTHING_CHANGED");
        const { ask = rules.ask, ...chosen } = set;
        // It writes to customers by itself, as somebody who answers them does.
        if (ask && !rules.ask && !(await mayAnswer(ctx)))
          return refused("NOT_ALLOWED", undefined, "ask");
        const { askSince = Date.now(), ...kept } = own?.trucks ?? {};
        const trucks = { ...kept, ...chosen, ...(ask ? { askSince } : {}) };
        const documentId =
          own?._id ??
          (await ctx.tenantDb.insert("stockSettings", {
            warehouseId,
            ...DEFAULT_STOCK_SETTINGS,
            trucks,
            ...created(ctx),
          }));
        if (own)
          await ctx.tenantDb.patch("stockSettings", own._id, {
            trucks,
            ...stamp(ctx),
          });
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
