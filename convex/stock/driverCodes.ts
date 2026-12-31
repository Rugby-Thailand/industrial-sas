/**
 * The code at the door, for our own people: somebody makes one for a truck,
 * sees what its driver said, and says yes or no. Only the yes puts pallets on a
 * truck and lets it leave, with the right and in the name of whoever says it.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { action, internalMutation } from "../_generated/server";
import { command } from "../finishedGoods";
import { consumeActionQuota } from "../lib/actionQuota";
import { sha256Hex } from "../lib/idempotency";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mintRequestId } from "../lib/requestId";
import { toPublicDenial } from "../lib/tenantContext";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
  type TenantFunctionOutcome,
} from "../lib/tenantFunctions";
import { tenantHandler } from "../lib/tenantRegistry";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { CODE } from "../model/authorization/featureRegistry";
import {
  businessClock,
  businessDayStart,
} from "../model/finishedGoods/dailyHistory";
import { addDays } from "../model/hr/calendar";
import { CODE_BYTES, DRIVER_LIMITS } from "../model/stock/driver";
import { TRUCK_LEFT_BY_DRIVER } from "../model/stock/trucks";
import {
  answered,
  recordedChange,
  stockCommand,
  type StockOutcome,
} from "./command";
import {
  codeRules,
  codesAreOn,
  codesOf,
  endCode,
  openCodes,
  takeNoteOff,
  whyNoCode,
  type DriverCode,
  type OpenCode,
} from "./driverEnding";
import { lookAtCode, spotReader } from "./driverReading";
import { signedCustomerReader } from "./jobsReading";
import { loadOf } from "./loadsShared";
import { asked, putOn, truckLeaves } from "./loadsWriting";
import { ownerReader } from "./palletJobs";
import { peopleReader } from "./people";
import { readOnce } from "./readOnce";
import { activeBookings, bookingsOf, truckKey } from "./shipmentsBooking";
import {
  buildingArgs,
  buildingOf,
  dayOf,
  ofWarehouse,
  refused,
  rollBack,
  rowOf,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";

const TABLE = "stockDriverCodes";
const truckArgs = {
  ...buildingArgs,
  /** The planned truck it opens. Left out: the next one of the building. */
  shipmentId: v.optional(v.id("stockShipments")),
};

interface Kept {
  readonly written: true;
  readonly documentId: Id<"stockDriverCodes">;
  readonly endsAt: number;
  /** "07:20", which is how people call it. */
  readonly time: string;
}

const timeOf = (ctx: TenantFunctionContext, at: number) =>
  businessClock(ctx.tenant.organization.settings.timezone, at).time;

/** Not exported, so nobody can call it: only `keep` below runs it. */
const makeCode = mutationWithOrg({
  args: truckArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args): Promise<StockRefusal | Kept> => {
    const { warehouseId, shipmentId } = args;
    const [rules, load] = await Promise.all([
      codeRules(ctx, warehouseId),
      shipmentId ? loadOf(ctx, { warehouseId, shipmentId }) : null,
    ]);
    const building = await buildingOf(ctx, load ?? args);
    const none = whyNoCode(rules, shipmentId ? load : "next", building);
    if (none) return none;

    const now = Date.now();
    const day = dayOf(ctx, now);
    const actorId = ctx.tenant.actor._id;
    const all = await codesOf(ctx, warehouseId);
    const good = new Set(
      (await openCodes(ctx, warehouseId, all)).map(({ code }) => code._id),
    );
    // Over without a change that ended them, as of a building that was closed.
    // They take nobody's place.
    for (const code of all) if (!good.has(code._id)) await endCode(ctx, code);
    const codes = all.filter(({ _id }) => good.has(_id));
    const before = codes.filter((code) =>
      shipmentId
        ? code.shipmentId === shipmentId
        : !code.shipmentId && code.buildingId === building!._id,
    );
    const others = codes.filter((code) => !before.includes(code));
    const { ofPerson, ofWarehouse: ofAll, make } = DRIVER_LIMITS;
    if (others.length >= ofAll)
      return refused("DRIVER_CODES_MANY", { most: ofAll });
    if (
      others.filter((code) => code.createdByUserId === actorId).length >=
      ofPerson
    )
      return refused("DRIVER_CODES_OWN", { most: ofPerson });
    const quota = await consumeActionQuota(ctx.tenantDb, actorId, make, now);
    if (!quota.allowed)
      return refused("DRIVER_CODES_OFTEN", {
        minutes: Math.ceil(quota.retryAfterMs / 60_000),
      });
    for (const code of before) await endCode(ctx, code);
    const documentId = (await ctx.tenantDb.insert(TABLE, {
      warehouseId,
      buildingId: building!._id,
      ...(load ? { shipmentId: load._id, leavesOn: load.leavesOn } : {}),
      day,
      createdAt: now,
      createdByUserId: actorId,
      rev: 0,
    })) as Id<"stockDriverCodes">;
    return {
      written: true,
      documentId,
      endsAt: businessDayStart(
        ctx.tenant.organization.settings.timezone,
        addDays(day, 1),
      ),
      time: timeOf(ctx, now),
    };
  },
});

