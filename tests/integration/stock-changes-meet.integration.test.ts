/**
 * What must stay true when several stock changes meet: undo after somebody
 * else worked on, counts approved late, booked pallets that are corrected.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as board from "../../convex/stock/board";
import * as counts from "../../convex/stock/counts";
import * as deliveries from "../../convex/stock/deliveries";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as importing from "../../convex/stock/importing";
import * as loads from "../../convex/stock/loads";
import * as lots from "../../convex/stock/lots";
import * as moves from "../../convex/stock/moves";
import * as placeSettings from "../../convex/stock/placeSettings";
import * as reports from "../../convex/stock/reports";
import * as shipments from "../../convex/stock/shipments";
import * as transfers from "../../convex/stock/transfers";
import { readRows } from "../../convex/model/stock/importRows";
import type { StockOutcome } from "../../convex/stock/command";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  type PlaceCode,
  type StockWorld,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type Fn = Parameters<typeof call>[1];
type Written = Extract<StockOutcome, { written: true }>;

const day = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );
let requests = 0;
const ask = async (w: StockWorld, fn: Fn, args: object = {}) =>
  expectAllowed(
    await call(w, fn, {
      warehouseId: w.warehouseId,
      requestId: `meet-${++requests}`,
      ...args,
    }),
  ) as unknown as StockOutcome;
const done = async (w: StockWorld, fn: Fn, args: object = {}) => {
  const answer = await ask(w, fn, args);
  expect(answer, JSON.stringify(answer)).toMatchObject({ written: true });
  return answer as Written;
};
/** Undoing answers with a refusal, or rolls everything back. */
const undoCode = async (w: StockWorld, { historyId }: Written) => {
  try {
    const answer = await ask(w, history.undo, { historyId });
    return answer.written ? "UNDONE" : answer.error.code;
  } catch (error) {
    return (error as { data: { code: string } }).data.code;
  }
};
const codeOf = (answer: StockOutcome) =>
  answer.written ? "WRITTEN" : answer.error.code;
const at = (w: StockWorld, code: PlaceCode) => w.places[code].id;
const later = () => new Promise((resolve) => setTimeout(resolve, 3));
const inBuilding = (w: StockWorld) => ({ buildingId: w.buildingId });

/** The place a pallet stands on. */
const standsOn = async (w: StockWorld, id: PalletId) => {
  const { placementId } = (await w.get(id))!;
  return placementId && (await w.get(placementId))!.locationId;
};
const plan = (w: StockWorld, more: object) =>
  done(w, shipments.save, {
    ...inBuilding(w),
    to: { kind: "CUSTOMER", name: "Siam" },
    leavesOn: day(1),
    lines: [],
    byHand: [],
    ...more,
  });
const send = (w: StockWorld, { documentId }: Written) =>
  done(w, shipments.send, {
    shipmentId: documentId,
    palletIds: [],
    rest: "KEEP",
  });
const takeOut = (w: StockWorld, palletId: PalletId) =>
  done(w, handling.takeOut, {
    ...inBuilding(w),
    palletIds: [palletId],
    reason: "DAMAGED",
  });
/** Pieces in stock and pieces that left with a shipment. */
const pieces = async (w: StockWorld) => {
  const rows = await w.rows("finishedGoodsPallets");
  const sum = (list: typeof rows) =>
    list.reduce((total, { quantity }) => total + quantity, 0);
  return {
    here: sum(rows.filter(({ retiredAt }) => retiredAt === undefined)),
    left: sum(rows.filter((row) => row.retirementKind === "SHIPPED")),
  };
};
const count = async (
  w: StockWorld,
  places: Partial<
    Record<PlaceCode, { missing?: PalletId[]; found?: PalletId[] }>
  >,
) => {
  const { documentId: countId } = await done(w, counts.start, {
    ...inBuilding(w),
    scope: { kind: "PICKED" },
    locationIds: Object.keys(places).map((code) => at(w, code as PlaceCode)),
    blind: false,
    still: false,
  });
  for (const [code, seen] of Object.entries(places))
    await done(w, counts.mark, {
      countId,
      locationId: at(w, code as PlaceCode),
      missing: [],
      found: [],
      ...seen,
    });
  await done(w, counts.finish, { countId });
  return () =>
    done(w, counts.approve, {
      countId,
      reasons: Object.keys(places).map((code) => ({
        locationId: at(w, code as PlaceCode),
        reason: "NOT_KNOWN",
      })),
    });
};

