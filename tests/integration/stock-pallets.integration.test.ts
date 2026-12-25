import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as moves from "../../convex/stock/moves";
import en from "../../messages/en/stockPallets.json";
import th from "../../messages/th/stockPallets.json";
import { expectDenied } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  expectAllowed,
  type PlaceCode,
  type StockWorld,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type Values = Record<string, string | number>;

/** The sentence people read has to exist, and to have all its values. */
function reads(key: string, values: Values = {}) {
  for (const [locale, messages] of [
    ["en", en],
    ["th", th],
  ] as const) {
    const t = createTranslator({
      locale,
      messages: messages as Record<string, unknown>,
      onError: (error) => {
        throw error;
      },
    }) as unknown as (key: string, values: Values) => string;
    expect(t(`StockPallets.${key}`, values)).not.toMatch(/[{}]|undefined/);
  }
}

let requests = 0;
const run = (world: StockWorld, fn: unknown, args: object) =>
  call(world, fn, {
    warehouseId: world.warehouseId,
    requestId: `request-${++requests}`,
    ...args,
  });
/** Runs a command that has to work, and returns its entry in the book. */
async function done(world: StockWorld, fn: unknown, args: object) {
  const outcome = expectAllowed(await run(world, fn, args));
  expect(outcome).toMatchObject({ written: true, replayed: false });
  const entry = (await world.get(outcome.historyId as Id<"stockHistory">))!;
  reads(`events.${entry.text.key.split(".")[1]}`, entry.text.values);
  return entry;
}
async function refuses(
  world: StockWorld,
  fn: unknown,
  args: object,
  code: string,
) {
  const outcome = expectAllowed(await run(world, fn, args));
  expect(outcome).toMatchObject({ written: false, error: { code } });
  reads(`errors.${code}`, (outcome.error as { values?: Values }).values);
}
const undo = (world: StockWorld, entry: Doc<"stockHistory">) =>
  run(world, history.undo, { historyId: entry._id });
async function undone(world: StockWorld, entry: Doc<"stockHistory">) {
  expect(expectAllowed(await undo(world, entry))).toMatchObject({
    written: true,
  });
}

const at = (world: StockWorld, code: PlaceCode) => world.places[code].id;
/** "A01 0.1 STORED": where a pallet stands or what is kept for it. */
async function where(world: StockWorld, id: PalletId) {
  const pallet = (await world.get(id))!;
  const placement = pallet.placementId && (await world.get(pallet.placementId));
  if (!placement || !("slot" in placement)) return pallet.status;
  const code = placement.positionCode.split("-")[0];
  return `${code} ${placement.slot!.c}.${placement.slot!.l} ${pallet.status}`;
}
const inA = (world: StockWorld, palletIds: readonly PalletId[]) => ({
  buildingId: world.buildingId,
  palletIds,
});
const patch = (
  world: StockWorld,
  id: PalletId,
  fields: Partial<Doc<"finishedGoodsPallets">>,
) => world.t.run((ctx) => ctx.db.patch(id, fields));
const setRule = (
  world: StockWorld,
  rule: { scanLabels?: boolean; shortShipments?: "KEEP" | "BLOCK" },
) =>
  world.t.run((ctx) =>
    ctx.db.insert("stockSettings", {
      orgId: world.orgA,
      warehouseId: world.warehouseId,
      suggest: "SAME",
      scanLabels: false,
      countEveryDays: 30,
      expirySoonDays: 30,
      shortShipments: "KEEP",
      secondApprover: false,
      blindCounts: false,
      overReceivePercent: 0,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
      ...rule,
    }),
  );
