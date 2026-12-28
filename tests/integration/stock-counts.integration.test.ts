import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import { mutationWithOrg } from "../../convex/lib/tenantFunctions";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import * as counts from "../../convex/stock/counts";
import * as settings from "../../convex/stock/settings";
import { undoChange, undoProblem } from "../../convex/stock/undoing";
import { dueHere } from "../../src/features/storageMap/parts/useDue";
import { seedSecondActorForOrgA } from "../fixtures/convex-tenant-world";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import { boardOf, dayOf } from "../fixtures/stock-board";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
  type PlaceCode,
  type StockWorld,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type CountId = Id<"stockCounts">;
type Written = {
  documentId: string;
  historyId?: Id<"stockHistory">;
  left?: number;
  skipped?: number;
};
interface Line {
  readonly locationId: string;
  readonly place: string;
  readonly status: string;
  readonly done: boolean;
  readonly hidden?: true;
  readonly listed?: number;
  readonly firstNumber?: number;
  readonly expected?: { code: string }[];
  readonly missing: { code: string; changed?: true }[];
  readonly found: { code: string; at?: string }[];
}
interface Page {
  readonly status: string;
  readonly lines: Line[];
  readonly missing?: number;
  readonly found?: number;
  readonly approval: { own: boolean; allowed: boolean };
}

/** Somebody else in the same warehouse. */
const SECOND = "user_fixture_a2";
let requests = 0;

/** Every count command with the ids of one world filled in. */
function countsOf(world: StockWorld) {
  const { warehouseId, buildingId } = world;
  const ask = (fn: unknown, args: object, who?: string) =>
    call(
      world,
      fn,
      { warehouseId, requestId: `request-${++requests}`, ...args },
      who,
    );
  const place = (code: PlaceCode) => world.places[code].id;
  const written = async (outcome: Promise<unknown>) => {
    const answer = await outcome;
    expectWritten(answer);
    return expectAllowed(answer) as unknown as Written;
  };
  return {
    ask,
    place,
    written,
    start: (codes: PlaceCode[], more: object = {}, who?: string) =>
      ask(
        counts.start,
        {
          buildingId,
          scope: { kind: "PICKED" },
          locationIds: codes.map(place),
          ...more,
        },
        who,
      ),
    started: async (codes: PlaceCode[], more: object = {}, who?: string) =>
      expectWritten(
        await ask(
          counts.start,
          {
            buildingId,
            scope: { kind: "PICKED" },
            locationIds: codes.map(place),
            ...more,
          },
          who,
        ),
      ) as CountId,
    enter: (countId: CountId, code: PlaceCode, number: number, who?: string) =>
      ask(counts.enter, { countId, locationId: place(code), number }, who),
    mark: (
      countId: CountId,
      code: PlaceCode,
      marks: {
        missing?: PalletId[];
        found?: PalletId[];
        seen?: PalletId[];
        firstNumber?: number;
        reason?: string;
      },
      who?: string,
    ) =>
      ask(
        counts.mark,
        { countId, locationId: place(code), missing: [], found: [], ...marks },
        who,
      ),
    finish: (countId: CountId, who?: string) =>
      ask(counts.finish, { countId }, who),
    cancel: (countId: CountId, who?: string) =>
      ask(counts.cancel, { countId }, who),
    again: (countId: CountId, codes: PlaceCode[], who?: string) =>
      ask(counts.again, { countId, locationIds: codes.map(place) }, who),
    approve: (
      countId: CountId,
      reasons: Partial<Record<PlaceCode, string>>,
      who?: string,
    ) =>
      ask(
        counts.approve,
        {
          countId,
          reasons: Object.entries(reasons).map(([code, reason]) => ({
            locationId: place(code as PlaceCode),
            reason,
          })),
        },
        who,
      ),
    get: async (countId: CountId, who?: string, code?: PlaceCode) =>
      expectAllowed(
        await call(
          world,
          counts.get,
          {
            warehouseId,
            countId,
            ...(code ? { locationId: place(code) } : {}),
          },
          who,
        ),
      ) as unknown as Page,
  };
}

/** The first person also works in the organisation's other warehouses. */
const everywhere = (world: StockWorld) =>
  world.t.run(async (ctx) => {
    for (const membership of await ctx.db.query("memberships").collect())
      await ctx.db.patch(membership._id, { scopeMode: "ORG_WIDE" });
  });