describe("undo, after somebody worked on", () => {
  it("leaves no pallet standing on a position that is only reserved", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A02", 0, 0] });
    const q = await w.pallet({ at: ["SH1", 0, 0] });
    await done(w, moves.plan, {
      ...inBuilding(w),
      moves: [{ palletId: p, locationId: at(w, "A01") }],
    });
    const arrived = await done(w, moves.arrive, {
      ...inBuilding(w),
      palletIds: [p],
    });
    const { column, level } = { column: 0, level: 1 };
    await done(w, moves.moveNow, {
      ...inBuilding(w),
      palletIds: [q],
      locationId: at(w, "A01"),
      slots: [{ column, level }],
    });
    expect(await undoCode(w, arrived)).toBe("UNDO_NOTHING_BELOW");
  });

  it("is not held up by a stack that was confirmed from the top", async () => {
    const w = await createStockWorld();
    const [low, high, other] = [
      await w.pallet(),
      await w.pallet(),
      await w.pallet(),
    ];
    const put = (palletIds: PalletId[], column: number, how: string) =>
      done(w, handling.putAway, {
        ...inBuilding(w),
        locationId: at(w, "A01"),
        palletIds,
        how,
        slots: palletIds.map((_, level) => ({ column, level })),
      });
    await put([low, high], 0, "RESERVE");
    const confirm = (id: PalletId) =>
      done(w, handling.confirm, { ...inBuilding(w), palletIds: [id] });
    const top = await confirm(high);
    const measured = await done(w, handling.correct, {
      palletId: high,
      size: { widthMm: 1_000, depthMm: 1_000, heightMm: 900 },
      reason: "TYPED_WRONG",
    });
    expect(await undoCode(w, measured)).toBe("UNDONE");
    // Beside it: neither made the gap in the first column.
    expect(await undoCode(w, await put([other], 1, "PLACE"))).toBe("UNDONE");
    const bottom = await confirm(low);
    expect(await undoCode(w, bottom)).toBe("UNDO_NOTHING_BELOW");
    expect(await undoCode(w, top)).toBe("UNDONE");
    expect(await undoCode(w, bottom)).toBe("UNDONE");
  });

  it("lets somebody enter a lot again with the right date", async () => {
    const w = await createStockWorld();
    await w.t.run((ctx) =>
      ctx.db.insert("stockProducts", {
        orgId: w.orgA,
        warehouseId: w.warehouseId,
        productId: w.products.film,
        shelfLifeDays: 180,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: w.userA,
        updatedByUserId: w.userA,
      }),
    );
    const [a, b] = [await w.pallet(), await w.pallet()];
    const give = (palletIds: PalletId[], expiresOn: string) =>
      done(w, lots.give, {
        ...inBuilding(w),
        palletIds,
        lot: { code: "GT-9", expiresOn },
      });
    // It has the text already, from before lots had a record.
    await w.t.run((ctx) => ctx.db.patch(a, { lot: "GT-9" }));
    expect(await undoCode(w, await give([a], day(20)))).toBe("UNDONE");
    expect(await w.rows("stockLots")).toEqual([]);
    const right = await give([a], day(200));
    // Another pallet got the lot since, so it stays.
    await give([b], day(200));
    expect(await undoCode(w, right)).toBe("UNDONE");
    expect(await w.rows("stockLots")).toMatchObject([{ expiresOn: day(200) }]);
    expect(await w.get(b)).toMatchObject({ lot: "GT-9" });
  });

  it("leaves a new lot to goods that were packed with its code since", async () => {
    const w = await createStockWorld();
    const old = await w.pallet();
    const given = await done(w, lots.give, {
      ...inBuilding(w),
      palletIds: [old],
      lot: { code: "GT-9" },
    });
    await later();
    // The older pages write the text of the lot only.
    await w.pallet({ lot: "gt-9" });
    expect(await undoCode(w, given)).toBe("UNDONE");
    expect(await w.rows("stockLots")).toHaveLength(1);
  });

  it("does not take a split back when one half was shipped", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0], pieces: 10 });
    const split = await done(w, handling.takePieces, {
      palletId: pallet,
      pieces: 6,
      to: { kind: "NEW" },
    });
    await send(w, await plan(w, { byHand: [pallet] }));
    expect(await undoCode(w, split)).toBe("CHANGED_SINCE");
    expect(await pieces(w)).toEqual({ here: 6, left: 4 });
  });

  it("does not take pieces back from a pallet that was shipped", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0], pieces: 10 });
    const target = await w.pallet({ at: ["A01", 1, 0], pieces: 10 });
    const merged = await done(w, handling.takePieces, {
      palletId: pallet,
      pieces: 6,
      to: { kind: "PALLET", palletId: target },
    });
    await send(w, await plan(w, { byHand: [target] }));
    expect(await undoCode(w, merged)).toBe("CHANGED_SINCE");
    expect(await pieces(w)).toEqual({ here: 4, left: 16 });
  });

  it("does not change the pieces of a pallet that another building received", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0], pieces: 10 });
    const corrected = await done(w, handling.correct, {
      palletId: pallet,
      pieces: 4,
      reason: "TYPED_WRONG",
    });
    await send(
      w,
      await plan(w, {
        to: { kind: "BUILDING", buildingId: w.otherBuildingId, name: "" },
        byHand: [pallet],
      }),
    );
    expect(await undoCode(w, corrected)).toBe("CHANGED_SINCE");
    const [transfer] = await w.rows("stockTransfers");
    await done(w, transfers.arrive, {
      transferId: transfer!._id,
      palletIds: [pallet],
      lost: false,
    });
    expect(await undoCode(w, corrected)).toBe("CHANGED_SINCE");
    expect((await w.get(pallet))!.quantity).toBe(4);
  });

  it.each([
    ["held", (w: StockWorld, id: PalletId) => holdOf(w, id, true)],
    ["written off", takeOut],
  ])("does not book a pallet again that was %s", async (_, change) => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const { documentId } = await plan(w, { byHand: [pallet] });
    const cancelled = await done(w, shipments.cancel, {
      shipmentId: documentId,
    });
    await change(w, pallet);
    expect(await undoCode(w, cancelled)).toBe("CHANGED_SINCE");
    const active = (await w.rows("stockShipmentPallets")).filter(
      (booking) => booking.active,
    );
    expect(active).toEqual([]);
  });

  it("does not hold a pallet again that was booked", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({
      at: ["A01", 0, 0],
      holdReason: "DAMAGED",
    });
    const released = await holdOf(w, pallet, false);
    await plan(w, { byHand: [pallet] });
    expect(await undoCode(w, released)).toBe("CHANGED_SINCE");
    expect((await w.get(pallet))!.holdReason).toBeUndefined();
  });

  it("still takes a move back when the pallet was booked since", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A02", 0, 0] });
    const moved = await done(w, moves.moveNow, {
      ...inBuilding(w),
      palletIds: [pallet],
      locationId: at(w, "A01"),
    });
    await plan(w, { byHand: [pallet] });
    expect(await undoCode(w, moved)).toBe("UNDONE");
    const { placementId, shipmentId } = (await w.get(pallet))!;
    expect((await w.get(placementId!))!.locationId).toBe(at(w, "A02"));
    expect(shipmentId).toBeDefined();
  });

  it("keeps a limit that the stacks need by now", async () => {
    const w = await createStockWorld();
    await w.pallet({ at: ["A02", 0, 0] });
    const limit = (stackHigh: number) =>
      done(w, placeSettings.save, {
        ...inBuilding(w),
        locationIds: [at(w, "A02")],
        set: { stackHigh },
      });
    await limit(1);
    const raised = await limit(2);
    await done(w, handling.putAway, {
      ...inBuilding(w),
      locationId: at(w, "A02"),
      palletIds: [await w.pallet()],
      how: "PLACE",
    });
    expect(await undoCode(w, raised)).toBe("UNDO_NO_LONGER_FITS");
    const [settings] = await w.rows("stockPlaceSettings");
    expect(settings!.stackHigh).toBe(2);
  });

  it("keeps a limit of a shelf that a pallet needs by now", async () => {
    const w = await createStockWorld();
    const limit = (stackHigh: number) =>
      done(w, placeSettings.save, {
        ...inBuilding(w),
        locationIds: [at(w, "SH1")],
        set: { stackHigh },
      });
    await limit(1);
    const raised = await limit(2);
    await w.pallet({ at: ["SH1", 0, 1] });
    expect(await undoCode(w, raised)).toBe("UNDO_NO_LONGER_FITS");
  });

  it("does not give a pallet a size back that its new place cannot take", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ size: [1_600, 1_600, 1_600] });
    const smaller = () =>
      done(w, handling.correct, {
        ...inBuilding(w),
        palletId: pallet,
        size: { widthMm: 1_000, depthMm: 1_000, heightMm: 1_000 },
        reason: "TYPED_WRONG",
      });
    expect(await undoCode(w, await smaller())).toBe("UNDONE");
    const sized = await smaller();
    await done(w, handling.putAway, {
      ...inBuilding(w),
      locationId: at(w, "A02"),
      palletIds: [pallet],
      how: "PLACE",
    });
    expect(await undoCode(w, sized)).toBe("UNDO_NO_LONGER_FITS");
    expect((await w.get(pallet))!.heightMm).toBe(1_000);
  });

  it("puts no pallet back where the limits are too small for it by now", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const away = () =>
      done(w, moves.moveNow, {
        ...inBuilding(w),
        palletIds: [pallet],
        locationId: at(w, "SH1"),
      });
    const moved = await away();
    await later();
    await done(w, placeSettings.save, {
      ...inBuilding(w),
      locationIds: [at(w, "A01")],
      set: { palletWidthMm: 900, palletDepthMm: 900 },
    });
    expect(await undoCode(w, moved)).toBe("UNDO_NO_LONGER_FITS");
    expect(await standsOn(w, pallet)).toBe(at(w, "SH1"));
  });

  it("puts no pallet back that is too high for the place by now", async () => {
    const w = await createStockWorld();
    const tall = [1_100, 1_000, 2_000] as const;
    const away = (pallet: PalletId) =>
      done(w, moves.moveNow, {
        ...inBuilding(w),
        palletIds: [pallet],
        locationId: at(w, "SH1"),
      });
    const grows = await w.pallet({ at: ["A01", 0, 0] });
    const grew = await away(grows);
    const [widthMm, depthMm, heightMm] = tall;
    await done(w, handling.correct, {
      ...inBuilding(w),
      palletId: grows,
      size: { widthMm, depthMm, heightMm },
      reason: "TYPED_WRONG",
    });
    expect(await undoCode(w, grew)).toBe("UNDO_NO_LONGER_FITS");
    // One level of A01 is higher than three. Undone, the limit leaves no trace.
    const limit = await done(w, placeSettings.save, {
      ...inBuilding(w),
      locationIds: [at(w, "A01")],
      set: { stackHigh: 1 },
    });
    const pallet = await w.pallet({ size: tall });
    await done(w, handling.putAway, {
      ...inBuilding(w),
      locationId: at(w, "A01"),
      palletIds: [pallet],
      how: "PLACE",
    });
    const moved = await away(pallet);
    expect(await undoCode(w, limit)).toBe("UNDONE");
    expect(await undoCode(w, moved)).toBe("UNDO_NO_LONGER_FITS");
  });

  it("takes a move back after the pallet planned above it went elsewhere", async () => {
    const w = await createStockWorld();
    const low = await w.pallet({ at: ["A02", 0, 0] });
    const high = await w.pallet({ at: ["SH1", 0, 0] });
    const to = (palletId: PalletId, code: PlaceCode) => ({
      ...inBuilding(w),
      palletIds: [palletId],
      locationId: at(w, code),
    });
    await done(w, moves.plan, {
      ...inBuilding(w),
      moves: [{ palletId: high, locationId: at(w, "A02") }],
    });
    const moved = await done(w, moves.moveNow, to(low, "A01"));
    await done(w, moves.moveNow, to(high, "A01"));
    await takeOut(w, high);
    expect(await undoCode(w, moved)).toBe("UNDONE");
    expect(await standsOn(w, low)).toBe(at(w, "A02"));
  });

  it("is not held up by a pallet that is too big for the place anyway", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 1, 0] });
    const big = await w.pallet({ size: [1_600, 1_600, 900] });
    const moved = await done(w, moves.moveNow, {
      ...inBuilding(w),
      palletIds: [pallet],
      locationId: at(w, "SH1"),
    });
    await later();
    const approve = await count(w, { A01: { found: [big] } });
    await approve();
    expect(await undoCode(w, moved)).toBe("UNDONE");
    expect(await standsOn(w, pallet)).toBe(at(w, "A01"));
    // It stood there like that, so it may go back, whatever else was set since.
    const out = await takeOut(w, big);
    await done(w, placeSettings.save, {
      ...inBuilding(w),
      locationIds: [at(w, "A01")],
      set: { condition: "DRY" },
    });
    expect(await undoCode(w, out)).toBe("UNDONE");
    expect(await standsOn(w, big)).toBe(at(w, "A01"));
  });

  it("brings no pallet to the waiting area that is not booked any more", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const { documentId: shipmentId } = await plan(w, { byHand: [pallet] });
    await done(w, shipments.bringOut, { shipmentId });
    const stopped = await done(w, moves.cancel, {
      ...inBuilding(w),
      palletIds: [pallet],
    });
    const held = await holdOf(w, pallet, true);
    expect(await undoCode(w, stopped)).toBe("PLACE_FOR_BOOKED");
    expect(await undoCode(w, held)).toBe("UNDONE");
    expect(await undoCode(w, stopped)).toBe("UNDONE");
  });

  it("puts nothing back on a place that left the layout", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A02", 0, 0] });
    const moved = await done(w, moves.moveNow, {
      ...inBuilding(w),
      palletIds: [pallet],
      locationId: at(w, "A01"),
    });
    await w.t.run(async (ctx) => {
      await ctx.db.patch(at(w, "A02"), { status: "INACTIVE" });
      await ctx.db.patch(w.places.A02.zoneId, { status: "INACTIVE" });
    });
    expect(await undoCode(w, moved)).toBe("PLACE_NOT_IN_USE");
    const { placementId } = (await w.get(pallet))!;
    expect((await w.get(placementId!))!.locationId).toBe(at(w, "A01"));
  });

  it.each(["planned", "picked up"])(
    "does not take a pallet off its place while it has a move that is %s",
    async (state) => {
      const w = await createStockWorld();
      const pallet = await w.pallet();
      const placed = await done(w, handling.putAway, {
        ...inBuilding(w),
        locationId: at(w, "A01"),
        palletIds: [pallet],
        how: "PLACE",
      });
      await done(w, moves.plan, {
        ...inBuilding(w),
        moves: [{ palletId: pallet, locationId: at(w, "A02") }],
      });
      if (state === "picked up")
        await done(w, moves.pickUp, { ...inBuilding(w), palletIds: [pallet] });
      expect(await undoCode(w, placed)).toBe("CHANGED_SINCE");
      await done(w, moves.arrive, { ...inBuilding(w), palletIds: [pallet] });
      const held = (await w.rows("finishedGoodsPlacements")).filter(
        ({ status }) => status !== "RELEASED",
      );
      expect(held.map(({ locationId }) => locationId)).toEqual([at(w, "A02")]);
      expect(await w.get(pallet)).toMatchObject({
        status: "STORED",
        placementId: held[0]!._id,
      });
    },
  );

  it.each(["cancelled", "put back"])(
    "keeps no place for a pallet that left after its move was %s",
    async (how) => {
      const w = await createStockWorld();
      const pallet = await w.pallet({ at: ["A01", 0, 0] });
      const some = { ...inBuilding(w), palletIds: [pallet] };
      await done(w, moves.plan, {
        ...inBuilding(w),
        moves: [{ palletId: pallet, locationId: at(w, "A02") }],
      });
      if (how === "put back") await done(w, moves.pickUp, some);
      const ended = await done(
        w,
        how === "put back" ? moves.putBack : moves.cancel,
        some,
      );
      await takeOut(w, pallet);
      expect(await undoCode(w, ended)).toBe("CHANGED_SINCE");
      const held = (await w.rows("finishedGoodsPlacements")).filter(
        ({ status }) => status !== "RELEASED",
      );
      expect(held).toEqual([]);
    },
  );

  it("brings no move back for a pallet that stands somewhere else by now", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const some = { ...inBuilding(w), palletIds: [pallet] };
    await done(w, moves.plan, {
      ...inBuilding(w),
      moves: [{ palletId: pallet, locationId: at(w, "A02") }],
    });
    const cancelled = await done(w, moves.cancel, some);
    const moved = await done(w, moves.moveNow, {
      ...some,
      locationId: at(w, "SH1"),
    });
    expect(await undoCode(w, cancelled)).toBe("CHANGED_SINCE");
    expect(await undoCode(w, moved)).toBe("UNDONE");
    // Back where the move starts, it can go on.
    expect(await undoCode(w, cancelled)).toBe("UNDONE");
  });

  it("books and moves nothing here that another building has by now", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    await done(w, moves.plan, {
      ...inBuilding(w),
      moves: [{ palletId: pallet, locationId: at(w, "A02") }],
    });
    const moveEnded = await done(w, moves.cancel, {
      ...inBuilding(w),
      palletIds: [pallet],
    });
    const { documentId: shipmentId } = await plan(w, { byHand: [pallet] });
    const cancelled = await done(w, shipments.cancel, { shipmentId });
    await toOther(w, pallet);
    await done(w, handling.putAway, {
      buildingId: w.otherBuildingId,
      locationId: at(w, "B01"),
      palletIds: [pallet],
      how: "PLACE",
    });
    expect(await undoCode(w, cancelled)).toBe("CHANGED_SINCE");
    expect(await undoCode(w, moveEnded)).toBe("CHANGED_SINCE");
    expect((await w.get(pallet))!.shipmentId).toBeUndefined();
  });

  it("does not send a pallet back on its way that has a place reserved", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const arrived = await toOther(w, pallet);
    const there = { buildingId: w.otherBuildingId, palletIds: [pallet] };
    await done(w, handling.putAway, {
      ...there,
      locationId: at(w, "B01"),
      how: "RESERVE",
    });
    expect(await undoCode(w, arrived)).toBe("CHANGED_SINCE");
    await done(w, handling.release, there);
    expect(await undoCode(w, arrived)).toBe("UNDONE");
    expect((await w.get(pallet))!.transferId).toBeDefined();
  });

  it("books no more pieces than the shipment asks for by now", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0], pieces: 100 });
    const wants = (quantity: number) => ({
      acceptShort: true,
      lines: [{ productId: w.products.film, unit: "PIECES", quantity }],
    });
    const { documentId: shipmentId } = await plan(w, wants(100));
    const held = await holdOf(w, pallet, true);
    await plan(w, { ...wants(30), shipmentId });
    expect(await undoCode(w, held)).toBe("CHANGED_SINCE");
    await plan(w, { ...wants(100), shipmentId });
    expect(await undoCode(w, held)).toBe("UNDONE");
  });

  it("does not free a pallet that is on its way to the waiting area", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const planned = await plan(w, { byHand: [pallet] });
    await done(w, shipments.bringOut, { shipmentId: planned.documentId });
    expect(await undoCode(w, planned)).toBe("CHANGED_SINCE");
    await done(w, moves.cancel, { ...inBuilding(w), palletIds: [pallet] });
    expect(await undoCode(w, planned)).toBe("UNDONE");
    expect((await w.get(pallet))!.shipmentId).toBeUndefined();
  });

  it("does not book a pallet again that the shipment no longer asks for", async () => {
    const w = await createStockWorld();
    const one = await w.pallet({ at: ["A01", 0, 0] });
    await w.pallet({ at: ["A01", 1, 0] });
    const wants = (quantity: number) => ({
      lines: [{ productId: w.products.film, unit: "PALLETS", quantity }],
    });
    const { documentId: shipmentId } = await plan(w, wants(2));
    const held = await holdOf(w, one, true);
    await plan(w, { ...wants(1), shipmentId });
    expect(await undoCode(w, held)).toBe("CHANGED_SINCE");
    // Asked for again, it does fit.
    const { documentId: other } = await plan(w, {
      ...wants(2),
      shipmentId,
      acceptShort: true,
    });
    expect(other).toBe(shipmentId);
    expect(await undoCode(w, held)).toBe("UNDONE");
    expect((await w.get(one))!.shipmentId).toBe(shipmentId);
  });

  it("does not change what a shipment asks for once it left", async () => {
    const w = await createStockWorld();
    await w.pallet({ at: ["A01", 0, 0] });
    const wants = (quantity: number) => ({
      lines: [{ productId: w.products.film, unit: "PALLETS", quantity }],
    });
    const { documentId: shipmentId } = await plan(w, {
      ...wants(2),
      acceptShort: true,
    });
    const fewer = await plan(w, {
      ...wants(1),
      shipmentId,
    });
    await send(w, fewer);
    expect(await undoCode(w, fewer)).toBe("CHANGED_SINCE");
    const [after] = await w.rows("stockShipments");
    expect(after!.lines).toMatchObject([{ quantity: 1 }]);
  });

  it("does not change what a delivery brings once all of it came", async () => {
    const w = await createStockWorld();
    const wants = (quantity: number) => ({
      ...inBuilding(w),
      asked: false,
      supplierName: "Thai Film",
      expectedOn: day(1),
      lines: [{ productId: w.products.film, quantity }],
    });
    const { documentId: deliveryId } = await done(
      w,
      deliveries.save,
      wants(200),
    );
    const fewer = await done(w, deliveries.save, {
      ...wants(100),
      deliveryId,
    });
    await done(w, deliveries.receive, {
      ...inBuilding(w),
      deliveryId,
      lines: [
        {
          productId: w.products.film,
          pieces: 100,
          piecesPerPallet: 100,
          lot: "L1",
        },
      ],
    });
    expect((await w.rows("stockDeliveries"))[0]!.status).toBe("DONE");
    expect(await undoCode(w, fewer)).toBe("CHANGED_SINCE");
  });

  it("does not make a request again of an order that came in part", async () => {
    const w = await createStockWorld();
    const productId = w.products.film;
    const wanted = {
      ...inBuilding(w),
      supplierName: "Thai Film",
      expectedOn: day(1),
      lines: [{ productId, quantity: 240 }],
    };
    const { documentId: deliveryId } = await done(w, deliveries.save, {
      ...wanted,
      asked: true,
    });
    const ordered = await done(w, deliveries.save, {
      ...wanted,
      deliveryId,
      asked: false,
    });
    await done(w, deliveries.receive, {
      deliveryId,
      lines: [{ productId, pieces: 100, piecesPerPallet: 100, lot: "L1" }],
    });
    expect(await undoCode(w, ordered)).toBe("CHANGED_SINCE");
    expect((await w.rows("stockDeliveries"))[0]!.status).toBe("EXPECTED");
  });

  it("does not take a plan back that somebody booked pallets for", async () => {
    const w = await createStockWorld();
    const made = await plan(w, {
      lines: [{ productId: w.products.film, unit: "PALLETS", quantity: 1 }],
      acceptShort: true,
    });
    await later();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    await done(w, shipments.fill, { shipmentId: made.documentId });
    expect(await undoCode(w, made)).toBe("CHANGED_SINCE");
    expect((await w.get(pallet))!.shipmentId).toBe(made.documentId);
  });

  it("takes an arrival off its day instead of counting pallets out", async () => {
    const w = await createStockWorld();
    await w.t.run((ctx) =>
      ctx.db.insert("stockProducts", {
        orgId: w.orgA,
        warehouseId: w.warehouseId,
        productId: w.products.film,
        palletWidthMm: 1_100,
        palletDepthMm: 1_000,
        palletHeightMm: 1_000,
        createdAt: Date.now(),
        createdByUserId: w.userA,
        updatedAt: Date.now(),
        updatedByUserId: w.userA,
      }),
    );
    const totals = async () => {
      const sums = { in: 0, out: 0 };
      for (const row of await w.rows("finishedGoodsDailyStats"))
        if (row.customerId === undefined) {
          sums.in += row.palletsIn ?? 0;
          sums.out += row.palletsOut ?? 0;
        }
      return sums;
    };
    const rows = readRows(
      "product,pieces,pallets,lot,best before,spot\nFilm roll,100,2,NEW,,A01",
    ).flatMap((read) => ("row" in read ? [read.row] : []));
    const stock = await done(w, importing.run, {
      ...inBuilding(w),
      rows,
      first: true,
    });
    expect(await totals()).toEqual({ in: 2, out: 0 });
    expect(await undoCode(w, stock)).toBe("UNDONE");
    expect(await totals()).toEqual({ in: 0, out: 0 });
    const held = (await w.rows("finishedGoodsPlacements")).filter(
      ({ status }) => status !== "RELEASED",
    );
    expect(held).toEqual([]);
    for (const pallet of await w.rows("finishedGoodsPallets")) {
      expect(pallet).toMatchObject({ retirementKind: "UNDONE" });
      expect(pallet.placementId).toBeUndefined();
    }
    await takeOut(w, await w.pallet({ at: ["A01", 0, 0] }));
    expect(await totals()).toEqual({ in: 0, out: 1 });
  });
});