/** A planned shipment that these pallets are booked for. */
async function shipment(
  world: StockWorld,
  palletIds: readonly PalletId[],
  options: { pieces?: number; byHand?: boolean } = {},
) {
  const { pieces, byHand = false } = options;
  return world.t.run(async (ctx) => {
    const shared = {
      orgId: world.orgA,
      warehouseId: world.warehouseId,
      buildingId: world.buildingId,
    };
    const by = { createdAt: 1, createdByUserId: world.userA };
    const id = await ctx.db.insert("stockShipments", {
      ...shared,
      number: "S-000101",
      status: "PLANNED",
      leavesOn: "2030-01-01",
      lines: byHand
        ? []
        : [
            {
              productId: world.products.film,
              unit: pieces === undefined ? "PALLETS" : "PIECES",
              quantity: pieces ?? palletIds.length,
            },
          ],
      ...by,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    for (const palletId of palletIds) {
      await ctx.db.insert("stockShipmentPallets", {
        ...shared,
        shipmentId: id,
        palletId,
        byHand,
        active: true,
        ...(pieces === undefined ? {} : { pieces }),
        ...by,
      });
      await ctx.db.patch(palletId, { shipmentId: id });
    }
    return id;
  });
}
const stillCounted = (world: StockWorld, code: PlaceCode) =>
  world.t.run(async (ctx) => {
    const shared = {
      orgId: world.orgA,
      warehouseId: world.warehouseId,
      buildingId: world.buildingId,
    };
    const countId = await ctx.db.insert("stockCounts", {
      ...shared,
      number: "C-000001",
      status: "OPEN",
      scope: { kind: "PLACE" },
      blind: false,
      still: true,
      places: 1,
      counted: 0,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    await ctx.db.insert("stockCountLines", {
      ...shared,
      countId,
      locationId: at(world, code),
      order: 0,
      status: "WAITING",
      active: true,
      still: true,
      expected: [],
      missing: [],
      found: [],
    });
  });

describe("putting pallets away", () => {
  it("puts waiting pallets on a place, and undoing lets them wait again", async () => {
    const world = await createStockWorld();
    const ids = [await world.pallet(), await world.pallet()];
    const entry = await done(world, handling.putAway, {
      ...inA(world, ids),
      locationId: at(world, "A01"),
      how: "PLACE",
      scanned: "SCAN",
    });
    expect(entry).toMatchObject({
      kind: "PUT_AWAY",
      text: { key: "pallets.placed", values: { pallets: 2, place: "A01" } },
    });
    expect(await where(world, ids[0]!)).toBe("A01 0.0 STORED");
    expect(await where(world, ids[1]!)).toBe("A01 1.0 STORED");
    await undone(world, entry);
    expect(await where(world, ids[0]!)).toBe("AWAITING_PLACEMENT");
    expect(await world.get(ids[0]!)).toMatchObject({
      waitingBuildingId: world.buildingId,
    });
  });

  it("uses the positions somebody chose", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 1, 0] });
    const [a, b] = [await world.pallet(), await world.pallet()];
    const place = (slots: object[], palletIds = [a, b]) => ({
      ...inA(world, palletIds),
      locationId: at(world, "A01"),
      how: "PLACE",
      slots,
    });
    const slot = (column: number, level: number) => ({ column, level });
    await refuses(
      world,
      handling.putAway,
      place([slot(1, 1)]),
      "SLOTS_DO_NOT_MATCH",
    );
    // Nothing would be under it.
    await refuses(
      world,
      handling.putAway,
      place([slot(0, 1), slot(1, 1)]),
      "SLOT_TAKEN",
    );
    await refuses(
      world,
      handling.putAway,
      place([slot(1, 0), slot(0, 0)]),
      "SLOT_TAKEN",
    );
    await done(world, handling.putAway, place([slot(1, 1), slot(1, 2)]));
    expect(await where(world, a)).toBe("A01 1.1 STORED");
    expect(await where(world, b)).toBe("A01 1.2 STORED");
    // A board of a shelf can be filled in any order.
    const c = await world.pallet();
    await done(world, handling.putAway, {
      ...place([slot(1, 1)], [c]),
      locationId: at(world, "SH1"),
    });
    expect(await where(world, c)).toBe("SH1 1.1 STORED");
  });

  it("keeps a place, confirms it, and lets it go", async () => {
    const world = await createStockWorld();
    const ids = [await world.pallet(), await world.pallet()];
    const reserve = {
      ...inA(world, ids),
      locationId: at(world, "A01"),
      how: "RESERVE",
    };
    const kept = await done(world, handling.putAway, reserve);
    expect(kept).toMatchObject({ kind: "PLANNED" });
    expect(await where(world, ids[0]!)).toBe("A01 0.0 RESERVED");
    const freed = await done(world, handling.release, inA(world, [ids[1]!]));
    expect(await where(world, ids[1]!)).toBe("AWAITING_PLACEMENT");
    await refuses(
      world,
      handling.release,
      inA(world, [ids[1]!]),
      "NOT_RESERVED",
    );
    await undone(world, freed);
    expect(await where(world, ids[1]!)).toBe("A01 1.0 RESERVED");
    const confirmed = await done(world, handling.confirm, inA(world, ids));
    expect(await where(world, ids[1]!)).toBe("A01 1.0 STORED");
    await refuses(world, handling.confirm, inA(world, ids), "NOT_RESERVED");
    await undone(world, confirmed);
    expect(await where(world, ids[1]!)).toBe("A01 1.0 RESERVED");
    // Scanning the place it is kept on is the same as confirming.
    await done(world, handling.putAway, { ...reserve, how: "PLACE" });
    expect(await where(world, ids[0]!)).toBe("A01 0.0 STORED");
  });

  it("keeps chosen positions, one on top of the other", async () => {
    const world = await createStockWorld();
    const ids = [await world.pallet(), await world.pallet()];
    const entry = await done(world, handling.putAway, {
      ...inA(world, ids),
      locationId: at(world, "A01"),
      how: "RESERVE",
      slots: [
        { column: 1, level: 0 },
        { column: 1, level: 1 },
      ],
    });
    expect(await where(world, ids[0]!)).toBe("A01 1.0 RESERVED");
    expect(await where(world, ids[1]!)).toBe("A01 1.1 RESERVED");
    await undone(world, entry);
    expect(await where(world, ids[1]!)).toBe("AWAITING_PLACEMENT");
  });

  it("takes another position in the place that was kept", async () => {
    const world = await createStockWorld();
    const id = await world.pallet();
    const put = { ...inA(world, [id]), locationId: at(world, "A01") };
    await done(world, handling.putAway, { ...put, how: "RESERVE" });
    expect(await where(world, id)).toBe("A01 0.0 RESERVED");
    await done(world, handling.putAway, {
      ...put,
      how: "PLACE",
      slots: [{ column: 1, level: 0 }],
    });
    expect(await where(world, id)).toBe("A01 1.0 STORED");
    const held = (await world.rows("finishedGoodsPlacements")).filter(
      ({ status }) => status !== "RELEASED",
    );
    expect(held).toHaveLength(1);
  });

  it("keeps places for many pallets at once, all or none", async () => {
    const world = await createStockWorld();
    const ids = [
      await world.pallet(),
      await world.pallet(),
      await world.pallet(),
    ];
    const groups = (first: PalletId[], second: PalletId[]) => ({
      buildingId: world.buildingId,
      groups: [
        { locationId: at(world, "A01"), palletIds: first },
        { locationId: at(world, "A02"), palletIds: second },
      ],
    });
    await refuses(
      world,
      handling.putAwayMany,
      groups([], ids),
      "NOT_ENOUGH_ROOM",
    );
    await refuses(world, handling.putAwayMany, groups([], []), "NO_PALLETS");
    const entry = await done(
      world,
      handling.putAwayMany,
      groups([ids[0]!], [ids[1]!, ids[2]!]),
    );
    expect(entry.text.values).toMatchObject({ pallets: 3, places: 2 });
    expect(await where(world, ids[2]!)).toBe("A02 0.1 RESERVED");
    await undone(world, entry);
    expect(await where(world, ids[2]!)).toBe("AWAITING_PLACEMENT");
  });

  it("says why a place does not take a pallet", async () => {
    const world = await createStockWorld();
    const id = await world.pallet();
    const put = (code: PlaceCode, palletId = id) => ({
      ...inA(world, [palletId]),
      locationId: at(world, code),
      how: "PLACE",
    });
    const no = (args: object, code: string) =>
      refuses(world, handling.putAway, args, code);
    await no(put("OUT"), "PLACE_FOR_BOOKED");
    await no(put("B01"), "PLACE_ELSEWHERE");
    await no(
      put("A01", await world.pallet({ size: null })),
      "PALLET_NOT_MEASURED",
    );
    await no(
      put("A01", await world.pallet({ size: [1_300, 1_000, 1_000] })),
      "PALLET_TOO_WIDE",
    );
    await no(
      put("A01", await world.pallet({ size: [1_100, 1_000, 2_900] })),
      "PALLET_TOO_HIGH",
    );
    await no(
      put("A01", await world.pallet({ at: ["A01", 0, 0] })),
      "ALREADY_PLACED",
    );
    for (const l of [0, 1]) await world.pallet({ at: ["A02", 0, l] });
    await no(put("A02"), "PLACE_FULL");
    await world.t.run((ctx) =>
      ctx.db.patch(world.products.film, { storageCondition: "COOL" }),
    );
    await no(put("DRY"), "PLACE_CONDITION");
    await stillCounted(world, "A01");
    await no(put("A01"), "PLACE_BEING_COUNTED");
    await world.t.run(async (ctx) => {
      await ctx.db.insert("stockPlaceSettings", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        locationId: at(world, "SH1"),
        closedReason: "Floor repair",
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      });
      await ctx.db.patch(world.places.DRY.zoneId, { status: "INACTIVE" });
    });
    await no(put("SH1"), "PLACE_CLOSED");
    await no(put("DRY"), "PLACE_NOT_IN_USE");
  });

  it("says why a pallet cannot be handled", async () => {
    const world = await createStockWorld();
    const id = await world.pallet();
    const put = (palletIds: PalletId[], buildingId = world.buildingId) => ({
      buildingId,
      palletIds,
      locationId: at(world, "A01"),
      how: "PLACE",
    });
    const no = (args: object, code: string) =>
      refuses(world, handling.putAway, args, code);
    await no(put([]), "NO_PALLETS");
    await no(put([id], world.otherBuildingId), "PALLET_ELSEWHERE");
    const many: PalletId[] = [];
    for (let i = 0; i < 61; i++) many.push(await world.pallet());
    await no(put(many), "TOO_MANY_PALLETS");
    await patch(world, many[0]!, {
      retiredAt: 1,
      retirementKind: "SHIPPED",
    });
    await no(put([many[0]!]), "PALLET_GONE");
    await patch(world, many[1]!, {
      retiredAt: 1,
      retirementKind: "MISSING",
    });
    await no(put([many[1]!]), "PALLET_MISSING");
    await patch(world, many[2]!, {
      warehouseId: world.warehouses.bravoA,
    });
    await no(put([many[2]!]), "PALLET_NOT_FOUND");
    const transferId = await world.t.run((ctx) =>
      ctx.db.insert("stockTransfers", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        number: "T-000001",
        fromBuildingId: world.buildingId,
        toBuildingId: world.otherBuildingId,
        status: "ON_THE_WAY",
        palletIds: [many[3]!],
        sentAt: 1,
        sentByUserId: world.userA,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    await patch(world, many[3]!, { transferId });
    await no(put([many[3]!]), "PALLET_ON_THE_WAY");
    await world.t.run((ctx) =>
      ctx.db.patch(world.places.A01.zoneId, {
        warehouseId: world.warehouses.bravoA,
      }),
    );
    await no(put([id]), "PLACE_NOT_FOUND");
    await world.t.run((ctx) =>
      ctx.db.patch(world.buildingId, { warehouseId: world.warehouses.bravoA }),
    );
    await no(put([id]), "BUILDING_NOT_FOUND");
  });

  it("asks for a scan when the warehouse wants one", async () => {
    const world = await createStockWorld();
    await setRule(world, { scanLabels: true });
    const id = await world.pallet();
    const put = {
      ...inA(world, [id]),
      locationId: at(world, "A01"),
      how: "PLACE",
    };
    await refuses(world, handling.putAway, put, "SCAN_FIRST");
    await done(world, handling.putAway, { ...put, how: "RESERVE" });
    await refuses(world, handling.confirm, inA(world, [id]), "SCAN_FIRST");
    await done(world, handling.confirm, {
      ...inA(world, [id]),
      scanned: "MANUAL",
    });
    expect((await world.rows("finishedGoodsPlacements")).at(-1)).toMatchObject({
      status: "STORED",
      verificationMethod: "MANUAL",
    });
  });

  it("measures pallets that wait", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({ size: null });
    const size = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_200 };
    const args = { ...inA(world, [id]), ...size };
    await refuses(
      world,
      handling.setSize,
      { ...args, heightMm: 5_000 },
      "SIZE_INVALID",
    );
    const entry = await done(world, handling.setSize, args);
    expect(await world.get(id)).toMatchObject({
      lengthMm: 1_000,
      status: "AWAITING_PLACEMENT",
    });
    await refuses(world, handling.setSize, args, "ALREADY_MEASURED");
    await undone(world, entry);
    expect(await world.get(id)).toMatchObject({
      status: "AWAITING_MEASUREMENT",
    });
    expect((await world.get(id))!.heightMm).toBeUndefined();
  });
});