/** Takes a change back, or says why that is not possible. */
async function undo(world: StockWorld, historyId: Id<"stockHistory">) {
  const fn = mutationWithOrg({
    writer: inventoryWriter,
    args: { warehouseId: v.id("warehouses") },
    returns: v.any(),
    permissionCode: CODE.stock.approveStock,
    target: { table: "stockHistory" },
    warehouseId: (args) => args.warehouseId,
    handler: async (ctx) => {
      const entry = await ctx.tenantDb.getX<Doc<"stockHistory">>(
        "stockHistory",
        historyId,
      );
      const problem = await undoProblem(ctx, entry);
      if (!problem) await undoChange(ctx, entry);
      return problem?.code ?? null;
    },
  });
  return expectAllowed(
    await call(world, fn, { warehouseId: world.warehouseId }),
  );
}

const standing = async (world: StockWorld, id: PalletId) => {
  const pallet = (await world.get(id))!;
  const placement = pallet.placementId
    ? await world.get(pallet.placementId)
    : null;
  return {
    status: pallet.status,
    kind: pallet.retirementKind,
    place: Object.entries(world.places).find(
      ([, { id: place }]) => place === placement?.locationId,
    )?.[0],
    slot: placement && "slot" in placement ? placement.slot : undefined,
  };
};
const codes = (list: readonly { code: string }[]) =>
  list.map(({ code }) => code);

/** A world with a second person who may do the same. */
async function pair(role = "WAREHOUSE_MANAGER") {
  const world = await createStockWorld();
  await seedSecondActorForOrgA(world, role);
  return { world, count: countsOf(world) };
}

describe("starting a count", () => {
  it("keeps the places in the order of the walk and can go on with more", async () => {
    const world = await createStockWorld();
    const count = countsOf(world);
    const id = await count.started(["A02", "A01"], {
      scope: { kind: "AREA", name: " Area A " },
    });
    expect(expectWritten(await count.start(["DRY"], { countId: id }))).toBe(id);
    const page = await count.get(id);
    expect(page.lines.map(({ place }) => place)).toEqual(["A02", "A01", "DRY"]);
    expect(page).toMatchObject({
      number: "C-000001",
      status: "OPEN",
      scope: { kind: "AREA", name: "Area A" },
      // The defaults of a warehouse without settings.
      blind: true,
      still: true,
      places: 3,
      counted: 0,
    });
  });

  it("refuses places that cannot be counted now", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    const count = countsOf(world);
    expectRefused(await count.start([]), "NOTHING_TO_COUNT");
    expectRefused(await count.start(["A01", "B01"]), "PLACE_ELSEWHERE");
    const id = await count.started(["A01"]);
    expect(expectAllowed(await count.start(["A02", "A01"]))).toMatchObject({
      error: {
        code: "IN_ANOTHER_COUNT",
        values: { place: "A01", number: "C-000001" },
      },
    });
    expectRefused(
      await count.start(["B01"], {
        countId: id,
        buildingId: world.otherBuildingId,
      }),
      "COUNT_NOT_FOUND",
    );
    expectRefused(
      await count.ask(counts.start, {
        warehouseId: world.warehouses.bravoA,
        buildingId: world.buildingId,
        scope: { kind: "PICKED" },
        locationIds: [count.place("A01")],
      }),
      "BUILDING_NOT_FOUND",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(world.places.A02.zoneId, { status: "INACTIVE" }),
    );
    expectRefused(await count.start(["A02"]), "PLACE_NOT_IN_USE");
    await count.written(count.cancel(id));
    expectRefused(
      await count.start(["DRY"], { countId: id }),
      "COUNT_NOT_OPEN",
    );
  });

  it("limits how many places one change and one count take", async () => {
    const world = await createStockWorld();
    const count = countsOf(world);
    const made = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...zone } = (await ctx.db.get(
        world.places.A01.zoneId,
      ))!;
      return Promise.all(
        Array.from({ length: 601 }, async (_, i) => {
          const locationId = await ctx.db.insert("locations", {
            orgId: world.orgA,
            warehouseId: world.warehouseId,
            code: `X${i}`,
            locationType: "FLOOR_BLOCK",
            status: "ACTIVE",
          });
          await ctx.db.insert("storageZones", {
            ...zone,
            locationId,
            code: `X${i}`,
          });
          return locationId;
        }),
      );
    });
    const add = (from: number, to: number, more: object = {}) =>
      count.start([], { locationIds: made.slice(from, to), ...more });
    expectRefused(await add(0, 301), "TOO_MANY_PLACES");
    const id = expectWritten(await add(0, 300));
    expectWritten(await add(300, 600, { countId: id }));
    expectRefused(await add(600, 601, { countId: id }), "COUNT_TOO_LARGE");
    // Stopping the largest count fits in one change.
    expectWritten(await count.cancel(id as CountId));
    const lines = await world.rows("stockCountLines");
    expect(lines).toHaveLength(600);
    expect(lines.some(({ active }) => active)).toBe(false);
  });

  it("counts one place, and goes on with the count it is in", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    const count = countsOf(world);
    const one = () =>
      count.ask(counts.startOne, { locationId: count.place("A01") });
    const id = expectWritten(await one()) as CountId;
    expect(await count.get(id)).toMatchObject({
      scope: { kind: "PLACE", name: "A01" },
      still: false,
    });
    expect(expectWritten(await one())).toBe(id);
    expect(await world.rows("stockCounts")).toHaveLength(1);
    expectRefused(
      await count.ask(counts.startOne, {
        warehouseId: world.warehouses.bravoA,
        locationId: count.place("A02"),
      }),
      "PLACE_NOT_FOUND",
    );
  });

  it("needs the right to count", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const count = countsOf(world);
    expectDenied(await count.start(["A01"]));
    expectDenied(
      await count.ask(counts.startOne, { locationId: count.place("A01") }),
    );
  });
});