/** Sends a pallet to the other building, where it arrives. */
async function toOther(w: StockWorld, palletId: PalletId) {
  const buildingId = w.otherBuildingId;
  await send(
    w,
    await plan(w, {
      to: { kind: "BUILDING", buildingId, name: "" },
      byHand: [palletId],
    }),
  );
  const [transfer] = await w.rows("stockTransfers");
  return done(w, transfers.arrive, {
    transferId: transfer!._id,
    palletIds: [palletId],
    lost: false,
  });
}

const holdOf = (w: StockWorld, palletId: PalletId, on: boolean) =>
  done(w, handling.hold, {
    ...inBuilding(w),
    palletIds: [palletId],
    reason: on ? "DAMAGED" : "",
    on,
  });

describe("an approved count", () => {
  it("leaves a pallet that was put on its reserved place since", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet();
    await done(w, handling.putAway, {
      ...inBuilding(w),
      locationId: at(w, "A02"),
      palletIds: [pallet],
      how: "RESERVE",
    });
    await later();
    const approve = await count(w, { A01: { found: [pallet] } });
    await later();
    await done(w, handling.confirm, {
      ...inBuilding(w),
      palletIds: [pallet],
    });
    expect(await approve()).toMatchObject({ skipped: 1, waiting: 0 });
    const { placementId } = (await w.get(pallet))!;
    expect((await w.get(placementId!))!.locationId).toBe(at(w, "A02"));
  });

  it("says which found pallets wait because their place filled up", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    await w.pallet({ at: ["A02", 0, 0] });
    const approve = await count(w, {
      A01: { missing: [pallet] },
      A02: { found: [pallet] },
    });
    await done(w, handling.putAway, {
      ...inBuilding(w),
      locationId: at(w, "A02"),
      palletIds: [await w.pallet()],
      how: "PLACE",
    });
    expect(await approve()).toMatchObject({ skipped: 0, waiting: 1 });
    expect(await w.get(pallet)).toMatchObject({
      status: "AWAITING_PLACEMENT",
      waitingBuildingId: w.buildingId,
    });
  });

  it("does not write off a pallet that somebody saw on a place no longer in use", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const approve = await count(w, {
      A01: { missing: [pallet] },
      A02: { found: [pallet] },
    });
    await w.t.run(async (ctx) => {
      await ctx.db.patch(at(w, "A02"), { status: "INACTIVE" });
      await ctx.db.patch(w.places.A02.zoneId, { status: "INACTIVE" });
    });
    expect(await approve()).toMatchObject({ waiting: 1 });
    const row = (await w.get(pallet))!;
    expect(row.retiredAt).toBeUndefined();
    expect(row).toMatchObject({
      status: "AWAITING_PLACEMENT",
      waitingBuildingId: w.buildingId,
    });
  });

  it("keeps a pallet that was seen in a part that is corrected already", async () => {
    const w = await createStockWorld();
    const seen = await w.pallet({ at: ["A02", 0, 0] });
    const approve = await count(w, {
      A01: { found: [seen] },
      A02: { missing: [seen] },
    });
    const lines = await w.rows("stockCountLines");
    // As if the first part had been approved while A01 was full.
    await w.t.run((ctx) =>
      ctx.db.patch(
        lines.find(({ locationId }) => locationId === at(w, "A01"))!._id,
        { active: false },
      ),
    );
    expect(await approve()).toMatchObject({ skipped: 0, waiting: 1 });
    const row = (await w.get(seen))!;
    expect(row.retiredAt).toBeUndefined();
    expect(row).toMatchObject({
      status: "AWAITING_PLACEMENT",
      waitingBuildingId: w.buildingId,
    });
  });

  it("says nothing about a place that was counted again since", async () => {
    const w = await createStockWorld();
    const seen = await w.pallet({ at: ["A01", 0, 0] });
    const other = await w.pallet({ at: ["DRY", 0, 0] });
    const approve = await count(w, {
      A01: { missing: [seen] },
      A02: { found: [other] },
    });
    await later();
    // Somebody looks again: the pallet is there, and the other one is not.
    for (const place of ["A01", "A02"] as const) {
      const { documentId: countId } = await done(w, counts.startOne, {
        locationId: at(w, place),
      });
      await done(w, counts.enter, {
        countId,
        locationId: at(w, place),
        number: place === "A01" ? 1 : 0,
      });
      await done(w, counts.finish, { countId });
    }
    expect(await approve()).toMatchObject({ skipped: 2, waiting: 0 });
    expect((await w.get(seen))!.retiredAt).toBeUndefined();
    const { placementId } = (await w.get(other))!;
    expect((await w.get(placementId!))!.locationId).toBe(at(w, "DRY"));
  });

  it("does not lose a pallet that a newer count saw, which still waits", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const q = await w.pallet({ at: ["A01", 1, 0] });
    const first = await count(w, { A01: { missing: [p] } });
    await later();
    const second = await count(w, { A01: { missing: [q] } });
    expect(await first()).toMatchObject({ skipped: 1 });
    expect((await w.get(p))!.retiredAt).toBeUndefined();
    await second();
    expect((await w.get(p))!.retiredAt).toBeUndefined();
    expect((await w.get(q))!.retirementKind).toBe("MISSING");
  });

  const load = (w: StockWorld, { documentId }: Written, palletId: PalletId) =>
    done(w, shipments.tick, {
      shipmentId: documentId,
      palletId,
      on: true,
      scanned: "SCAN",
    });
  const lost = async (w: StockWorld) => {
    const report = expectAllowed(
      await call(w, reports.losses, {
        warehouseId: w.warehouseId,
        ...inBuilding(w),
      }),
    ) as { lost: { pieces: number } };
    return report.lost.pieces;
  };
  it.each(["before", "after"])(
    "does not lose a pallet that was loaded %s the count",
    async (when) => {
      const w = await createStockWorld();
      const p = await w.pallet({ at: ["A01", 0, 0] });
      const q = await w.pallet({ at: ["A01", 1, 0] });
      const shipment = await plan(w, { byHand: [p, q] });
      if (when === "before") await load(w, shipment, p);
      await later();
      const approve = await count(w, { A01: { missing: [p] } });
      await later();
      if (when === "after") await load(w, shipment, p);
      expect(await approve()).toMatchObject({ skipped: 1 });
      await send(w, shipment);
      expect((await w.get(p))!.retirementKind).toBe("SHIPPED");
      expect(await lost(w)).toBe(0);
    },
  );

  it.each(["the one that misses it", "the one that found it"])(
    "keeps a pallet that another waiting count found, when %s is approved first",
    async (first) => {
      const w = await createStockWorld();
      const p = await w.pallet({ at: ["A01", 0, 0] });
      const { documentId } = await plan(w, { byHand: [p] });
      const missed = await count(w, { A01: { missing: [p] } });
      await later();
      const found = await count(w, { A02: { found: [p] } });
      await later();
      if (first === "the one that misses it") {
        // It waits, because nobody approved yet where it was found.
        expect(await missed()).toMatchObject({ skipped: 0, waiting: 1 });
        expect(await standsOn(w, p)).toBeUndefined();
        await found();
      } else {
        await found();
        expect(await missed()).toMatchObject({ skipped: 1 });
      }
      expect(await standsOn(w, p)).toBe(at(w, "A02"));
      expect((await w.get(p))!.shipmentId).toBe(documentId);
      expect(await lost(w)).toBe(0);
    },
  );

  it("believes the count that misses a pallet when it was put there after another one found it", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    await count(w, { A02: { found: [p] } });
    await later();
    await done(w, moves.moveNow, {
      ...inBuilding(w),
      palletIds: [p],
      locationId: at(w, "SH1"),
    });
    await later();
    const missed = await count(w, { SH1: { missing: [p] } });
    await missed();
    expect((await w.get(p))!.retirementKind).toBe("MISSING");
  });

  it("leaves a pallet where the newest count saw it", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const q = await w.pallet({ at: ["A01", 1, 0] });
    const found = await count(w, { A02: { found: [p] } });
    const alsoFound = await count(w, { SH1: { found: [q] } });
    await later();
    // Somebody carried the first one back; the other one is missing here.
    const listed = await count(w, { A01: { missing: [q] } });
    expect(await found()).toMatchObject({ skipped: 1 });
    expect(await standsOn(w, p)).toBe(at(w, "A01"));
    await listed();
    await alsoFound();
    expect(await standsOn(w, q)).toBe(at(w, "SH1"));
  });

  it("leaves a pallet where a newer count was as listed", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const found = await count(w, { A02: { found: [p] } });
    await later();
    await count(w, { A01: {} });
    await found();
    expect(await standsOn(w, p)).toBe(at(w, "A01"));
  });

  it("puts a pallet where it was found last", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const older = await count(w, { A02: { found: [p] } });
    await later();
    const newer = await count(w, { SH1: { found: [p] } });
    await later();
    await older();
    await newer();
    expect(await standsOn(w, p)).toBe(at(w, "SH1"));
  });

  it("puts a pallet where it was found last in the same count", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["SH1", 0, 0] });
    const { documentId: countId } = await done(w, counts.start, {
      ...inBuilding(w),
      scope: { kind: "PICKED" },
      locationIds: [at(w, "A01"), at(w, "A02")],
      still: false,
    });
    for (const code of ["A02", "A01"] as const) {
      await done(w, counts.mark, {
        countId,
        locationId: at(w, code),
        missing: [],
        found: [p],
      });
      await later();
    }
    await done(w, counts.finish, { countId });
    const { historyId } = await done(w, counts.approve, {
      countId,
      reasons: (["A01", "A02"] as const).map((code) => ({
        locationId: at(w, code),
        reason: "NOT_KNOWN",
      })),
    });
    expect(await standsOn(w, p)).toBe(at(w, "A01"));
    const entry = (await w.get(historyId as Id<"stockHistory">))!;
    expect(entry.text.values).toMatchObject({ found: 1 });
  });

  it("keeps a pallet off the place where it was found first, also in parts", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["SH1", 0, 0] });
    const approve = await count(w, {
      A02: { found: [p] },
      A01: { found: [p] },
    });
    const last = (await w.rows("stockCountLines")).find(
      ({ locationId }) => locationId === at(w, "A01"),
    )!;
    // As if the part with A01 had been approved while A01 was full.
    await w.t.run(async (ctx) => {
      await ctx.db.patch(last._id, {
        active: false,
        countedAt: last.countedAt! + 1,
      });
      const { placementId } = (await ctx.db.get(p))!;
      await ctx.db.patch(placementId!, { status: "RELEASED" });
      await ctx.db.patch(p, {
        placementId: undefined,
        status: "AWAITING_PLACEMENT",
        waitingBuildingId: w.buildingId,
      });
    });
    expect(await approve()).toMatchObject({ skipped: 0, waiting: 1 });
    expect((await w.get(p))!.placementId).toBeUndefined();
  });

  it("does not say that a pallet waits which the next part places", async () => {
    const w = await createStockWorld();
    await done(w, placeSettings.save, {
      ...inBuilding(w),
      locationIds: [at(w, "A01")],
      set: { palletWidthMm: 300, palletDepthMm: 300 },
    });
    // As many as one part of an approval takes.
    const found: PalletId[] = [];
    for (let i = 0; i < 50; i++)
      found.push(await w.pallet({ size: [300, 300, 900] }));
    const approve = await count(w, {
      A01: { found },
      A02: { found: [found[0]!] },
    });
    expect(await approve()).toMatchObject({ left: 1, waiting: 0, skipped: 0 });
    expect(await approve()).toMatchObject({ left: 0, waiting: 0, skipped: 0 });
    expect(await standsOn(w, found[0]!)).toBe(at(w, "A02"));
  });

  it("keeps an older stack on its exact spot when the lowest one is gone", async () => {
    const w = await createStockWorld();
    const { zoneId, id } = w.places.A01;
    const spot = "A01-L" as PlaceCode;
    const low = await w.pallet({ at: ["A01", 0, 0] });
    const high = await w.pallet({ at: ["A01", 0, 1] });
    await w.t.run(async (ctx) => {
      await ctx.db.patch(zoneId, { mode: "FLOOR_POSITIONS" });
      const { _id: _a, _creationTime: _b, ...area } = (await ctx.db.get(id))!;
      const locationId = await ctx.db.insert("locations", {
        ...area,
        code: spot,
      });
      const own = (await ctx.db.query("storagePositions").collect()).find(
        (position) => position.zoneId === zoneId,
      )!;
      const { _id: _c, _creationTime: _d, ...position } = own;
      const supportPositionId = await ctx.db.insert("storagePositions", {
        ...position,
        locationId,
        code: spot,
        kind: "FLOOR",
        isDefault: false,
      });
      w.places[spot] = { id: locationId, zoneId };
      // As the older pages wrote them: only the lowest one names the spot.
      const placementOf = async (pallet: PalletId) =>
        (await ctx.db.get(pallet))!.placementId!;
      const slot = undefined;
      await ctx.db.patch(await placementOf(low), { slot, supportPositionId });
      await ctx.db.patch(await placementOf(high), {
        slot,
        supportPalletId: low,
      });
    });
    const approve = await count(w, { [spot]: { missing: [low] } });
    await approve();
    const page = await call(w, handling.pallet, {
      warehouseId: w.warehouseId,
      palletId: high,
    });
    expect(expectAllowed(page)).toMatchObject({
      place: { code: spot },
      seat: { level: 0 },
    });
  });

  it("counts a pallet once that was found twice and waits", async () => {
    const w = await createStockWorld();
    const p = await w.pallet();
    await w.pallet({ at: ["A02", 0, 0] });
    const { documentId: countId } = await done(w, counts.start, {
      ...inBuilding(w),
      scope: { kind: "PICKED" },
      locationIds: [at(w, "A01"), at(w, "A02")],
      still: false,
    });
    for (const code of ["A01", "A02"] as const) {
      await done(w, counts.mark, {
        countId,
        locationId: at(w, code),
        missing: [],
        found: [p],
      });
      await later();
    }
    await done(w, counts.finish, { countId });
    await done(w, handling.putAway, {
      ...inBuilding(w),
      locationId: at(w, "A02"),
      palletIds: [await w.pallet()],
      how: "PLACE",
    });
    expect(
      await done(w, counts.approve, {
        countId,
        reasons: (["A01", "A02"] as const).map((code) => ({
          locationId: at(w, code),
          reason: "NOT_KNOWN",
        })),
      }),
    ).toMatchObject({ skipped: 0, waiting: 1 });
  });

  it("believes a scan more than a place that is as listed in the same count", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const approve = await count(w, { A02: { found: [p] }, A01: {} });
    await approve();
    expect(await standsOn(w, p)).toBe(at(w, "A02"));
  });

  it("shows the count that is under way, not an older one that waits", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    await count(w, { A01: { missing: [p] } });
    const { documentId } = await done(w, counts.start, {
      ...inBuilding(w),
      scope: { kind: "PICKED" },
      locationIds: [at(w, "A01")],
      blind: false,
      still: false,
    });
    const page = expectAllowed(
      await call(w, handling.place, {
        warehouseId: w.warehouseId,
        locationId: at(w, "A01"),
      }),
    );
    expect(page).toMatchObject({
      counting: {
        countId: documentId,
        startedBy: { name: expect.any(String) },
      },
    });
  });

  it("does not take a place twice", async () => {
    const w = await createStockWorld();
    const start = (codes: PlaceCode[], more: object = {}) => ({
      ...inBuilding(w),
      scope: { kind: "PICKED" },
      locationIds: codes.map((code) => at(w, code)),
      ...more,
    });
    const { documentId: countId } = await done(
      w,
      counts.start,
      start(["A01", "A02"]),
    );
    await done(w, counts.enter, {
      countId,
      locationId: at(w, "A01"),
      number: 0,
    });
    expect(
      await ask(w, counts.start, start(["A01"], { countId })),
    ).toMatchObject({ written: false, error: { code: "IN_ANOTHER_COUNT" } });
    // Another count may look at it again.
    await done(w, counts.start, start(["A01"]));
  });

  it("has nothing to say about a pallet that stands where it was found", async () => {
    const w = await createStockWorld();
    const seen = await w.pallet({ at: ["A02", 0, 0] });
    const approve = await count(w, {
      A01: { found: [seen] },
      A02: { missing: [seen] },
    });
    await later();
    // As the first part of a large count does it.
    await done(w, moves.moveNow, {
      ...inBuilding(w),
      palletIds: [seen],
      locationId: at(w, "A01"),
    });
    expect(await approve()).toMatchObject({ skipped: 0, waiting: 0 });
    const { placementId } = (await w.get(seen))!;
    expect((await w.get(placementId!))!.locationId).toBe(at(w, "A01"));
  });

  it("does not take in a pallet that another building still has", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["B01", 0, 0] });
    const { documentId: countId } = await done(w, counts.start, {
      ...inBuilding(w),
      scope: { kind: "PICKED" },
      locationIds: [at(w, "A01")],
      blind: false,
      still: false,
    });
    expect(
      await ask(w, counts.mark, {
        countId,
        locationId: at(w, "A01"),
        missing: [],
        found: [pallet],
      }),
    ).toMatchObject({
      written: false,
      error: {
        code: "FOUND_IN_OTHER_BUILDING",
        values: { building: "Building B" },
      },
    });
  });
});