describe("stock that comes, changes and goes by hand", () => {
  const added = (world: StockWorld) => ({
    buildingId: world.buildingId,
    productId: world.products.film,
    pieces: 250,
    piecesPerPallet: 100,
  });

  it("adds pallets with their lot, and takes them away again", async () => {
    const world = await createStockWorld();
    const lot = { code: "l-77", expiresOn: "2031-05-01", unitCost: 2 };
    const entry = await done(world, handling.addPallets, {
      ...added(world),
      lot,
      size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 },
      note: "Found behind the rack",
    });
    expect(entry).toMatchObject({
      kind: "RECEIVED",
      lines: [{ pallets: 3, pieces: 250, value: 500, lot: "L-77" }],
    });
    const pallets = await world.rows("finishedGoodsPallets");
    expect(pallets.map((p) => p.quantity)).toEqual([100, 100, 50]);
    expect(pallets[0]).toMatchObject({
      status: "AWAITING_PLACEMENT",
      expiresOn: "2031-05-01",
      waitingBuildingId: world.buildingId,
    });
    expect(await world.rows("stockLots")).toMatchObject([{ codeKey: "L-77" }]);
    // The same lot is used again, whatever the case.
    await done(world, handling.addPallets, {
      ...added(world),
      lot: { code: "L-77" },
    });
    expect(await world.rows("stockLots")).toHaveLength(1);
    await undone(world, entry);
    expect(await world.get(pallets[0]!._id)).toMatchObject({
      retirementKind: "UNDONE",
    });
  });

  it("checks what is added", async () => {
    const world = await createStockWorld();
    const no = (args: object, code: string) =>
      refuses(world, handling.addPallets, { ...added(world), ...args }, code);
    await no({ pieces: 0 }, "PIECES_INVALID");
    await no({ piecesPerPallet: 1.23456 }, "PIECES_INVALID");
    await no({ pieces: 6_001 }, "TOO_MANY_PALLETS");
    await no(
      { size: { widthMm: 10, depthMm: 1_000, heightMm: 1_000 } },
      "SIZE_INVALID",
    );
    await no({ note: "x".repeat(501) }, "TEXT_TOO_LONG");
    await no({ lot: { code: "x".repeat(25) } }, "LOT_TOO_LONG");
    await no({ lot: { code: "L", expiresOn: "31/12/2030" } }, "DATE_INVALID");
    await no({ lot: { code: "L", expiresOn: "2020-01-01" } }, "LOT_EXPIRED");
    await no({ lot: { code: "L", unitCost: -1 } }, "COST_INVALID");
    await done(world, handling.addPallets, {
      ...added(world),
      lot: { code: "PLAIN" },
    });
    await done(world, handling.addPallets, {
      ...added(world),
      lot: { code: "DATED", expiresOn: "2031-01-01" },
    });
    const dated = (code: string) => ({
      lot: { code, expiresOn: "2032-01-01" },
    });
    await no(dated("PLAIN"), "LOT_WITHOUT_DATE");
    await no(dated("DATED"), "LOT_OTHER_DATE");
    await no(
      { productId: world.products.label, lot: { code: "PLAIN" } },
      "LOT_OTHER_PRODUCT",
    );
    await world.t.run((ctx) =>
      ctx.db.insert("stockProducts", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        productId: world.products.film,
        shelfLifeDays: 90,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    await no({}, "LOT_NEEDED");
    await no({ lot: { code: "NEW" } }, "LOT_DATE_NEEDED");
    await world.t.run((ctx) =>
      ctx.db.patch(world.products.label, { status: "ARCHIVED" }),
    );
    await no({ productId: world.products.label }, "PRODUCT_NOT_FOUND");
  });

  it("corrects pieces and size, and says what does not fit", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({ at: ["A01", 0, 0] });
    const size = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_400 };
    const no = (args: object, code: string) =>
      refuses(
        world,
        handling.correct,
        { palletId: id, reason: "COUNTED_AGAIN", ...args },
        code,
      );
    await no({}, "NOTHING_CHANGED");
    await no({ pieces: 90, reason: " " }, "REASON_NEEDED");
    await no({ pieces: -1 }, "PIECES_INVALID");
    await no({ size: { ...size, heightMm: 1 } }, "SIZE_INVALID");
    await no({ size: { ...size, heightMm: 2_500 } }, "PALLET_TOO_HIGH");
    await no({ size: { ...size, widthMm: 2_000 } }, "PALLET_TOO_WIDE");
    await no({ pieces: 90, rev: 1 }, "CHANGED_MEANWHILE");
    const entry = await done(world, handling.correct, {
      palletId: id,
      pieces: 90,
      size,
      reason: "COUNTED_AGAIN",
      rev: (await world.get(id))!.updatedAt,
    });
    expect(entry).toMatchObject({
      kind: "CORRECTED",
      text: { key: "pallets.corrected", values: { from: 100, to: 90 } },
      lines: [{ pallets: 0, pieces: -10 }],
      reason: "COUNTED_AGAIN",
    });
    await undone(world, entry);
    expect(await world.get(id)).toMatchObject({
      quantity: 100,
      heightMm: 1_000,
    });
    await done(world, handling.correct, {
      palletId: id,
      size,
      reason: "TYPED_WRONG",
    });
    await shipment(world, [id]);
    await no({ pieces: 50 }, "PALLET_BOOKED");
  });

  it("holds pallets, takes them off their shipment, and puts them back on it", async () => {
    const world = await createStockWorld();
    const [a, b] = [
      await world.pallet({ at: ["A01", 0, 0] }),
      await world.pallet({ at: ["A01", 1, 0] }),
    ];
    const shipmentId = await shipment(world, [a, b]);
    const args = { ...inA(world, [a]), reason: "QUALITY_CHECK", on: true };
    await refuses(
      world,
      handling.hold,
      { ...args, reason: "" },
      "REASON_NEEDED",
    );
    const entry = await done(world, handling.hold, args);
    expect(entry).toMatchObject({ kind: "HOLD", reason: "QUALITY_CHECK" });
    const held = (await world.get(a))!;
    expect(held.holdReason).toBe("QUALITY_CHECK");
    expect(held.shipmentId).toBeUndefined();
    // The line still asks for two pallets, so the shipment is one short.
    expect((await world.get(shipmentId))!.lines[0]!.quantity).toBe(2);
    await refuses(world, handling.hold, args, "ALREADY_ON_HOLD");
    await undone(world, entry);
    expect(await world.get(a)).toMatchObject({ shipmentId });

    const again = await done(world, handling.hold, args);
    const ended = await done(world, handling.hold, {
      ...args,
      reason: "",
      on: false,
    });
    expect(ended.text.key).toBe("pallets.unheld");
    await refuses(world, handling.hold, { ...args, on: false }, "NOT_ON_HOLD");
    await undone(world, ended);
    // The shipment left meanwhile, so the booking cannot come back.
    await world.t.run((ctx) => ctx.db.patch(shipmentId, { status: "SENT" }));
    const late = expectAllowed(await undo(world, again));
    expect(late).toMatchObject({ error: { code: "CHANGED_SINCE" } });
  });

  it("asks a shipment for less when it may not be short", async () => {
    const world = await createStockWorld();
    await setRule(world, { shortShipments: "BLOCK" });
    const [a, b] = [
      await world.pallet({ at: ["A01", 0, 0] }),
      await world.pallet({ at: ["A01", 1, 0] }),
    ];
    const shipmentId = await shipment(world, [a, b]);
    const hold = (id: PalletId) =>
      done(world, handling.hold, {
        ...inA(world, [id]),
        reason: "DAMAGED",
        on: true,
      });
    await hold(a);
    expect((await world.get(shipmentId))!.lines[0]!.quantity).toBe(1);
    const last = await hold(b);
    expect(await world.get(shipmentId)).toMatchObject({
      status: "CANCELLED",
      lines: [],
    });
    await undone(world, last);
    expect(await world.get(shipmentId)).toMatchObject({ status: "PLANNED" });
  });

  it("gives a pallet picked by hand a line when it leaves its shipment", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({ at: ["A01", 0, 0] });
    const shipmentId = await shipment(world, [id], { byHand: true });
    await done(world, handling.takeOut, {
      ...inA(world, [id]),
      reason: "DAMAGED",
    });
    expect((await world.get(shipmentId))!.lines).toMatchObject([
      { unit: "PALLETS", quantity: 1 },
    ]);
  });

  it("takes whole pallets out, not from under another one", async () => {
    const world = await createStockWorld();
    const [low, high] = [
      await world.pallet({ at: ["A01", 0, 0], lot: "L1" }),
      await world.pallet({ at: ["A01", 0, 1] }),
    ];
    const out = (ids: PalletId[], reason: string) => ({
      ...inA(world, ids),
      reason,
    });
    await refuses(world, handling.takeOut, out([low], "LOST"), "ON_TOP");
    await refuses(
      world,
      handling.takeOut,
      out([low, high], "BORED"),
      "REASON_NEEDED",
    );
    const entry = await done(world, handling.takeOut, {
      ...out([low, high], "USED_INSIDE"),
      party: "TEAM_QUALITY",
      note: "Line test",
    });
    expect(entry).toMatchObject({
      kind: "USED",
      reason: "USED_INSIDE",
      party: "TEAM_QUALITY",
      text: { values: { note: "Line test" } },
    });
    expect(entry.lines.map((line) => line.pieces)).toEqual([-100, -100]);
    expect(await world.get(low)).toMatchObject({ retirementKind: "USED" });
    await undone(world, entry);
    expect(await where(world, high)).toBe("A01 0.1 STORED");
    await done(world, handling.takeOut, out([high], "SENT_BACK"));
    expect(await world.get(high)).toMatchObject({
      retirementKind: "SENT_BACK",
    });
    await stillCounted(world, "A01");
    await refuses(
      world,
      handling.takeOut,
      out([low], "LOST"),
      "PLACE_BEING_COUNTED",
    );
  });

  it("finds a missing pallet again, or gives it up", async () => {
    const world = await createStockWorld();
    const [a, b] = [await world.pallet(), await world.pallet()];
    for (const id of [a, b])
      await patch(world, id, {
        retiredAt: 5,
        retirementKind: "MISSING",
        retirementReason: "MISSING_AT_COUNT",
        missingFromLocationId: at(world, "A02"),
      });
    const found = { palletId: a, locationId: at(world, "A01") };
    await refuses(
      world,
      handling.found,
      { ...found, locationId: at(world, "OUT") },
      "PLACE_FOR_BOOKED",
    );
    const entry = await done(world, handling.found, found);
    expect(entry).toMatchObject({
      kind: "FOUND",
      lines: [{ pallets: 1, pieces: 100 }],
    });
    const back = (await world.get(a))!;
    expect(back.retiredAt).toBeUndefined();
    expect(back.retirementKind).toBeUndefined();
    expect(back.missingFromLocationId).toBeUndefined();
    expect(await where(world, a)).toBe("A01 0.0 STORED");
    await refuses(world, handling.found, found, "NOT_MISSING");
    await undone(world, entry);
    expect(await world.get(a)).toMatchObject({ retirementKind: "MISSING" });

    const give = { palletIds: [a, b], reason: "Looked everywhere" };
    await refuses(
      world,
      handling.writeOffMissing,
      { ...give, reason: "" },
      "REASON_NEEDED",
    );
    const gone = await done(world, handling.writeOffMissing, give);
    // The count took them off the stock already.
    expect(gone).toMatchObject({ kind: "WRITTEN_OFF", lines: [] });
    expect(await world.get(b)).toMatchObject({
      retiredAt: 5,
      retirementKind: "WRITTEN_OFF",
    });
    await refuses(world, handling.writeOffMissing, give, "NOT_MISSING");
    await undone(world, gone);
    expect(await world.get(b)).toMatchObject({ retirementKind: "MISSING" });
  });
});

