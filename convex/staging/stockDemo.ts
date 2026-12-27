/**
 * Optional local stock for the storage map: products, about a thousand
 * pallets of different ages on the layouts in code, and work in every state.
 * Internal and guarded: it refuses to run without `ALLOW_LOCAL_TEST_SEED`,
 * a loopback Convex URL and the literal confirmation.
 *
 * Everything goes through the same functions as the screens, as a member of the
 * organisation, except new customers of the jobs. Only the days are changed
 * afterwards, so the stock has a past.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import { signDemoFunctions } from "../customers";
import * as workflow from "../finishedGoods/workflow";
import { tenantHandler } from "../lib/tenantRegistry";
import {
  compactCustomerStem,
  normalizeCustomerName,
} from "../model/customers/customers";
import { addDays, isIsoDate } from "../model/hr/calendar";
import {
  holdsOf,
  seatsOf,
  type HoldRow,
  type PalletRow,
} from "../model/stock/assemble";
import type {
  BoardPlace,
  PlaceSettings,
  PlaceState,
} from "../model/stock/board";
import { roomIn } from "../model/stock/fit";
import { importParts } from "../model/stock/importRows";
import { CANCELLED_BLOCK } from "../model/stock/reasons";
import { MAX_PALLETS, stockFunctions } from "../stock";
import { SIGN_COMPANIES } from "./signsDemoData";

export const STOCK_DEMO_CONFIRMATION = "LOCAL_STOCK_FIXTURES_V1";
const DAY_MS = 86_400_000;

function assertLocal(confirmation: string) {
  if (
    typeof process === "undefined" ||
    process.env.ALLOW_LOCAL_TEST_SEED !== "true" ||
    confirmation !== STOCK_DEMO_CONFIRMATION
  )
    throw new Error("Local stock seed is disabled");
  const url = process.env.CONVEX_CLOUD_URL ?? process.env.CONVEX_URL ?? "";
  if (url && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(url))
    throw new Error("Refusing local stock seed for a non-loopback Convex URL");
}

interface DemoProduct {
  readonly sku: string;
  readonly name: string;
  readonly condition: string;
  readonly per: number;
  readonly life?: number;
  readonly cost: number;
  readonly from: string;
  /** Millimetres. None: nobody has measured it yet. */
  readonly size?: readonly [width: number, depth: number, height: number];
}

const PRODUCTS: readonly DemoProduct[] = [
  ["SC-4030", "Shipping carton", 240, 11.5, "Central Carton", 1000],
  ["TI-12", "Tray insert", 300, 6.2, "Eastern Trays", 1000],
  ["GB-M", "Gift box M", 180, 34, "Production", 900],
  ["DS-01", "Display stand", 40, 415, "Production", 1000],
  ["SP-08", "Sleeve pack", 200, 9.8, "Production", 900],
  ["CG-90", "Corner guard", 250, 4.1, "Eastern Trays", 850],
].map(([sku, name, per, cost, from, height]) => ({
  sku: String(sku),
  name: String(name),
  condition: "AMBIENT",
  per: Number(per),
  cost: Number(cost),
  from: String(from),
  size: [1100, 1000, Number(height)] as const,
}));
const DATED: readonly DemoProduct[] = [
  {
    sku: "FR-500",
    name: "Film roll 500 mm",
    condition: "AMBIENT",
    per: 120,
    life: 365,
    cost: 268,
    from: "Siam Film",
    size: [1100, 1000, 950],
  },
  {
    sku: "LR-100",
    name: "Label roll",
    condition: "AMBIENT",
    per: 400,
    life: 120,
    cost: 57,
    from: "Thai Label",
    size: [1100, 1000, 1000],
  },
];
const UNMEASURED: DemoProduct = {
  sku: "SB-22",
  name: "Sample box, new size",
  condition: "AMBIENT",
  per: 60,
  cost: 48,
  from: "Production",
};
/** A name that does not fit on one line, made only for a job. */
const LONG_NAME: DemoProduct = {
  sku: "EX-590-BC4",
  name: "กล่องลูกฟูก 5 ชั้น ลอน BC พิมพ์ 4 สี เคลือบเงา สำหรับส่งออก 590 × 390 × 410 มม.",
  condition: "AMBIENT",
  per: 150,
  cost: 42,
  from: "Production",
  size: [1100, 1000, 1500],
};
const GOODS = [...PRODUCTS, ...DATED];
const ALL_PRODUCTS = [...GOODS, UNMEASURED, LONG_NAME];