/** Keeps a code that `make` drew, as its hash. The rights are asked here. */
export const keep = internalMutation({
  args: { ...truckArgs, codeHash: v.string() },
  returns: v.any(),
  handler: async (
    ctx,
    { codeHash, ...args },
  ): Promise<TenantFunctionOutcome<StockRefusal | Kept>> => {
    const outcome = (await tenantHandler(makeCode)(
      ctx,
      { auth: ctx.auth },
      args,
    )) as TenantFunctionOutcome<StockRefusal | Kept>;
    if (!outcome.ok || !outcome.value.written) return outcome;
    const { documentId, endsAt } = outcome.value;
    const code = (await ctx.db.get(TABLE, documentId))!;
    const routeId = await ctx.db.insert("stockDriverRoutes", {
      codeHash,
      ownerOrganizationId: code.orgId,
      codeId: documentId,
    });
    await ctx.scheduler.runAt(endsAt, internal.stock.driverCodes.end, {
      routeId,
    });
    return outcome;
  },
});

/** Midnight: the code is over, and its hash goes as well. */
export const end = internalMutation({
  args: { routeId: v.id("stockDriverRoutes") },
  returns: v.null(),
  handler: async (ctx, { routeId }) => {
    const route = await ctx.db.get("stockDriverRoutes", routeId);
    if (!route) return null;
    const requestId = mintRequestId();
    const db = createTenantDocumentAccess(
      { orgId: route.ownerOrganizationId, requestId },
      createMutationTenantStorage(ctx, requestId),
    );
    if (await db.get(TABLE, route.codeId)) await db.delete(TABLE, route.codeId);
    await ctx.db.delete("stockDriverRoutes", routeId);
    return null;
  },
});

/**
 * Makes a code for one truck and shows it this one time. The one before it is
 * over. An action, as only there the random numbers are ones nobody can work
 * out: those of a mutation come from a seed, so that it can run again.
 */
export const make = action({
  args: truckArgs,
  returns: v.any(),
  handler: async (
    ctx,
    args,
  ): Promise<
    TenantFunctionOutcome<
      StockRefusal | (Omit<Kept, "endsAt"> & { readonly code: string })
    >
  > => {
    // Whoever is not signed in costs nothing more than this.
    if (!(await ctx.auth.getUserIdentity()))
      throw new ConvexError(
        toPublicDenial({
          code: "ANONYMOUS",
          cause: "NO_IDENTITY",
          requestId: mintRequestId(),
        }),
      );
    const code = base64url(crypto.getRandomValues(new Uint8Array(CODE_BYTES)));
    const outcome: TenantFunctionOutcome<StockRefusal | Kept> =
      await ctx.runMutation(internal.stock.driverCodes.keep, {
        ...args,
        codeHash: await sha256Hex(code),
      });
    if (!outcome.ok || !outcome.value.written) return outcome as never;
    const { documentId, time } = outcome.value;
    return {
      ...outcome,
      value: { written: true, documentId, time, code },
    };
  },
});

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/** The codes that are open in this building, and what their drivers said. */
export const open = queryWithOrg({
  args: {
    ...warehouseArgs,
    // Both can come from an address.
    buildingId: v.string(),
    /** The planned truck of the page, or left out: the next one. */
    shipmentId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, buildingId, shipmentId }) => {
    const rules = await codeRules(ctx, warehouseId);
    if (!codesAreOn(rules)) return { on: false, codes: [] };
    const [codes, load] = await Promise.all([
      codesOf(ctx, warehouseId),
      shipmentId ? loadOf(ctx, { warehouseId, shipmentId }) : null,
    ]);
    const building = await buildingOf(ctx, load ?? { warehouseId, buildingId });
    const read = codeReader(ctx);
    const here = (await openCodes(ctx, warehouseId, codes))
      .filter((code) => code.building._id === buildingId)
      .sort((a, b) => a.code.createdAt - b.code.createdAt);
    const shown = notesToShow(here, load?._id);
    return {
      /** Whether this truck can have a code now. */
      on: !whyNoCode(rules, shipmentId ? load : "next", building),
      codes: await Promise.all(
        here.map((code) => read(code, shown.has(code.code._id))),
      ),
    };
  },
});