describe("taking pieces off a pallet", () => {
  const NEW = { kind: "NEW" };

  it("puts them on a new pallet that keeps the lot, the hold and its age", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({
      at: ["A01", 0, 0],
      lot: "L1",
      expiresOn: "2031-01-01",
      holdReason: "DAMAGED",
      days: 40,
    });
    const entry = await done(world, handling.takePieces, {
      palletId: id,
      pieces: 30,
      to: { ...NEW, heightMm: 500 },
    });
    expect(entry).toMatchObject({
      kind: "CORRECTED",
      lines: [{ pallets: 1, pieces: 0 }],
      text: { key: "pallets.split" },
    });
    const source = (await world.get(id))!;
    const made = (await world.rows("finishedGoodsPallets")).at(-1)!;
    expect(source.quantity).toBe(70);
    expect(made).toMatchObject({
      quantity: 30,
      lot: "L1",
      expiresOn: "2031-01-01",
      holdReason: "DAMAGED",
      arrivedAt: source.arrivedAt,
      heightMm: 500,
      status: "AWAITING_PLACEMENT",
      waitingBuildingId: world.buildingId,
    });
    await undone(world, entry);
    expect((await world.get(id))!.quantity).toBe(100);
    expect(await world.get(made._id)).toMatchObject({
      retirementKind: "UNDONE",
    });
  });

  it("puts them on another pallet of the same goods", async () => {
    const world = await createStockWorld();
    const [a, b] = [
      await world.pallet({ at: ["A01", 0, 0], pieces: 40, lot: "L1", days: 9 }),
      await world.pallet({ at: ["A01", 1, 0], lot: "L1" }),
    ];
    const to = (palletId: PalletId) => ({
      palletId: a,
      pieces: 40,
      to: { kind: "PALLET", palletId },
    });
    const no = async (
      options: Parameters<StockWorld["pallet"]>[0],
      code: string,
    ) =>
      refuses(
        world,
        handling.takePieces,
        to(await world.pallet(options)),
        code,
      );
    await refuses(world, handling.takePieces, to(a), "SAME_PALLET");
    await no({}, "PALLET_NOT_PLACED");
    await no({ at: ["A02", 0, 0], lot: "L2" }, "OTHER_GOODS");
    await no({ at: ["A02", 0, 1], lot: "L1", holdReason: "X" }, "OTHER_HOLD");
    await no({ at: ["B01", 0, 0], lot: "L1" }, "PALLET_ELSEWHERE");
    const moving = await world.pallet({ at: ["SH1", 0, 0], lot: "L1" });
    await done(world, moves.plan, {
      buildingId: world.buildingId,
      moves: [{ palletId: moving, locationId: at(world, "A01") }],
    });
    await refuses(world, handling.takePieces, to(moving), "PALLET_MOVING");
    const entry = await done(world, handling.takePieces, to(b));
    // The emptied pallet is gone, the pieces are not.
    expect(entry.lines).toMatchObject([{ pallets: -1, pieces: 0 }]);
    expect(await world.get(a)).toMatchObject({ retirementKind: "REPACKED" });
    expect((await world.get(b))!.quantity).toBe(140);
    await undone(world, entry);
    expect(await where(world, a)).toBe("A01 0.0 STORED");
    expect((await world.get(b))!.quantity).toBe(100);
    await shipment(world, [b]);
    await refuses(world, handling.takePieces, to(b), "PALLET_BOOKED");
  });

  it("takes them out of the stock with a reason", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A01", 0, 1] });
    const out = (pieces: number, reason = "SAMPLE") => ({
      palletId: id,
      pieces,
      to: { kind: "OUT", reason, party: "TEAM_SALES" },
    });
    const no = (args: object, code: string) =>
      refuses(world, handling.takePieces, args, code);
    await no(out(0), "PIECES_INVALID");
    await no(out(101), "NOT_ENOUGH_PIECES");
    await no(out(5, "BORED"), "REASON_NEEDED");
    await no(out(100), "ON_TOP");
    await no({ ...out(100), to: NEW }, "NOTHING_TO_SPLIT");
    await no({ ...out(5), to: { ...NEW, heightMm: 5 } }, "SIZE_INVALID");
    await no({ ...out(5), rev: 1 }, "CHANGED_MEANWHILE");
    const entry = await done(world, handling.takePieces, out(5));
    expect(entry).toMatchObject({
      kind: "USED",
      lines: [{ pallets: 0, pieces: -5 }],
    });
    await undone(world, entry);
    // 60 of the 100 pieces are promised.
    await shipment(world, [id], { pieces: 60 });
    await no(out(41), "PALLET_BOOKED");
    await done(world, handling.takePieces, out(40));
  });

  it("needs approval to take pieces out, and the cost right for a price", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const id = await world.pallet({ at: ["A01", 0, 0] });
    await world.t.run(async (ctx) => {
      const role = (await ctx.db.query("roles").collect()).find(
        (row) => row.orgId === world.orgA && row.key === "SUPERVISOR",
      )!;
      for (const permissionCode of ["stock.pallets.move", "stock.goods.handle"])
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId: role._id,
          permissionCode,
        });
    });
    const take = { palletId: id, pieces: 5 };
    await refuses(
      world,
      handling.takePieces,
      { ...take, to: { kind: "OUT", reason: "SAMPLE" } },
      "NOT_ALLOWED",
    );
    await done(world, handling.takePieces, { ...take, to: NEW });
    await refuses(
      world,
      handling.addPallets,
      {
        buildingId: world.buildingId,
        productId: world.products.film,
        pieces: 1,
        piecesPerPallet: 1,
        lot: { code: "L", unitCost: 3 },
      },
      "NOT_ALLOWED",
    );
  });
});