/**
 * Jobs that are packed on pallets, `days` from today, and how many pallets of
 * them are full already. Most customers have a sign, see `SIGN_COMPANIES`.
 */
const JOBS = [
  [-3, "FO69120038", "Kanda Motor", "DS-01", 320, 40, 3],
  [-1, "FO69120041", "Northgate Foods", "SC-4030", 960, 240, 4],
  [0, "FO69120043", "Sunpeak", "SP-08", 400, 200, 2],
  [0, "FO69120044", "Northgate Foods", "TI-12", 1800, 300, 2],
  [0, "FO69120046", "ศรีเมฆา อิเล็กทรอนิกส์", "GB-M", 500, 180, 0],
  [0, "FO69120047", "Sunpeak", LONG_NAME.sku, 1050, 150, 0],
  [1, "FO69120050", "Wintermark", "SP-08", 800, 200, 1],
  [1, "FO69120051", "ศรีเมฆา อิเล็กทรอนิกส์", "GB-M", 5400, 180, 12],
  [2, "FO69120053", "Kanda Motor", "CG-90", 1250, 250, 0],
  [4, "FO69120056", "Northgate Foods", "SC-4030", 2300, 240, 0],
  [6, "FO69120058", "Sunpeak", "SP-08", 200, 200, 0],
  [18, "FO69120063", "Wintermark", "DS-01", 90, 40, 0],
  [-6, "FO69120029", "Wintermark", "TI-12", 900, 300, 0],
] as const;
/** One more pallet of this job was tapped by mistake. */
const JOB_WITH_UNDONE = "FO69120044";
/** One pallet of this job is on its spot already. */
const JOB_WITH_STORED = "FO69120038";
/** This one is not made any more. */
const STOPPED_JOB = "FO69120029";
/** The customer cancelled the last pallet of this job, so it may not leave. */
const JOB_WITH_CANCELLED = "FO69120051";
/** A truck took these pallets today: all of one job, a part of another. */
const LEFT_TODAY = { FO69120043: 2, FO69120044: 1 } as const;
/** And these are on a truck that is still being filled. */
const ON_A_TRUCK = { FO69120038: 2 } as const;
/** When the stock came, in days before today. The oldest labels expired. */
const AGES = [130, 101, 70, 43, 24, 9] as const;

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const lotOf = ({ sku }: DemoProduct, day: string) =>
  `${sku.split("-")[0]}-${day.slice(2, 4)}${day.slice(5, 7)}${Number(day.slice(8)) < 16 ? "A" : "B"}`;

type Building = Id<"storageBuildings">;
type Pallets = Id<"finishedGoodsPallets">[];
interface Spot extends PlaceState {
  readonly id: Id<"locations">;
}
interface Answer {
  readonly ok: boolean;
  readonly value?: unknown;
}

/** The parts of the app the seed uses, by the name of their file. */
const PARTS = { ...stockFunctions, workflow, signs: signDemoFunctions };
type FunctionName = {
  [
    Part in keyof typeof PARTS
  ]: `${Part}.${keyof (typeof PARTS)[Part] & string}`;
}[keyof typeof PARTS];

const memberArgs = {
  clerkUserId: v.string(),
  clerkOrganizationId: v.string(),
  confirmation: v.string(),
};
const callArgs = { ...memberArgs, name: v.string(), args: v.any() };
interface Site {
  readonly warehouseId: Id<"warehouses">;
  readonly clerkUserId: string;
  readonly clerkOrganizationId: string;
  readonly confirmation: string;
}

/** As this member and with their rights, like a call from the browser. */
function runAs(
  ctx: QueryCtx | MutationCtx,
  call: {
    readonly name: string;
    readonly args: object;
    readonly clerkUserId: string;
    readonly clerkOrganizationId: string;
    readonly confirmation: string;
  },
) {
  assertLocal(call.confirmation);
  const [part, name] = call.name.split(".") as [keyof typeof PARTS, string];
  const ref = (PARTS[part] as Readonly<Record<string, object>>)[name]!;
  const identity = {
    subject: call.clerkUserId,
    org_id: call.clerkOrganizationId,
    issuer: "stock-demo",
    tokenIdentifier: `stock-demo|${call.clerkUserId}`,
  };
  const source = { auth: { getUserIdentity: async () => identity } };
  return tenantHandler(ref)(ctx, source, call.args) as Promise<Answer>;
}
export const read = internalQuery({
  args: callArgs,
  returns: v.any(),
  handler: (ctx, args) => runAs(ctx, args),
});
export const write = internalMutation({
  args: callArgs,
  returns: v.any(),
  handler: (ctx: MutationCtx, args) => runAs(ctx, args),
});