describe("counting places", () => {
  it("closes a place with the right number and a count without differences", async () => {
    const world = await createStockWorld();
    const count = countsOf(world);
    await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A01", 0, 1] });
    const id = await count.started(["A01", "A02"]);
    await count.written(count.enter(id, "A01", 2));
    expectRefused(await count.enter(id, "A01", 2), "COUNTED_ALREADY");
    expect(expectAllowed(await count.finish(id))).toMatchObject({
      error: { code: "PLACES_LEFT", values: { left: 1 } },
    });
    await count.written(count.enter(id, "A02", 0));
    const { historyId } = await count.written(count.finish(id));
    expect(await count.get(id)).toMatchObject({
      status: "DONE",
      missing: 0,
      found: 0,
    });
    expect(await world.get(historyId!)).toMatchObject({
      kind: "COUNTED",
      text: {
        key: "counts.asListed",
        values: { number: "C-000001", places: 2 },
      },
      lines: [],
    });
    const settings = await world.rows("stockPlaceSettings");
    expect(settings.every(({ countedAt }) => countedAt)).toBe(true);
    expect(settings).toHaveLength(2);

    expect(await undo(world, historyId!)).toBeNull();
    expect(await count.get(id)).toMatchObject({ status: "OPEN" });
    await count.written(count.finish(id));
  });

  it("asks for the pallets when the number is another one", async () => {
    const world = await createStockWorld();
    const count = countsOf(world);
    const [a, b] = [
      await world.pallet({ at: ["A01", 0, 0] }),
      await world.pallet({ at: ["A01", 0, 1] }),
    ];
    const id = await count.started(["A01"]);
    for (const number of [-1, 1.5, 1_000])
      expectRefused(await count.enter(id, "A01", number), "NUMBER_INVALID");
    await count.written(count.enter(id, "A01", 1));
    expectRefused(await count.enter(id, "A01", 2), "MARK_THE_PALLETS");
    expect((await count.get(id)).lines[0]).toMatchObject({
      status: "WAITING",
      firstNumber: 1,
    });
    expectRefused(
      await count.mark(id, "A01", { missing: [a], found: [b] }),
      "PLACE_CHANGED_MEANWHILE",
    );
    expectRefused(
      await count.mark(id, "A01", { missing: [b], reason: "BORED" }),
      "REASON_UNKNOWN",
    );
    await count.written(count.mark(id, "A01", { missing: [b] }));
    const [line] = (await count.get(id)).lines;
    expect(line).toMatchObject({
      status: "COUNTED",
      listed: 2,
      firstNumber: 1,
    });
    expect(codes(line!.missing)).toEqual(["P-000002"]);
  });

  it("says why a pallet cannot be noted as found here", async () => {
    const world = await createStockWorld();
    const count = countsOf(world);
    const top = await world.pallet({ at: ["A01", 0, 1] });
    const under = await world.pallet({ at: ["A01", 0, 0] });
    const beside = await world.pallet({ at: ["A01", 1, 0] });
    const raw = await world.pallet({ size: null });
    const gone = await world.pallet();
    const away = await world.pallet();
    await world.t.run(async (ctx) => {
      await ctx.db.patch(gone, {
        retiredAt: Date.now(),
        retirementKind: "SHIPPED",
      });
      const transferId = await ctx.db.insert("stockTransfers", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        number: "T-1",
        fromBuildingId: world.buildingId,
        toBuildingId: world.otherBuildingId,
        status: "ON_THE_WAY",
        palletIds: [away],
        sentAt: Date.now(),
        sentByUserId: world.userA,
        createdAt: Date.now(),
        createdByUserId: world.userA,
        updatedAt: Date.now(),
        updatedByUserId: world.userA,
      });
      await ctx.db.patch(away, { transferId });
    });
    const id = await count.started(["A02"], { still: false });
    const problem = async (found: PalletId) =>
      (
        expectAllowed(await count.mark(id, "A02", { found: [found] })) as {
          error?: { code: string; values?: object };
        }
      ).error;
    expect(await problem(under)).toEqual({
      code: "FOUND_UNDER_ANOTHER",
      values: { pallet: "P-000002", top: "P-000001", place: "A01" },
    });
    expect((await problem(raw))?.code).toBe("PALLET_NOT_MEASURED");
    expect((await problem(gone))?.code).toBe("PALLET_GONE");
    expect((await problem(away))?.code).toBe("PALLET_ON_THE_WAY");
    // Two pallets high, so a third one has no position.
    const third = await world.pallet();
    expectRefused(
      await count.mark(id, "A02", { found: [top, beside, third] }),
      "PLACE_FULL",
    );
    await count.written(count.mark(id, "A02", { found: [top, beside] }));
    expect(codes((await count.get(id)).lines[0]!.found)).toEqual([
      "P-000001",
      "P-000003",
    ]);
  });

  it("only takes places of an open count of this warehouse", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    const count = countsOf(world);
    const id = await count.started(["A01"]);
    expectRefused(await count.enter(id, "A02", 0), "PLACE_NOT_IN_COUNT");
    expectRefused(await count.mark(id, "A02", {}), "PLACE_NOT_IN_COUNT");
    for (const [fn, args] of [
      [counts.enter, { locationId: count.place("A01"), number: 0 }],
      [counts.mark, { locationId: count.place("A01"), missing: [], found: [] }],
      [counts.finish, {}],
      [counts.cancel, {}],
      [counts.again, { locationIds: [count.place("A01")] }],
      [counts.approve, { reasons: [] }],
    ] as const)
      expectRefused(
        await count.ask(fn, {
          countId: id,
          ...args,
          warehouseId: world.warehouses.bravoA,
        }),
        "COUNT_NOT_FOUND",
      );
    await count.written(count.cancel(id));
    expectRefused(await count.enter(id, "A01", 0), "COUNT_NOT_OPEN");
    expectRefused(await count.finish(id), "COUNT_NOT_OPEN");
    expectRefused(await count.cancel(id), "COUNT_NOT_OPEN");
    expectRefused(await count.approve(id, {}), "COUNT_CLOSED");
    expectRefused(await count.again(id, ["A01"]), "COUNT_CLOSED");
  });
});