describe("rights and pages", () => {
  it("denies every command to somebody without the right", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const id = await world.pallet();
    const locationId = at(world, "A01");
    const some = inA(world, [id]);
    const size = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 };
    const commands: [unknown, object][] = [
      [handling.putAway, { ...some, locationId, how: "PLACE" }],
      [handling.putAwayMany, { buildingId: world.buildingId, groups: [] }],
      [handling.confirm, some],
      [handling.release, some],
      [handling.setSize, { ...some, ...size }],
      [
        handling.addPallets,
        {
          buildingId: world.buildingId,
          productId: world.products.film,
          pieces: 1,
          piecesPerPallet: 1,
        },
      ],
      [handling.correct, { palletId: id, pieces: 1, reason: "OTHER" }],
      [handling.hold, { ...some, reason: "DAMAGED", on: true }],
      [handling.takeOut, { ...some, reason: "LOST" }],
      [handling.takePieces, { palletId: id, pieces: 1, to: { kind: "NEW" } }],
      [handling.found, { palletId: id, locationId }],
      [handling.writeOffMissing, { palletIds: [id], reason: "x" }],
    ];
    for (const [fn, args] of commands) expectDenied(await run(world, fn, args));
    expect(await world.rows("stockHistory")).toEqual([]);
  });

  it("runs a command once for one request", async () => {
    const world = await createStockWorld();
    const args = {
      warehouseId: world.warehouseId,
      requestId: "same",
      buildingId: world.buildingId,
      productId: world.products.film,
      pieces: 10,
      piecesPerPallet: 10,
    };
    await call(world, handling.addPallets, args);
    expect(
      expectAllowed(await call(world, handling.addPallets, args)),
    ).toMatchObject({ written: true, replayed: true });
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(1);
  });

  it("shows everything about a pallet", async () => {
    const world = await createStockWorld();
    const [low, middle, high] = [
      await world.pallet({ at: ["A01", 0, 0] }),
      await world.pallet({ at: ["A01", 0, 1], lot: "OLD-1" }),
      await world.pallet({ at: ["A01", 0, 2] }),
    ];
    await shipment(world, [middle], { pieces: 20 });
    const page = (palletId: PalletId) =>
      call(world, handling.pallet, {
        warehouseId: world.warehouseId,
        palletId,
      }).then(expectAllowed);
    expect(await page(middle)).toMatchObject({
      state: "stored",
      place: { code: "A01", floor: 1, buildingId: world.buildingId },
      seat: { column: 0, level: 1 },
      onTop: [{ id: high }],
      below: { id: low },
      lot: { code: "OLD-1" },
      shipment: { number: "S-000101", pieces: 20, loaded: false },
      unitCost: 0,
      problems: [],
    });
    const waiting = await page(await world.pallet());
    expect(waiting).toMatchObject({ state: "waiting", onTop: [] });
    expect(waiting).not.toHaveProperty("place");
    await patch(world, low, { warehouseId: world.warehouses.bravoA });
    expect(await page(low)).toBeNull();
  });

  it("shows a place with its history, and tickets only to who may read them", async () => {
    const world = await createStockWorld();
    await done(world, handling.putAway, {
      ...inA(world, [await world.pallet()]),
      locationId: at(world, "A01"),
      how: "PLACE",
    });
    await world.t.run(async (ctx) => {
      const scan = (factoryOrder: string, more: object = {}) =>
        ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          factoryOrder,
          productBarcodeText: "",
          source: "MANUAL",
          locationText: "A01",
          zoneId: world.places.A01.zoneId,
          mapped: true,
          createdAt: 1,
          createdByUserId: world.userA,
          updatedAt: 1,
          updatedByUserId: world.userA,
          ...more,
        });
      await scan("JOB-1");
      await scan("JOB-2", { shippedAt: 2 });
    });
    const page = await call(world, handling.place, {
      warehouseId: world.warehouseId,
      locationId: at(world, "A01"),
    }).then(expectAllowed);
    expect(page).toMatchObject({
      place: { code: "A01" },
      fit: { columns: 2, high: 3, room: 6 },
      problems: [],
      history: [{ kind: "PUT_AWAY", lines: [] }],
      tickets: { items: [{ order: "JOB-1" }], more: false },
    });
    expect(page).not.toHaveProperty("lastCount");
  });
});