describe("lots and pieces", () => {
  it("keeps a new lot in the form in which the map compares it", async () => {
    const w = await createStockWorld();
    await done(w, handling.addPallets, {
      ...inBuilding(w),
      productId: w.products.film,
      pieces: 100,
      piecesPerPallet: 100,
      lot: { code: " gt-9  b" },
    });
    const [lot] = await w.rows("stockLots");
    const [pallet] = await w.rows("finishedGoodsPallets");
    expect(lot).toMatchObject({ code: "GT-9 B", codeKey: "GT-9 B" });
    expect(pallet).toMatchObject({ lot: "GT-9 B", lotId: lot!._id });
  });

  it("knows an imported lot however many spaces its code has", async () => {
    const w = await createStockWorld();
    const bring = (product: string, lot: string) => {
      const rows = readRows(
        `product,pieces,pallets,lot,best before,spot\n${product},100,1,${lot},,`,
      ).flatMap((read) => ("row" in read ? [read.row] : []));
      return ask(w, importing.run, { ...inBuilding(w), rows, first: true });
    };
    expect(await bring("Film roll", "ABC  123")).toMatchObject({
      written: true,
    });
    const page = expectAllowed(
      await call(w, lots.get, {
        warehouseId: w.warehouseId,
        code: "ABC  123",
      }),
    );
    expect(page).toMatchObject({
      code: "ABC 123",
      product: { productId: w.products.film },
    });
    // What was packed with that code before belongs to it as well.
    const packed = await w.pallet({ lot: "abc  123" });
    await done(w, lots.hold, {
      ...inBuilding(w),
      lotId: (await w.rows("stockLots"))[0]!._id,
      on: true,
      reason: "DAMAGED",
    });
    expect((await w.get(packed))!.holdReason).toBe("DAMAGED");
    // Other goods cannot take the same code with fewer spaces.
    expect(await bring("Label roll", "ABC 123")).toMatchObject({
      written: false,
    });
    expect(await w.rows("stockLots")).toHaveLength(1);
  });

  it("holds pallets of a lot that do not say where they wait", async () => {
    const w = await createStockWorld();
    await done(w, handling.addPallets, {
      ...inBuilding(w),
      productId: w.products.film,
      pieces: 200,
      piecesPerPallet: 100,
      lot: { code: "L1" },
      size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 },
    });
    const [first] = await w.rows("finishedGoodsPallets");
    const [lot] = await w.rows("stockLots");
    await w.t.run((ctx) =>
      ctx.db.patch(first!._id, { waitingBuildingId: undefined }),
    );
    await done(w, lots.hold, {
      ...inBuilding(w),
      lotId: lot!._id,
      on: true,
      reason: "DAMAGED",
    });
    const rows = await w.rows("finishedGoodsPallets");
    expect(rows.map(({ holdReason }) => holdReason)).toEqual([
      "DAMAGED",
      "DAMAGED",
    ]);
  });

  it.each([
    [4.2, 0.6, "kg", Array(7).fill(0.6)],
    [250, 100, "PCS", [100, 100, 50]],
  ])("splits %d at %d each (%s)", async (all, each, unit, expected) => {
    const w = await createStockWorld();
    await w.t.run((ctx) => ctx.db.patch(w.products.film, { unit }));
    await done(w, handling.addPallets, {
      ...inBuilding(w),
      productId: w.products.film,
      pieces: all,
      piecesPerPallet: each,
    });
    const rows = await w.rows("finishedGoodsPallets");
    expect(rows.map(({ quantity }) => quantity)).toEqual(expected);
  });

  it("gives a found pallet the date its lot has now", async () => {
    const w = await createStockWorld();
    await done(w, handling.addPallets, {
      ...inBuilding(w),
      productId: w.products.film,
      pieces: 200,
      piecesPerPallet: 100,
      lot: { code: "L1" },
      size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 },
    });
    const [here, lost] = await w.rows("finishedGoodsPallets");
    const [lot] = await w.rows("stockLots");
    await w.t.run(async (ctx) => {
      const expiresOn = day(300);
      await ctx.db.patch(lot!._id, { expiresOn, receivedOn: day(-400) });
      await ctx.db.patch(here!._id, { expiresOn });
      await ctx.db.patch(lost!._id, {
        expiresOn,
        retiredAt: Date.now(),
        retirementKind: "MISSING",
        missingFromLocationId: at(w, "A01"),
      });
    });
    await done(w, lots.save, { lotId: lot!._id, expiresOn: day(-1) });
    await done(w, handling.found, {
      palletId: lost!._id,
      locationId: at(w, "A01"),
    });
    expect((await w.get(lost!._id))!.expiresOn).toBe(day(-1));
  });
});