describe("a count with a hidden number", () => {
  /** The second person counts, but approves nothing. */
  async function counter() {
    const world = await createStockWorld();
    await world.t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key: "COUNTER",
        name: "Counter",
        seeded: false,
        status: "ACTIVE",
      });
      for (const permissionCode of [CODE.buildings.read, CODE.stock.countStock])
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId,
          permissionCode,
        });
    });
    await seedSecondActorForOrgA(world, "COUNTER");
    return { world, count: countsOf(world) };
  }

  it("does not tell a counter what the system has there", async () => {
    const { world, count } = await counter();
    await world.pallet({ at: ["A01", 0, 0] });
    const b = await world.pallet({ at: ["A01", 0, 1] });
    const id = await count.started(["A01", "A02"], {}, SECOND);

    const [hidden] = (await count.get(id, SECOND)).lines;
    expect(hidden).toMatchObject({ hidden: true, place: "A01" });
    expect(hidden).not.toHaveProperty("expected");
    expect(hidden).not.toHaveProperty("listed");
    // Whoever may approve sees it.
    expect(codes((await count.get(id)).lines[0]!.expected!)).toEqual([
      "P-000002",
      "P-000001",
    ]);

    expectRefused(
      await count.mark(id, "A01", { missing: [b] }, SECOND),
      "NUMBER_FIRST",
    );
    await count.written(count.enter(id, "A01", 1, SECOND));
    // The number is in, so now the pallets can be marked.
    const [told] = (await count.get(id, SECOND, "A01")).lines;
    expect(codes(told!.expected!)).toHaveLength(2);
    expect((await count.get(id, SECOND)).lines[1]).toMatchObject({
      hidden: true,
    });
    await count.written(count.mark(id, "A01", { missing: [b] }, SECOND));

    // Counted once more, it is a secret again.
    await count.written(count.again(id, ["A01"]));
    expect((await count.get(id, SECOND)).lines[0]).toMatchObject({
      status: "AGAIN",
      hidden: true,
    });
  });

  it("can be counted by scanning every pallet", async () => {
    const { world, count } = await counter();
    const a = await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A01", 0, 1] });
    const other = await world.pallet({ at: ["A02", 0, 0] });
    const id = await count.started(["A01"], { still: false }, SECOND);
    await count.written(count.mark(id, "A01", { seen: [a, other] }, SECOND));
    const [line] = (await count.get(id, SECOND)).lines;
    expect(codes(line!.missing)).toEqual(["P-000002"]);
    expect(line!.found).toMatchObject([{ code: "P-000003", at: "A02" }]);
  });

  it("cannot be opened up by somebody who only counts", async () => {
    const { count } = await counter();
    expectRefused(
      await count.start(["A01"], { blind: false }, SECOND),
      "NUMBER_STAYS_HIDDEN",
    );
    await count.started(["A01"], { blind: false });
  });

  it("does not give the counter the right to approve", async () => {
    const { world, count } = await counter();
    const id = await count.started(["A01"], {}, SECOND);
    await count.written(count.enter(id, "A01", 0, SECOND));
    expectDenied(await count.again(id, ["A01"], SECOND));
    expectDenied(await count.approve(id, {}, SECOND));
    expect(await world.rows("stockHistory")).toHaveLength(0);
  });
});