/** Pallets of notes that one page reads: eight full trucks. */
const MAX_NOTED = 8 * DRIVER_LIMITS.pallets;

/**
 * The notes one page shows: the one of its own truck, then whoever waits the
 * longest. More come up as soon as those are answered.
 */
function notesToShow(codes: readonly OpenCode[], own?: string) {
  const waiting = codes
    .flatMap(({ code, load }) =>
      code.note
        ? [
            {
              code,
              pallets: code.note.palletIds.length,
              own: load?._id === own,
            },
          ]
        : [],
    )
    .sort(
      (a, b) =>
        Number(own !== undefined && b.own) -
          Number(own !== undefined && a.own) ||
        (a.code.saidAt ?? 0) - (b.code.saidAt ?? 0),
    );
  const shown = new Set<string>();
  let pallets = 0;
  for (const one of waiting) {
    pallets += one.pallets;
    if (pallets > MAX_NOTED) break;
    shown.add(one.code._id);
  }
  return shown;
}

function codeReader(ctx: TenantFunctionContext) {
  const person = peopleReader(ctx);
  const customer = signedCustomerReader(ctx);
  const owner = ownerReader(ctx);
  const spot = spotReader(ctx);
  const today = dayOf(ctx);
  const noteOf = async (
    palletIds: readonly Id<"finishedGoodsPallets">[],
    load: OpenCode["load"],
  ) => {
    const rows = await Promise.all(
      palletIds.map(async (id) => {
        const pallet = await ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          id,
        );
        const own = await owner(pallet);
        return {
          customerId: own?.job.customerId,
          pallet: {
            id,
            code: pallet.code,
            no: own?.no ?? null,
            place: await spot(pallet),
            /** The day it is for. Null: today, as nearly all are. */
            day: !own || own.day === today ? null : own.day,
            /** It lost its day meanwhile: it stays until it has one again. */
            noDay: own !== null && own.day === null,
          },
        };
      }),
    );
    const on = load ? await bookingsOf(ctx, load._id) : [];
    const parts = new Map(
      on.flatMap(({ pallet, part, pieces }) =>
        part ? [[pallet._id, pieces] as const] : [],
      ),
    );
    return {
      /** Goes back with the yes, which means this truck and no other. */
      truck: await truckKey(on.map(({ row }) => row)),
      pallets: palletIds.length,
      /** On the truck already, so they leave with these. */
      besides: on.filter(({ pallet }) => !palletIds.includes(pallet._id))
        .length,
      customers: await Promise.all(
        [...new Set(rows.map(({ customerId }) => customerId))].map(
          async (id) => ({
            customer: id ? await customer(id) : null,
            pallets: rows.flatMap(({ customerId, pallet }) =>
              customerId === id
                ? [
                    {
                      ...pallet,
                      /** Only so many pieces of it go. Null: all of them. */
                      part: parts.get(pallet.id) ?? null,
                    },
                  ]
                : [],
            ),
          }),
        ),
      ),
    };
  };
  return async ({ code, load }: OpenCode, withNote: boolean) => ({
    id: code._id,
    rev: code.rev,
    /** Null: it is for the next truck of the building. */
    truckId: load?._id ?? null,
    no: load?.no ?? null,
    at: code.createdAt,
    /** "07:20": so people tell one code from another. */
    time: timeOf(ctx, code.createdAt),
    by: await person(code.createdByUserId),
    note:
      code.note && withNote ? await noteOf(code.note.palletIds, load) : null,
  });
}