/** Calls a function of the app and stops the seed when it refuses. */
function caller(ctx: ActionCtx, site: Site) {
  const run = Date.now();
  let sent = 0;
  const { warehouseId, ...member } = site;
  const answer = <T>(name: string, given: Answer) => {
    const { error } = (given.value ?? {}) as { error?: unknown };
    if (!given.ok || error)
      throw new Error(`Stock seed: ${name}: ${JSON.stringify(given)}`);
    return given.value as T;
  };
  return {
    read: async <T>(name: FunctionName, args: object): Promise<T> =>
      answer<T>(
        name,
        await ctx.runQuery(internal.staging.stockDemo.read, {
          ...member,
          name,
          args: { warehouseId, ...args },
        }),
      ),
    write: async <T>(name: FunctionName, args: object): Promise<T> =>
      answer<T>(
        name,
        await ctx.runMutation(internal.staging.stockDemo.write, {
          ...member,
          name,
          args: {
            warehouseId,
            requestId: `stock-demo-${run}-${sent++}`,
            ...args,
          },
        }),
      ),
  };
}
type Call = ReturnType<typeof caller>;

/** Invented companies and customers with the colours of the factory's wall. */
async function seedSigns({ read, write }: Call) {
  const board = await read<{ companies: unknown[] }>("signs.companies", {});
  if (board.companies.length) return;
  const done = async (name: FunctionName, args: object) => {
    const answer = await write<{
      ok: boolean;
      documentId?: string;
      customerId?: string;
    }>(name, args);
    if (!answer.ok)
      throw new Error(`Stock seed: ${name}: ${JSON.stringify(answer)}`);
    return answer;
  };
  for (const { customers, ...company } of SIGN_COMPANIES) {
    const { documentId } = await done("signs.saveCompany", company);
    for (const [index, name] of customers.entries()) {
      const { customerId } = await done("signs.createCustomer", { name });
      await done("signs.setCustomerSign", {
        customerId,
        expectedVersion: 1,
        companyId: documentId,
        colour: index + 1,
      });
    }
  }
}

/** Every spot of a building with what stands on it, as the map has it. */
async function spotsOf(call: Call, buildingId: Building): Promise<Spot[]> {
  const layout = await call.read<{ places: BoardPlace[] }>("board.layout", {
    buildingId,
  });
  const marks = await call.read<{
    settings: (PlaceSettings & { placeId: string })[];
    counting: { placeId: string }[];
  }>("board.marks", { buildingId });
  const holds: HoldRow[] = [];
  const pallets = new Map<string, PalletRow>();
  const zones = [...new Set(layout.places.map(({ zoneId }) => zoneId))];
  for (let at = 0; at < zones.length; at += 50) {
    const part = await call.read<{ holds: HoldRow[]; pallets: PalletRow[] }>(
      "board.stock",
      { zoneIds: zones.slice(at, at + 50) },
    );
    holds.push(...part.holds);
    for (const pallet of part.pallets) pallets.set(pallet.id, pallet);
  }
  const settings = new Map(marks.settings.map((row) => [row.placeId, row]));
  const counted = new Set(marks.counting.map(({ placeId }) => placeId));
  return layout.places.map((place) => ({
    id: place.id as Id<"locations">,
    place,
    settings: settings.get(place.id) ?? {},
    counting: counted.has(place.id),
    seats: seatsOf(
      place,
      settings.get(place.id) ?? {},
      holdsOf(place, false, holds),
      pallets,
    ),
  }));
}

/** Free stock on a spot: nothing booked, held or moving. */
const calm = ({ seats, counting, settings, place }: Spot) =>
  !counting &&
  !settings.closed &&
  place.use !== "out" &&
  seats.length > 0 &&
  seats.every(
    ({ state, move, pallet }) =>
      state === "stored" && !move && !pallet.shipmentId && !pallet.hold,
  );