describe("shipments", () => {
  const film = (
    w: StockWorld,
    unit: "PIECES" | "PALLETS",
    quantity: number,
  ) => ({
    lines: [{ productId: w.products.film, unit, quantity }],
  });

  it("sends what was asked for when more turns out to be on the pallet", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0], pieces: 100 });
    const shipment = await plan(w, film(w, "PIECES", 100));
    await done(w, handling.correct, {
      palletId: pallet,
      pieces: 150,
      reason: "COUNTED_AGAIN",
    });
    await send(w, shipment);
    const [dispatch] = await w.rows("stockDispatches");
    expect(dispatch!.pallets.map((row) => row.pieces)).toEqual([100]);
    expect((await w.get(pallet))!.quantity).toBe(50);
  });

  it("tells the second planner that somebody else changed the plan", async () => {
    const w = await createStockWorld();
    await w.pallet({ at: ["A01", 0, 0] });
    await w.pallet({ at: ["A01", 1, 0] });
    const { documentId: shipmentId } = await plan(w, film(w, "PALLETS", 1));
    const opened = expectAllowed(
      await call(w, shipments.get, { warehouseId: w.warehouseId, shipmentId }),
    ) as { rev: number };
    await later();
    await plan(w, { ...film(w, "PALLETS", 2), shipmentId, rev: opened.rev });
    expect(
      await ask(w, shipments.save, {
        ...inBuilding(w),
        to: { kind: "CUSTOMER", name: "Siam" },
        leavesOn: day(3),
        byHand: [],
        ...film(w, "PALLETS", 1),
        shipmentId,
        rev: opened.rev,
      }),
    ).toMatchObject({
      written: false,
      error: { code: "PLAN_CHANGED_MEANWHILE", values: { number: "S-000001" } },
    });
  });

  it("answers a repeated request the same", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ at: ["A01", 0, 0] });
    const { documentId } = await plan(w, { byHand: [pallet] });
    const twice = {
      requestId: "same",
      shipmentId: documentId,
      palletIds: [],
      rest: "KEEP",
    };
    const first = await done(w, shipments.send, twice);
    expect(first).toMatchObject({
      dispatchId: expect.any(String),
      historyId: expect.any(String),
    });
    expect(await done(w, shipments.send, twice)).toEqual({
      ...first,
      replayed: true,
    });
  });
});