const answerArgs = {
  ...writeArgs,
  codeId: v.id(TABLE),
  /** Of the note that was read: the driver can change it until somebody says yes. */
  rev: v.number(),
};

/** The note somebody read, if it still says that. */
async function noteFor(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly codeId: string;
    readonly rev: number;
  },
) {
  const open = await lookAtCode(
    ctx,
    await rowOf<DriverCode>(ctx, TABLE, args.warehouseId, args.codeId),
  );
  // It left with another yes, or the day or the rule is over.
  if (!open) return refused("DRIVER_NOTE_OVER");
  // Before "over": whoever took it back changed it as well.
  if (open.code.rev !== args.rev) return refused("DRIVER_NOTE_CHANGED");
  const { note } = open.code;
  return note ? { ...open, note } : refused("DRIVER_NOTE_OVER");
}

/**
 * Yes, these pallets are on the truck, and it leaves: as if they were put on
 * and sent at the loading page, in one go. Whatever stops it there stops it
 * here, and then nothing has happened.
 */
export const yes = mutationWithOrg({
  args: {
    ...answerArgs,
    /** Of the note that was read: what else is on the truck leaves with it. */
    truck: v.string(),
    anyway: v.optional(v.array(asked)),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.codeId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args): Promise<StockOutcome> => {
    const run = async () => {
      // Two changes in one go, and each asks for the jobs of every pallet.
      const tenantDb = readOnce(ctx.tenantDb, "stockPackJobs");
      const own = { ...ctx, tenantDb };
      const { warehouseId, anyway } = args;
      const said = await noteFor(own, args);
      if ("written" in said) return said;
      const { code, note, load, building } = said;
      const on = load ? await activeBookings(own, load._id) : [];
      if ((await truckKey(on)) !== args.truck)
        return refused("DRIVER_TRUCK_CHANGED");
      const pallets = await Promise.all(
        note.palletIds.map((id) =>
          tenantDb.getX<Doc<"finishedGoodsPallets">>(
            "finishedGoodsPallets",
            id,
          ),
        ),
      );
      const put = await recordedChange(own, warehouseId, (inner) =>
        putOn(inner, {
          warehouseId,
          buildingId: building._id,
          shipmentId: load?._id,
          // One that jobs share counts for each of them, so the plan counts it
          // last, as `goes` does on the driver's page.
          palletIds: pallets
            .sort((a, b) => (a.jobs?.length ?? 1) - (b.jobs?.length ?? 1))
            .map(({ _id }) => _id),
          whole: true,
          said: true,
          anyway,
        }),
      );
      if ("written" in put) return put;
      const shipmentId = put.documentId as Id<"stockShipments">;
      // An entry of its own: "It has not left" leaves the truck as it was filled.
      const sent = await recordedChange(own, warehouseId, async (inner) => {
        const change = await truckLeaves(inner, { warehouseId, shipmentId });
        if ("written" in change) return change;
        const event = change.event!;
        return {
          ...change,
          event: {
            ...event,
            key: TRUCK_LEFT_BY_DRIVER,
            values: { ...event.values, time: timeOf(own, code.createdAt) },
          },
        };
      });
      if ("written" in sent)
        return rollBack(sent.error.code, sent.error.values);
      return { documentId: shipmentId, answer: sent.answer };
    };
    return answered(
      await command(ctx, args, "stock.driverCodes.yes", "stockShipments", run),
    );
  },
});

/** No: the note is gone. The code stays, so the driver can say it again. */
export const no = mutationWithOrg({
  args: answerArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.codeId },
  warehouseId: ofWarehouse,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.driverCodes.no", TABLE, async (inner) => {
      const said = await noteFor(inner, args);
      if ("written" in said) return said;
      await takeNoteOff(inner, said.code);
      return { documentId: said.code._id };
    }),
});