export const seed = internalAction({
  args: { ...memberArgs, warehouseId: v.id("warehouses") },
  returns: v.object({ created: v.boolean(), pallets: v.number() }),
  handler: async (
    ctx,
    site,
  ): Promise<{ created: boolean; pallets: number }> => {
    const { warehouseId, confirmation } = site;
    assertLocal(confirmation);
    const call = caller(ctx, site);
    const { read, write } = call;
    await seedSigns(call);
    const today = new Date(Date.now() + 7 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const productIds = async () =>
      new Map(
        (
          await read<{ products: { id: string; sku: string }[] }>(
            "board.products",
            {},
          )
        ).products.map(({ id, sku }) => [
          sku,
          id as Id<"finishedGoodsProducts">,
        ]),
      );
    if ((await productIds()).has(GOODS[0]!.sku))
      return { created: false, pallets: 0 };

    // Everything `work` writes happened `days` ago.
    const daysAgo = async (days: number, work: () => Promise<unknown>) => {
      const after = Date.now();
      await work();
      while (
        await ctx.runMutation(internal.staging.stockDemo.moveBack, {
          warehouseId,
          after,
          days,
          today,
          confirmation,
        })
      );
    };

    const buildings = await read<
      { id: Building; code: string; name: string }[]
    >("board.buildings", {});
    const building = (code: string) => {
      const found = buildings.find((item) => item.code === code);
      if (!found) throw new Error(`Stock seed: no building ${code}`);
      return found;
    };
    const main = building("F1-F2");
    const fg1 = building("FG1");

    // Products, their usual pallet and the least to keep.
    for (const product of ALL_PRODUCTS)
      await write("workflow.saveProduct", {
        sku: product.sku,
        name: product.name,
        unit: "pcs",
        storageFormat: "PALLET",
        defaultQuantity: product.per,
        storageCondition: product.condition,
        draft: false,
      });
    const ids = await productIds();
    const idOf = (sku: string) => ids.get(sku)!;
    for (const { sku, per, size, life, from, cost } of ALL_PRODUCTS)
      await write("products.save", {
        productId: idOf(sku),
        piecesPerPallet: per,
        ...(size
          ? {
              size: {
                widthMm: size[0],
                depthMm: size[1],
                heightMm: size[2],
              },
            }
          : {}),
        ...(life ? { shelfLifeDays: life } : {}),
        supplierName: from,
        unitCost: cost,
      });

    // Stock on about two thirds of the spots, one product to a spot.
    const next = random(20261225);
    let pallets = 0;
    for (const [index, { id: buildingId }] of [
      main,
      fg1,
      building("PD"),
    ].entries()) {
      const spots = await spotsOf(call, buildingId);
      const groups = [...new Set(spots.map(({ place }) => place.group))];
      const byAge = new Map<number, object[]>();
      for (const spot of spots) {
        if (spot.place.use === "out" || next() < 0.36) continue;
        const home = groups.indexOf(spot.place.group) * 3 + index;
        const product = GOODS[(home + Math.floor(next() * 3)) % GOODS.length]!;
        const [w, d, h] = product.size!;
        const { free } = roomIn(
          spot,
          [{ id: "", code: "", productId: product.sku, w, d, h }],
          () => product.condition,
        );
        if (!free) continue;
        const age = AGES[Math.floor(next() ** 0.6 * AGES.length)]!;
        const day = addDays(today, -age);
        const count = next() < 0.6 ? free : 1 + Math.floor(next() * free);
        pallets += count;
        byAge.set(age, [
          ...(byAge.get(age) ?? []),
          {
            line: spots.indexOf(spot) + 1,
            product: product.sku,
            pieces: product.per,
            pallets: count,
            lot: lotOf(product, day),
            ...(product.life ? { expiresOn: addDays(day, product.life) } : {}),
            place: spot.place.code,
          },
        ]);
      }
      for (const [age, rows] of byAge)
        await daysAgo(age + index, async () => {
          for (const [part, some] of importParts(
            rows as Parameters<typeof importParts>[0],
          ).entries())
            await write("importing.run", {
              buildingId,
              rows: some,
              first: part === 0,
            });
        });
    }

    const buildingId = main.id;
    const line = (sku: string, quantity: number) => ({
      productId: idOf(sku),
      unit: "PALLETS" as const,
      quantity,
    });
    const customer = (name: string) => ({ kind: "CUSTOMER" as const, name });
    const ship = (args: object) =>
      write<{ documentId: Id<"stockShipments"> }>("shipments.save", {
        buildingId,
        leavesOn: today,
        byHand: [],
        acceptShort: true,
        ...args,
      });
    const send = (shipmentId: Id<"stockShipments">) =>
      write<{ dispatchId: Id<"stockDispatches"> }>("shipments.send", {
        shipmentId,
        palletIds: [],
        rest: "KEEP",
      });

    // What left in the last weeks, and what came back of it.
    for (const [days, sku, quantity, name] of [
      [19, "SC-4030", 4, "Northgate Foods"],
      [12, "GB-M", 3, "Sunrise Cosmetics"],
      [6, "TI-12", 5, "Blue River Trading"],
      [2, "SC-4030", 2, "Harbour Retail"],
    ] as const)
      await daysAgo(days, async () => {
        const { documentId } = await ship({
          to: customer(name),
          reference: `DN-${2600 + days}`,
          lines: [line(sku, quantity)],
        });
        await send(documentId);
      });

    // Goods that came: one delivery put away, one with too much and damage.
    const deliver = (args: object) =>
      write<{ documentId: Id<"stockDeliveries"> }>("deliveries.save", {
        buildingId,
        asked: false,
        expectedOn: today,
        ...args,
      });
    await daysAgo(1, async () => {
      const { documentId } = await deliver({
        supplierName: "Siam Film",
        reference: "PO-1187",
        lines: [{ productId: idOf("FR-500"), quantity: 480 }],
      });
      await write("deliveries.receive", {
        deliveryId: documentId,
        deliveryNote: "SF-20931",
        lines: [
          {
            productId: idOf("FR-500"),
            pieces: 600,
            piecesPerPallet: 120,
            lot: "SF26-118",
            expiresOn: addDays(today, 364),
            refused: 12,
            refusedReason: "DAMAGED",
          },
        ],
      });
    });
    await deliver({
      supplierName: "Eastern Trays",
      reference: "PO-1192",
      lines: [
        { productId: idOf("TI-12"), quantity: 1200 },
        { productId: idOf("CG-90"), quantity: 500 },
      ],
    });
    const late = await deliver({
      supplierName: "Thai Label",
      reference: "PO-1179",
      lines: [{ productId: idOf("LR-100"), quantity: 800 }],
    });
    await deliver({
      supplierName: "Central Carton",
      reference: "PO-1201",
      expectedOn: addDays(today, 3),
      lines: [{ productId: idOf("SC-4030"), quantity: 2400 }],
    });
    await deliver({
      asked: true,
      supplierName: "",
      expectedOn: addDays(today, 7),
      lines: [{ productId: idOf("DS-01"), quantity: 80 }],
    });

    // Pallets that wait: ready, not measured, and with a spot kept for them.
    const made = await write<{ historyId?: string }>("handling.addPallets", {
      buildingId,
      productId: idOf("GB-M"),
      pieces: 720,
      piecesPerPallet: 180,
    });
    if (!made.historyId) throw new Error("Stock seed: nothing was added");
    await write("handling.addPallets", {
      buildingId,
      productId: idOf(UNMEASURED.sku),
      pieces: 120,
      piecesPerPallet: 60,
    });

    // From here on every example gets spots of its own.
    const spots = await spotsOf(call, buildingId);
    const taken = new Set<string>();
    const take = (
      what: string,
      fits: (spot: Spot) => boolean,
      count = 1,
    ): Spot[] => {
      const found = spots
        .filter((spot) => !taken.has(spot.id) && fits(spot))
        .slice(0, count);
      if (found.length < count) throw new Error(`Stock seed: no spot: ${what}`);
      for (const { id } of found) taken.add(id);
      return found;
    };
    const one = (...args: [string, (spot: Spot) => boolean]) =>
      take(...args)[0]!;
    const empty = (least: number) => (spot: Spot) =>
      !spot.seats.length &&
      !spot.settings.closed &&
      !spot.place.use &&
      roomIn(
        spot,
        [{ id: "", code: "", productId: "", w: 1100, d: 1000, h: 1000 }],
        () => "",
      ).free >= least;
    const idsOf = (spot: Spot) =>
      spot.seats.map(({ pallet }) => pallet.id) as Pallets;
    const top = (spot: Spot) =>
      spot.seats.reduce((a, b) => (b.c === a.c && b.l > a.l ? b : a)).pallet
        .id as Pallets[number];

    const { waiting } = await read<{ waiting: PalletRow[] }>("board.unplaced", {
      buildingId,
    });
    const giftBoxes = waiting.filter(
      ({ productId }) => productId === idOf("GB-M"),
    );
    await write("handling.putAway", {
      buildingId,
      locationId: one("reserve", empty(2)).id,
      palletIds: giftBoxes.slice(0, 2).map(({ id }) => id) as Pallets,
      how: "RESERVE",
    });

    // Moves: two planned, one on the forklift with a note.
    for (const lift of [false, false, true]) {
      const from = one("move", (spot) => calm(spot) && !spot.place.use);
      const palletIds = [top(from)];
      await write("moves.plan", {
        buildingId,
        moves: [{ palletId: palletIds[0], locationId: one("to", empty(1)).id }],
      });
      if (!lift) continue;
      await write("moves.pickUp", { buildingId, palletIds });
      await write("moves.note", {
        palletIds,
        text: "The aisle is blocked, I will try again after lunch",
      });
    }

    // Holds, problems, a closed spot and one with its own limits.
    await write("handling.hold", {
      buildingId,
      palletIds: idsOf(one("hold", calm)).slice(0, 2),
      reason: "DAMAGED",
      on: true,
    });
    await write("problems.report", {
      buildingId,
      palletId: idsOf(one("problem", calm))[0],
      reason: "WRONG_LABEL",
      text: "The label says 200, there are 180 on it",
    });
    await write("problems.report", {
      buildingId,
      locationId: one("problem", calm).id,
      reason: "OUT_OF_REACH",
    });
    await write("placeSettings.save", {
      buildingId,
      locationIds: [one("close", empty(1)).id],
      set: { closedReason: "Water on the floor" },
    });
    await write("placeSettings.save", {
      buildingId,
      locationIds: [one("limits", empty(1)).id],
      set: { stackHigh: 1 },
    });

    // Counts: one approved two weeks ago, one that waits, one half done.
    const count = async (places: Spot[], counted: number, wrong: boolean) => {
      const { documentId: countId } = await write<{ documentId: string }>(
        "counts.start",
        {
          buildingId,
          scope: { kind: "PICKED" },
          locationIds: places.map(({ id }) => id),
        },
      );
      for (const [i, spot] of places.slice(0, counted).entries()) {
        const at = { countId, locationId: spot.id };
        const off = wrong && i === 0;
        const { length } = spot.seats;
        await write("counts.enter", {
          ...at,
          number: off ? length - 1 : length,
        });
        if (off)
          await write("counts.mark", {
            ...at,
            missing: [top(spot)],
            found: [],
          });
      }
      if (counted === places.length) await write("counts.finish", { countId });
      return { countId, first: places[0]! };
    };
    await daysAgo(15, async () => {
      const { countId, first } = await count(take("count", calm, 3), 3, true);
      await write("counts.approve", {
        countId,
        reasons: [{ locationId: first.id, reason: "SHIPPED_NOT_BOOKED" }],
      });
    });
    await count(take("review", calm, 4), 4, true);
    await count(take("open", calm, 6), 2, false);

    // Shipments: late, being loaded today, short, and to our own building.
    const lateShipment = await ship({
      to: customer("Lotus Paper"),
      reference: "SO-4417",
      lines: [line("SP-08", 3)],
    });
    const loading = await ship({
      to: customer("Northgate Foods"),
      reference: "SO-4420",
      lines: [line("SC-4030", 4), line("TI-12", 2)],
    });
    const { pallets: booked } = await read<{
      pallets: { id: string; blockedBy?: unknown }[];
    }>("shipments.get", {
      shipmentId: loading.documentId,
      today,
    });
    for (const { id } of booked.filter((p) => !p.blockedBy).slice(0, 2))
      await write("shipments.tick", {
        shipmentId: loading.documentId,
        palletId: id,
        on: true,
      });
    /** The first product a building has this many free pallets of. */
    const stocked = async (at: Building, least: number, most = MAX_PALLETS) => {
      for (const { sku } of [...GOODS].reverse()) {
        const { pallets: free } = await read<{ pallets: unknown[] }>(
          "shipments.pick",
          {
            buildingId: at,
            lines: [line(sku, MAX_PALLETS)],
            byHand: [],
            today,
          },
        );
        if (free.length >= least && free.length <= most)
          return { sku, free: free.length };
      }
      throw new Error("Stock seed: no product with that much stock");
    };
    // Everything there is of one product, and three pallets more.
    const rare = await stocked(buildingId, 1, MAX_PALLETS - 3);
    await ship({
      to: customer("Sunrise Cosmetics"),
      leavesOn: addDays(today, 2),
      lines: [line(rare.sku, rare.free + 3)],
    });
    await ship({
      to: { kind: "BUILDING", buildingId: fg1.id, name: fg1.name },
      leavesOn: addDays(today, 1),
      lines: [line("CG-90", 2)],
    });
    const own = await ship({
      buildingId: fg1.id,
      to: { kind: "BUILDING", buildingId, name: main.name },
      lines: [line((await stocked(fg1.id, 2)).sku, 2)],
    });
    await send(own.documentId);

    // Two products are below their minimum.
    for (const [sku, least, orderUpTo] of [
      ["DS-01", 2_600, 3_600],
      ["LR-100", 18_000, 24_000],
      ["SC-4030", 1000, 4000],
    ] as const)
      await write("products.setMinimum", {
        buildingId,
        productId: idOf(sku),
        least,
        orderUpTo,
      });

    // Jobs that are packed on pallets, for customers of the list.
    const names = [...new Set(JOBS.map(([, , name]) => name))];
    const customerIds = await ctx.runMutation(
      internal.staging.stockDemo.addCustomers,
      { ...site, names },
    );
    const packedOf = new Map<string, Pallets>();
    for (const [days, number, name, sku, ordered, perPallet, full] of JOBS) {
      const { documentId: jobId } = await write<{ documentId: string }>(
        "jobs.create",
        {
          number,
          customerId: customerIds[names.indexOf(name)],
          productId: idOf(sku),
          ordered,
          perPallet,
          deliveryOn: addDays(today, days),
        },
      );
      const pack = () =>
        write<{ palletIds: Pallets; historyId: string }>("packing.full", {
          jobId,
          buildingId,
          pieces: perPallet,
        });
      const packed: Pallets = [];
      for (let i = 0; i < full; i++) packed.push(...(await pack()).palletIds);
      packedOf.set(number, packed);
      if (number === JOB_WITH_UNDONE) {
        const { historyId } = await pack();
        await write("history.undo", { historyId });
      }
      if (number === JOB_WITH_STORED)
        await write("handling.putAway", {
          buildingId,
          locationId: one("job", empty(1)).id,
          palletIds: packed.slice(0, 1),
          how: "PLACE",
        });
      if (number === JOB_WITH_CANCELLED)
        await write("handling.hold", {
          buildingId,
          palletIds: packed.slice(-1),
          reason: CANCELLED_BLOCK,
          on: true,
        });
      if (number !== STOPPED_JOB) continue;
      const { rev } = await read<{ rev: number }>("jobs.get", { jobId });
      await write("jobs.finish", { jobId, rev });
    }

    // Trucks that nobody planned: one left today, one is being filled.
    const fill = async (jobs: Readonly<Record<string, number>>) =>
      write<{ documentId: string }>("loads.put", {
        buildingId,
        palletIds: Object.entries(jobs).flatMap(([number, count]) =>
          packedOf.get(number)!.slice(-count),
        ),
      });
    const { documentId: shipmentId } = await fill(LEFT_TODAY);
    await write("loads.leave", { shipmentId });
    await fill(ON_A_TRUCK);

    await ctx.runMutation(internal.staging.stockDemo.makeLate, {
      shipmentId: lateShipment.documentId,
      deliveryId: late.documentId,
      today,
      confirmation,
    });
    return { created: true, pallets };
  },
});

/**
 * The customers of the jobs, in the same order: the one with this name, or a
 * new one with nothing but a name.
 */
export const addCustomers = internalMutation({
  args: {
    ...memberArgs,
    warehouseId: v.id("warehouses"),
    names: v.array(v.string()),
  },
  returns: v.array(v.id("customers")),
  handler: async (
    { db },
    { confirmation, clerkUserId, warehouseId, names },
  ) => {
    assertLocal(confirmation);
    const warehouse = await db.get(warehouseId);
    const user = await db
      .query("users")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", clerkUserId))
      .unique();
    if (!warehouse || !user) throw new Error("Stock seed: no such member");
    const now = Date.now();
    const ids: Id<"customers">[] = [];
    for (const [at, name] of names.entries()) {
      const normalizedName = normalizeCustomerName(name);
      const known = await db
        .query("customers")
        .withIndex("by_orgId_normalizedName", (q) =>
          q.eq("orgId", warehouse.orgId).eq("normalizedName", normalizedName),
        )
        .first();
      ids.push(
        known?._id ??
          (await db.insert("customers", {
            name,
            normalizedName,
            nameStem: compactCustomerStem(name),
            orgId: warehouse.orgId,
            code: `DEMO-${at + 1}`,
            status: "ACTIVE",
            version: 1,
            createdAt: now,
            createdByUserId: user._id,
            updatedAt: now,
            updatedByUserId: user._id,
          })),
      );
    }
    return ids;
  },
});

/** One round of back-dating. True while there is more. */
export const moveBack = internalMutation({
  args: {
    warehouseId: v.id("warehouses"),
    /** Rows made after this moment. */
    after: v.number(),
    days: v.number(),
    today: v.string(),
    confirmation: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, { warehouseId, after, days, today, confirmation }) => {
    assertLocal(confirmation);
    if (!isIsoDate(today)) throw new Error("Not a day");
    const ms = days * DAY_MS;
    const early = (time: number) => (time > after ? time - ms : time);
    const { db } = ctx;
    const recent = <
      T extends
        | "finishedGoodsPallets"
        | "stockCountLines"
        | "stockCounts"
        | "stockDispatches"
        | "stockHistory"
        | "stockLots"
        | "stockReceipts"
        | "stockPlaceSettings",
    >(
      table: T,
    ) =>
      db
        .query(table)
        // The type of a field is not known for several tables at once.
        .withIndex("by_creation_time", (q) =>
          q.gt("_creationTime", after as never),
        )
        .take(3000);
    for (const row of await recent("finishedGoodsPallets"))
      if (row.warehouseId === warehouseId && row.arrivedAt)
        await db.patch(row._id, { arrivedAt: early(row.arrivedAt) });
    for (const row of await recent("stockHistory"))
      await db.patch(row._id, { at: early(row.at) });
    for (const row of await recent("stockDispatches"))
      await db.patch(row._id, { sentAt: early(row.sentAt) });
    for (const row of await recent("stockReceipts"))
      await db.patch(row._id, { receivedAt: early(row.receivedAt) });
    for (const row of await recent("stockLots"))
      if (row.receivedOn === today)
        await db.patch(row._id, { receivedOn: addDays(today, -days) });
    for (const row of await recent("stockCounts"))
      await db.patch(row._id, {
        createdAt: early(row.createdAt),
        updatedAt: early(row.updatedAt),
      });
    for (const row of await recent("stockCountLines"))
      if (row.countedAt)
        await db.patch(row._id, { countedAt: early(row.countedAt) });
    for (const row of await recent("stockPlaceSettings"))
      if (row.countedAt)
        await db.patch(row._id, { countedAt: early(row.countedAt) });
    for (const row of await db.query("stockDailyFlow").collect())
      if (row.warehouseId === warehouseId && row.day === today)
        await db.patch(row._id, { day: addDays(today, -days) });
    return false;
  },
});

/** Nobody can plan something for yesterday, so it is made late here. */
export const makeLate = internalMutation({
  args: {
    shipmentId: v.id("stockShipments"),
    deliveryId: v.id("stockDeliveries"),
    today: v.string(),
    confirmation: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { shipmentId, deliveryId, today, confirmation }) => {
    assertLocal(confirmation);
    if (!isIsoDate(today)) throw new Error("Not a day");
    await ctx.db.patch(shipmentId, { leavesOn: addDays(today, -1) });
    await ctx.db.patch(deliveryId, { expectedOn: addDays(today, -3) });
    return null;
  },
});