describe("trucks without a plan", () => {
  const put = (w: StockWorld, palletIds: PalletId[], more: object = {}) =>
    ask(w, loads.put, { ...inBuilding(w), palletIds, ...more });
  const truckWith = async (w: StockWorld, ...palletIds: PalletId[]) => {
    const answer = await put(w, palletIds);
    expect(answer).toMatchObject({ written: true });
    return { shipmentId: (answer as Written).documentId };
  };

  it("give a pallet that two phones tap at once to one of them", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const q = await w.pallet({ at: ["A01", 1, 0] });
    const r = await w.pallet();
    const [first, second] = [await truckWith(w, q), await truckWith(w, r)];
    const answers = await Promise.all([
      put(w, [p], first),
      put(w, [p], second),
    ]);
    expect(answers.map(({ written }) => written).sort()).toEqual([false, true]);
    expect(answers.find(({ written }) => !written)).toMatchObject({
      error: {
        code: "PALLET_ON_OTHER_TRUCK",
        values: { since: expect.stringMatching(/^\d\d:\d\d$/) },
      },
    });
    await done(w, loads.leave, first);
    await done(w, loads.leave, second);
    // Each pallet left once.
    const sent = (await w.rows("stockDispatches")).flatMap((row) =>
      row.pallets.map(({ palletId }) => palletId),
    );
    expect([...sent].sort()).toEqual([p, q, r].sort());
  });

  it("leave once when two people say so, and come back once", async () => {
    const w = await createStockWorld();
    const truck = await truckWith(w, await w.pallet({ at: ["A01", 0, 0] }));
    const twice = (fn: Fn) =>
      Promise.all([ask(w, fn, truck), ask(w, fn, truck)]);
    // The second one is told, and sees the truck that left.
    expect((await twice(loads.leave)).map(codeOf).sort()).toEqual([
      "TRUCK_HAS_LEFT",
      "WRITTEN",
    ]);
    expect(await w.rows("stockDispatches")).toHaveLength(1);
    expect((await twice(loads.takeBack)).map(codeOf)).toEqual([
      "WRITTEN",
      "WRITTEN",
    ]);
    expect(await w.get(truck.shipmentId as Id<"stockShipments">)).toMatchObject(
      { status: "LOADING" },
    );
  });

  it("do not leave with a pallet that is put on hold at the last moment", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const q = await w.pallet({ at: ["A02", 0, 0] });
    const truck = await truckWith(w, p, q);
    const hold = (palletId: PalletId) =>
      ask(w, handling.hold, {
        ...{ ...inBuilding(w), palletIds: [palletId] },
        ...{ reason: "CANCELLED_BLOCK", on: true },
      });
    const [held, left] = await Promise.all([
      hold(p),
      ask(w, loads.leave, truck),
    ]);
    // Whoever came first is right, and the other one is told.
    expect([held.written, left.written].sort()).toEqual([false, true]);
    const now = (await w.get(p))!;
    expect(now.retirementKind === "SHIPPED").toBe(left.written);
    expect(now.holdReason !== undefined).toBe(held.written);
    if (held.written) {
      expect(left).toMatchObject({ error: { code: "PALLET_ON_HOLD" } });
      await done(w, loads.takeOff, { ...truck, palletIds: [p] });
      await done(w, loads.leave, truck);
    }
    expect((await w.get(q))!.retirementKind).toBe("SHIPPED");
  });

  it("go before a planned move, but wait for a pallet on a forklift", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const move = {
      ...inBuilding(w),
      moves: [{ palletId: p, locationId: at(w, "A02") }],
    };
    await done(w, moves.plan, move);
    const first = await truckWith(w, p);
    await done(w, moves.pickUp, { ...inBuilding(w), palletIds: [p] });
    expect(codeOf(await ask(w, loads.leave, first))).toBe("PALLET_IN_HAND");
    await done(w, moves.putBack, { ...inBuilding(w), palletIds: [p] });
    // Nobody fetches it any more, and its new place is free again.
    await done(w, loads.leave, first);
    expect(
      (await w.rows("finishedGoodsPlacements")).filter(
        ({ status }) => status !== "RELEASED",
      ),
    ).toEqual([]);
  });

  it("give their pallets back exactly, also when a plan wants them since", async () => {
    const w = await createStockWorld();
    const p = await w.pallet({ at: ["A01", 0, 0] });
    const q = await w.pallet();
    const truck = await truckWith(w, p, q);
    await done(w, loads.leave, truck);
    await done(w, loads.takeBack, truck);
    expect(await standsOn(w, p)).toBe(at(w, "A01"));
    expect(await w.get(q)).toMatchObject({ waitingBuildingId: w.buildingId });
    // They are on the truck, so a plan that is made now does not get them.
    const short = await ask(w, shipments.save, {
      ...{ ...inBuilding(w), to: { kind: "CUSTOMER", name: "Siam" } },
      ...{ leavesOn: day(1), byHand: [], acceptShort: true },
      lines: [{ productId: w.products.film, unit: "PALLETS", quantity: 2 }],
    });
    expect(short).toMatchObject({ written: true });
    expect(
      (await w.rows("stockShipmentPallets")).filter(({ active }) => active),
    ).toMatchObject([
      { shipmentId: truck.shipmentId },
      { shipmentId: truck.shipmentId },
    ]);
    await done(w, loads.leave, truck);
    expect((await pieces(w)).here).toBe(0);
  });
});