describe("approving a count", () => {
  /** A01 misses its lower pallet; a pallet of A02 was found there. */
  async function counted(who?: string) {
    const { world, count } = await pair();
    const lower = await world.pallet({ at: ["A01", 0, 0], lot: "L1" });
    const upper = await world.pallet({ at: ["A01", 0, 1], lot: "L1" });
    const other = await world.pallet({ at: ["A02", 0, 0], pieces: 40 });
    const id = await count.started(["A01"], {}, who);
    await count.written(count.mark(id, "A01", { seen: [upper, other] }, who));
    await count.written(count.finish(id, who));
    return { world, count, id, lower, upper, other };
  }

  it("corrects the stock in one entry that can be undone", async () => {
    const { world, count, id, lower, upper, other } = await counted(SECOND);
    expect(await count.get(id)).toMatchObject({
      status: "REVIEW",
      missing: 1,
      found: 1,
      approval: { own: false, allowed: true },
    });
    // Nothing changes before somebody approved it.
    expect(await standing(world, lower)).toMatchObject({ place: "A01" });

    const { historyId, left, skipped } = await count.written(
      count.approve(id, { A01: "THROWN_AWAY" }),
    );
    expect({ left, skipped }).toEqual({ left: 0, skipped: 0 });
    expect(await world.get(lower)).toMatchObject({
      retirementKind: "MISSING",
      missingFromLocationId: count.place("A01"),
      waitingBuildingId: world.buildingId,
    });
    expect(await standing(world, upper)).toMatchObject({
      place: "A01",
      slot: { c: 0, l: 0 },
    });
    expect(await standing(world, other)).toMatchObject({ place: "A01" });
    const entry = (await world.get(historyId!))!;
    expect(entry).toMatchObject({
      kind: "COUNTED",
      reason: "THROWN_AWAY",
      text: {
        key: "counts.approved",
        values: { number: "C-000001", places: 1, missing: 1, found: 1 },
      },
      lines: [{ lot: "L1", pallets: -1, pieces: -100 }],
    });
    expect(await count.get(id)).toMatchObject({ status: "DONE" });
    expect(await world.rows("stockDailyFlow")).toMatchObject([
      { kind: "COUNTED", reason: "THROWN_AWAY", pieces: -100 },
    ]);

    expect(await undo(world, historyId!)).toBeNull();
    expect(await standing(world, lower)).toMatchObject({
      place: "A01",
      slot: { c: 0, l: 0 },
    });
    expect(await standing(world, upper)).toMatchObject({
      slot: { c: 0, l: 1 },
    });
    expect(await standing(world, other)).toMatchObject({ place: "A02" });
    // It waits for approval once more, and still says the same about today.
    expect(await count.get(id)).toMatchObject({
      status: "REVIEW",
      missing: 1,
      found: 1,
      lines: [{ missing: [{ code: "P-000001" }], found: [{ at: "A02" }] }],
    });
    expect((await count.get(id)).lines[0]!.missing[0]).not.toHaveProperty(
      "changed",
    );
    expect(
      await count.written(count.approve(id, { A01: "NOT_KNOWN" })),
    ).toMatchObject({ left: 0, skipped: 0 });
    expect(await world.get(lower)).toMatchObject({ retirementKind: "MISSING" });
    expect(await standing(world, other)).toMatchObject({ place: "A01" });
  });

  it("needs a reason for every difference, from the list", async () => {
    const { count, id } = await counted(SECOND);
    expect(expectAllowed(await count.approve(id, {}))).toMatchObject({
      error: { code: "REASONS_NEEDED", values: { left: 1 } },
    });
    expectRefused(
      await count.approve(id, { A01: "WHO_KNOWS" }),
      "REASON_UNKNOWN",
    );
  });

  it("does not let the counter approve, and says so before", async () => {
    const { count, id } = await counted(SECOND);
    expect((await count.get(id, SECOND)).approval).toEqual({
      own: true,
      allowed: false,
    });
    expectRefused(
      await count.approve(id, { A01: "NOT_KNOWN" }, SECOND),
      "OWN_COUNT",
    );
  });

  it("lets an organisation admin, and writes down that it was their own", async () => {
    const { world, count, id } = await counted();
    expect((await count.get(id)).approval).toEqual({
      own: true,
      allowed: true,
    });
    const { historyId } = await count.written(
      count.approve(id, { A01: "NOT_KNOWN" }),
    );
    const entry = (await world.get(historyId!))!;
    expect(entry.text.key).toBe("counts.approvedOwn");
    expect(entry.reason).toBeUndefined();
  });

  it("lets the counter when the warehouse does not ask for a second person", async () => {
    const { world, count, id } = await counted(SECOND);
    expectWritten(
      await count.ask(settings.save, { set: { secondApprover: false } }),
    );
    await count.written(count.approve(id, { A01: "NOT_KNOWN" }, SECOND));
    expect(await world.rows("stockHistory")).toHaveLength(2);
  });

  it("leaves alone what moved after the count", async () => {
    const { world, count } = await pair();
    const a = await world.pallet({ at: ["A01", 0, 0] });
    const b = await world.pallet({ at: ["A01", 1, 0] });
    const c = await world.pallet({ at: ["SH1", 0, 0] });
    const id = await count.started(["A01"], { still: false });
    await count.written(count.mark(id, "A01", { missing: [a, b], found: [c] }));
    await count.written(count.finish(id));
    // Somebody put A away again and sent C off in the meantime.
    await world.t.run(async (ctx) => {
      const pallet = (await ctx.db.get(a))!;
      await ctx.db.patch(pallet.placementId!, {
        createdAt: Date.now() + 1_000,
        updatedAt: Date.now() + 1_000,
      });
      const other = (await ctx.db.get(c))!;
      await ctx.db.patch(other.placementId!, { status: "RELEASED" });
      await ctx.db.patch(c, {
        placementId: undefined,
        retiredAt: Date.now(),
        retirementKind: "SHIPPED",
      });
    });
    const [line] = (await count.get(id)).lines;
    expect(line!.missing).toMatchObject([
      { code: "P-000001", changed: true },
      { code: "P-000002" },
    ]);
    expect(line!.missing[1]).not.toHaveProperty("changed");
    expect(line!.found).toMatchObject([{ changed: true }]);
    const { skipped } = await count.written(
      count.approve(id, { A01: "NOT_KNOWN" }, SECOND),
    );
    expect(skipped).toBe(2);
    expect(await standing(world, a)).toMatchObject({ place: "A01" });
    expect(await standing(world, b)).toMatchObject({ kind: "MISSING" });
    expect(await standing(world, c)).toMatchObject({ kind: "SHIPPED" });
  });

  it("moves pallets that stood in each other's places and keeps their shipment", async () => {
    const { world, count } = await pair();
    const inA = [
      await world.pallet({ at: ["A02", 0, 0] }),
      await world.pallet({ at: ["A02", 0, 1] }),
    ];
    const inDry = [
      await world.pallet({ at: ["DRY", 0, 0] }),
      await world.pallet({ at: ["DRY", 0, 1] }),
    ];
    const shipmentId = await book(world, inA[1]!);
    // Both places are full, so neither pallet could go first.
    const id = await count.started(["A02", "DRY"]);
    await count.written(count.mark(id, "A02", { seen: [inA[0]!, inDry[1]!] }));
    await count.written(count.mark(id, "DRY", { seen: [inDry[0]!, inA[1]!] }));
    await count.written(count.finish(id));
    const { historyId, skipped } = await count.written(
      count.approve(id, { A02: "PUT_ELSEWHERE", DRY: "PUT_ELSEWHERE" }, SECOND),
    );
    expect(skipped).toBe(0);
    expect(await standing(world, inA[1]!)).toMatchObject({ place: "DRY" });
    expect(await standing(world, inDry[1]!)).toMatchObject({ place: "A02" });
    expect(await world.get(inA[1]!)).toMatchObject({ shipmentId });
    // No stock came or went.
    expect(await world.get(historyId!)).toMatchObject({ lines: [] });
  });

  it("takes a missing pallet off its shipment and its planned move", async () => {
    const { world, count } = await pair();
    const a = await world.pallet({ at: ["A01", 0, 0] });
    await book(world, a);
    const id = await count.started(["A01"]);
    await count.written(count.mark(id, "A01", { missing: [a] }));
    await count.written(count.finish(id));
    await count.written(count.approve(id, { A01: "NOT_KNOWN" }, SECOND));
    expect((await world.get(a))!.shipmentId).toBeUndefined();
    expect(await world.rows("stockShipmentPallets")).toMatchObject([
      { active: false },
    ]);
  });

  it("brings back a pallet that an earlier count did not find", async () => {
    const { world, count } = await pair();
    const a = await world.pallet({ at: ["A01", 0, 0] });
    const first = await count.started(["A01"]);
    await count.written(count.mark(first, "A01", { missing: [a] }));
    await count.written(count.finish(first));
    await count.written(count.approve(first, { A01: "NOT_KNOWN" }, SECOND));
    const second = await count.started(["SH1"]);
    await count.written(count.mark(second, "SH1", { found: [a] }));
    await count.written(count.finish(second));
    const { historyId } = await count.written(
      count.approve(second, { SH1: "PUT_ELSEWHERE" }, SECOND),
    );
    const pallet = (await world.get(a))!;
    expect(pallet).toMatchObject({ status: "STORED" });
    expect(pallet.retiredAt).toBeUndefined();
    expect(pallet.missingFromLocationId).toBeUndefined();
    expect(await world.get(historyId!)).toMatchObject({
      lines: [{ pallets: 1, pieces: 100 }],
    });
    const kinds = (await world.rows("stockDailyFlow")).map(
      ({ kind, pieces }) => [kind, pieces],
    );
    expect(kinds).toEqual([
      ["COUNTED", -100],
      ["FOUND", 100],
    ]);
  });

  it("corrects a large count in parts, undone from the last one", async () => {
    const { world, count } = await pair();
    // More pallets in one place than two may have in one change.
    await world.t.run(async (ctx) => {
      for (const code of ["A01", "SH1"] as const) {
        const zone = (await ctx.db.get(world.places[code].zoneId))!;
        await ctx.db.patch(zone._id, {
          maxStackHeightMm: 40_000,
          load: { ...zone.load!, heightMm: 1_000, high: 40 },
        });
      }
    });
    const fill = (code: "A01" | "SH1", n: number) =>
      Array.from({ length: n }, (_, i) => i).reduce<Promise<PalletId[]>>(
        async (ids, i) => [
          ...(await ids),
          await world.pallet({ at: [code, i % 2, Math.floor(i / 2)] }),
        ],
        Promise.resolve([]),
      );
    const [inA, inS] = [await fill("A01", 40), await fill("SH1", 40)];
    const id = await count.started(["A01", "SH1", "A02"]);
    await count.written(count.mark(id, "A01", { missing: inA }));
    await count.written(count.mark(id, "SH1", { missing: inS }));
    await count.written(count.enter(id, "A02", 0));
    await count.written(count.finish(id));
    // Undo knows a later part by the time the count was closed with. Here two
    // changes can fall in one millisecond, from two phones they cannot.
    const nextMoment = () => new Promise((resolve) => setTimeout(resolve, 2));
    await nextMoment();
    const reasons = { A01: "NOT_KNOWN", SH1: "USED_INSIDE" };
    const first = await count.written(count.approve(id, reasons, SECOND));
    expect(first.left).toBe(1);
    expect(await count.get(id)).toMatchObject({
      status: "REVIEW",
      lines: [{ done: true }, { done: false }, { done: true }],
    });
    expectRefused(await count.again(id, ["A01"]), "CORRECTED_ALREADY");
    await nextMoment();
    const second = await count.written(count.approve(id, reasons, SECOND));
    expect(second.left).toBe(0);
    expect(await count.get(id)).toMatchObject({ status: "DONE" });

    expect(await undo(world, first.historyId!)).toBe("CHANGED_SINCE");
    expect(await undo(world, second.historyId!)).toBeNull();
    expect(await undo(world, first.historyId!)).toBeNull();
    expect(await standing(world, inA[39]!)).toMatchObject({ place: "A01" });
  }, 30_000);

  it("posts one place at once when nobody else has to look", async () => {
    const { world, count } = await pair();
    const a = await world.pallet({ at: ["A01", 0, 0] });
    expectWritten(
      await count.ask(settings.save, { set: { secondApprover: false } }),
    );
    const id = expectWritten(
      await count.ask(counts.startOne, { locationId: count.place("A01") }),
    ) as CountId;
    await count.written(
      count.mark(id, "A01", { missing: [a], reason: "USED_INSIDE" }),
    );
    const { historyId } = await count.written(count.finish(id));
    expect(await world.get(historyId!)).toMatchObject({
      reason: "USED_INSIDE",
      text: {
        key: "counts.placeCorrected",
        values: { place: "A01", missing: 1, found: 0 },
      },
    });
    expect(await count.get(id)).toMatchObject({ status: "DONE" });
    const missing = async (building?: string) =>
      (await boardOf(world, building)).unplaced.missing;
    expect(await missing()).toMatchObject([
      { id: a, lastPlaceId: count.place("A01") },
    ]);
    expect(await missing(world.otherBuildingId)).toEqual([]);
  });

  it("waits until everything is counted", async () => {
    const { count } = await pair();
    const id = await count.started(["A01"]);
    expectRefused(await count.approve(id, {}), "NOT_COUNTED_YET");
  });
});