describe("what the map reads", () => {
  it("says which spots are counted without their numbers", async () => {
    const w = await createStockWorld();
    const start = (code: PlaceCode, blind: boolean) =>
      done(w, counts.start, {
        ...inBuilding(w),
        scope: { kind: "PICKED" },
        locationIds: [at(w, code)],
        blind,
        still: false,
      });
    await start("A01", true);
    await start("A02", false);
    const { counting } = expectAllowed(
      await call(w, board.marks, {
        warehouseId: w.warehouseId,
        ...inBuilding(w),
      }),
    ) as { counting: { placeId: string; blind: boolean }[] };
    expect(counting.map(({ placeId, blind }) => [placeId, blind])).toEqual([
      [at(w, "A01"), true],
      [at(w, "A02"), false],
    ]);
  });

  it("counts a pallet that does not say where it waits in one building only", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet({ pieces: 40 });
    await w.t.run((ctx) =>
      ctx.db.patch(pallet, { waitingBuildingId: undefined }),
    );
    const worth = async (buildingId: string) =>
      expectAllowed(
        await call(w, reports.value, {
          warehouseId: w.warehouseId,
          buildingId,
        }),
      ) as { products: { pieces: number }[] };
    expect((await worth(w.buildingId)).products).toMatchObject([
      { pieces: 40 },
    ]);
    expect((await worth(w.otherBuildingId)).products).toEqual([]);
  });

  it("shows no stock of a warehouse the person may not open", async () => {
    const w = await createStockWorld({ role: "WAREHOUSE_MANAGER" });
    await w.pallet({ at: ["A01", 0, 0] });
    const { zoneId } = w.places.A01;
    const read = () =>
      call(w, board.stock, { warehouseId: w.warehouseId, zoneIds: [zoneId] });
    expect(expectAllowed(await read())).toMatchObject({
      pallets: [expect.anything()],
    });
    await w.t.run((ctx) =>
      ctx.db.patch(zoneId, { warehouseId: w.warehouses.bravoA }),
    );
    expect(expectAllowed(await read())).toEqual({ holds: [], pallets: [] });
  });

  it("lists what waits here, however much waits in other buildings", async () => {
    const w = await createStockWorld();
    const pallet = await w.pallet();
    const { _id, _creationTime, ...row } = (await w.get(pallet))!;
    await w.t.run(async (ctx) => {
      await ctx.db.patch(_id, { statusChangedAt: _creationTime });
      for (let i = 0; i < 501; i++)
        await ctx.db.insert("finishedGoodsPallets", {
          ...row,
          code: `X-${i}`,
          waitingBuildingId: w.otherBuildingId,
          statusChangedAt: 1,
        });
    });
    const answer = expectAllowed(
      await call(w, board.unplaced, {
        warehouseId: w.warehouseId,
        ...inBuilding(w),
      }),
    ) as { waiting: { id: PalletId }[]; truncated: boolean };
    expect(answer.waiting.map(({ id }) => id)).toEqual([pallet]);
    expect(answer.truncated).toBe(false);
  });
});

it("keeps a lost pallet off a shipment that got its pieces from another one since", async () => {
  const w = await createStockWorld();
  const large = await w.pallet({ at: ["A01", 0, 0], pieces: 100 });
  const small = await w.pallet({ at: ["A01", 1, 0], pieces: 20 });
  const shipment = await plan(w, {
    lines: [{ productId: w.products.film, unit: "PIECES", quantity: 29 }],
    byHand: [small],
    acceptShort: true,
  });
  const lost = await takeOut(w, small);
  const { documentId: shipmentId } = shipment;
  await done(w, shipments.fill, { shipmentId });
  const booked = async () =>
    (await w.rows("stockShipmentPallets"))
      .filter(({ active }) => active)
      .map(({ palletId, pieces }) => [palletId, pieces]);
  expect(await booked()).toEqual([[large, 49]]);
  // It would ask for 29 again, with 49 booked for them.
  expect(await undoCode(w, lost)).toBe("CHANGED_SINCE");
  expect(await booked()).toEqual([[large, 49]]);
});