describe("lists of counts", () => {
  it("shows what is due, open and closed", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    const count = countsOf(world);
    const { warehouseId, buildingId } = world;
    const ask = async (fn: unknown, args: object = {}) =>
      expectAllowed(
        await call(world, fn, { warehouseId, buildingId, ...args }),
      );
    await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A02", 0, 0] });
    await world.pallet({ at: ["SH1", 0, 0] });
    await world.pallet({ at: ["B01", 0, 0] });
    await world.t.run(async (ctx) => {
      for (const [code, days] of [
        ["A02", 40],
        ["SH1", 3],
      ] as const)
        await ctx.db.insert("stockPlaceSettings", {
          orgId: world.orgA,
          warehouseId,
          buildingId,
          locationId: count.place(code),
          countedAt: Date.now() - days * DAY,
          createdAt: 0,
          createdByUserId: world.userA,
          updatedAt: 0,
          updatedByUserId: world.userA,
        });
    });
    const due = async (among?: { readonly counting: boolean }) =>
      dueHere(await boardOf(world), { now: Date.now(), dayOf }, among);
    expect(await due()).toMatchObject({
      longest: [
        { placeId: count.place("A01"), days: null },
        { placeId: count.place("A02"), days: 40 },
      ],
      inUse: 3,
    });

    const first = await count.started(["A01"]);
    await count.written(count.enter(first, "A01", 1));
    await count.written(count.finish(first));
    await count.started(["A02"]);
    expect(await ask(counts.open)).toMatchObject({
      items: [{ number: "C-000002", status: "OPEN", places: 1, counted: 0 }],
      more: false,
    });
    expect(await ask(counts.closed)).toMatchObject({
      items: [{ number: "C-000001", by: { id: world.userA } }],
      cursor: null,
    });
    // Somebody counts A02 now: it is due, but nobody else has to start it.
    expect((await due()).due).toEqual([]);
    expect(await due({ counting: true })).toMatchObject({
      due: [{ placeId: count.place("A02") }],
    });
    const elsewhere = { warehouseId: world.warehouses.bravoA };
    for (const fn of [counts.open, counts.closed])
      expect(await ask(fn, elsewhere)).toBeNull();
    expect(await ask(counts.get, { ...elsewhere, countId: first })).toBeNull();
  });
});

/** A planned shipment with this pallet on it. */
async function book(world: StockWorld, palletId: PalletId) {
  const { warehouseId, buildingId, orgA: orgId, userA } = world;
  return world.t.run(async (ctx) => {
    const shipmentId = await ctx.db.insert("stockShipments", {
      orgId,
      warehouseId,
      buildingId,
      number: "S-000001",
      status: "PLANNED",
      leavesOn: "2026-12-31",
      lines: [{ productId: world.products.film, unit: "PALLETS", quantity: 1 }],
      createdAt: 0,
      createdByUserId: userA,
      updatedAt: 0,
      updatedByUserId: userA,
    });
    await ctx.db.insert("stockShipmentPallets", {
      orgId,
      warehouseId,
      buildingId,
      shipmentId,
      palletId,
      byHand: false,
      active: true,
      createdAt: 0,
      createdByUserId: userA,
    });
    await ctx.db.patch(palletId, { shipmentId });
    return shipmentId;
  });
}
