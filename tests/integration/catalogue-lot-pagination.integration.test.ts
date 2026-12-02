import type { Id } from "../../convex/_generated/dataModel";
import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import { getDocumentSize } from "convex/values";
import * as catalogue from "../../convex/finishedGoods/catalogue";
import { prepare } from "../../convex/finishedGoods/summaryMaintenance";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "@tests/fixtures/convex-tenant-world";
import { newFilters } from "../../src/features/finishedGoods/catalogueFilters";
import { measured } from "../fixtures/query-read-stats";
import { trackDocumentReads } from "../fixtures/document-reads";

type Runtime = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};

type UnitPageRow = {
  _id: string;
  code: string;
  lot?: string;
  quantity: number;
  productName: string;
  sku: string;
  unit: string;
  storageFormat: string;
  status: string;
  moveStatus?: string;
  activeMoveId?: string;
};

type Page = {
  status: string;
  page: UnitPageRow[];
  products: unknown[];
  pallets: UnitPageRow[];
  isDone: boolean;
  continueCursor: string;
  scanCursor?: string;
  scanned: number;
};

type UnitSpec = {
  code?: string;
  lot?: string;
  quantity?: number;
  storageFormat?: "PALLET" | "BOX" | "OTHER";
  retired?: boolean;
  status?:
    "AWAITING_MEASUREMENT" | "AWAITING_PLACEMENT" | "RESERVED" | "STORED";
  updatedAt?: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
};

type ProductSpec = {
  name: string;
  sku?: string;
  unit?: string;
  storageFormat?: "PALLET" | "BOX" | "OTHER";
  units: UnitSpec[];
};

type RequestReads = {
  paginate: number;
  takes: Array<{ table: string; limit: number }>;
  docs: Record<string, number>;
  gets: Array<{ table: string; id: string }>;
  bytes: number;
};

async function seed(products: ProductSpec[]) {
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/totalsBackfill.ts": () =>
      import("../../convex/finishedGoods/totalsBackfill"),
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const seeded = await world.t.run(async (ctx) => {
    const productIds: Id<"finishedGoodsProducts">[] = [];
    const palletIds: Id<"finishedGoodsPallets">[] = [];
    for (let i = 0; i < products.length; i++) {
      const spec = products[i]!;
      const productId = await ctx.db.insert("finishedGoodsProducts", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        sku: spec.sku ?? `SKU-${String(i).padStart(4, "0")}`,
        name: spec.name,
        unit: spec.unit ?? "PCS",
        storageFormat: spec.storageFormat ?? "PALLET",
        storageCondition: "ANY",
        status: "ACTIVE",
        createdAt: i + 1,
        updatedAt: i + 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      productIds.push(productId);
      for (let j = 0; j < spec.units.length; j++) {
        const unit = spec.units[j]!;
        const updatedAt = unit.updatedAt ?? 10_000 - (i * 100 + j);
        const palletId = await ctx.db.insert("finishedGoodsPallets", {
          orgId: world.orgA,
          warehouseId: world.warehouses.alphaA,
          productId,
          code: unit.code ?? `U-${i}-${j}`,
          quantity: unit.quantity ?? 1,
          ...(unit.lot !== undefined ? { lot: unit.lot } : {}),
          ...(unit.storageFormat ? { storageFormat: unit.storageFormat } : {}),
          ...(unit.lengthMm !== undefined ? { lengthMm: unit.lengthMm } : {}),
          ...(unit.widthMm !== undefined ? { widthMm: unit.widthMm } : {}),
          ...(unit.heightMm !== undefined ? { heightMm: unit.heightMm } : {}),
          status: unit.status ?? "AWAITING_MEASUREMENT",
          ...(unit.retired ? { retiredAt: 1 } : {}),
          createdAt: updatedAt,
          updatedAt,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        });
        palletIds.push(palletId);
      }
    }
    return { productIds, palletIds };
  });
  for (let i = 0; i < 500; i++) {
    const { value } = await measured<{ ready: boolean }>(world, prepare, {
      warehouseId: world.warehouses.alphaA,
    });
    if (value.ready) return { world, ...seeded };
  }
  throw new Error("summaries did not become ready");
}

async function request(
  world: ConvexTenantWorld,
  args: Record<string, unknown>,
  nativePage?: (table: string, options: unknown) => unknown,
) {
  const reads: RequestReads = {
    paginate: 0,
    takes: [],
    docs: {},
    gets: [],
    bytes: 0,
  };
  const recordValue = (table: string, value: unknown) => {
    const rows = Array.isArray(value)
      ? value
      : value && typeof value === "object" && "page" in value
        ? (value as { page: unknown[] }).page
        : [];
    reads.docs[table] = (reads.docs[table] ?? 0) + rows.length;
    for (const row of rows) {
      if (row && typeof row === "object") {
        reads.bytes += getDocumentSize(row as never);
      }
    }
    return value;
  };
  const wrap = (query: object, table: string): object =>
    new Proxy(query, {
      get(target, key, receiver) {
        const member = Reflect.get(target, key, receiver);
        if (typeof member !== "function") return member;
        return (...input: unknown[]) => {
          if (key === "paginate") reads.paginate++;
          if (key === "take")
            reads.takes.push({ table, limit: Number(input[0]) });
          const result =
            key === "paginate" && nativePage
              ? Promise.resolve(nativePage(table, input[0]))
              : Reflect.apply(member, target, input);
          if (key === "paginate" || key === "take")
            return (result as Promise<unknown>).then((value) =>
              recordValue(table, value),
            );
          return result &&
            typeof result === "object" &&
            !(result instanceof Promise)
            ? wrap(result, table)
            : result;
        };
      },
    });
  const outcome = (await world.t
    .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
    .run(async (ctx) => {
      const tracked = trackDocumentReads(ctx.db);
      const db = new Proxy(tracked.db, {
        get(target, key, receiver) {
          const member = Reflect.get(target, key, receiver);
          if (key === "query")
            return (table: string) =>
              wrap(Reflect.apply(member, target, [table]), table);
          return typeof member === "function" ? member.bind(target) : member;
        },
      });
      const res = await (catalogue.page as unknown as Runtime)._handler(
        { ...ctx, db } as GenericMutationCtx<DataModel>,
        {
          warehouseId: world.warehouses.alphaA,
          tab: "pallets",
          search: "",
          filters: newFilters(),
          locale: "en",
          pageSize: 20,
          ...args,
        },
      );
      reads.gets.push(...tracked.reads);
      return res;
    })) as { ok: boolean; value: Page };
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  return { value: outcome.value, reads };
}

async function settle(
  world: ConvexTenantWorld,
  args: Record<string, unknown>,
  log: RequestReads[],
  nativePage?: (table: string, options: unknown) => unknown,
) {
  let scanCursor: string | undefined = args.scanCursor as string | undefined;
  for (let step = 0; step < 200; step++) {
    const { value, reads } = await request(
      world,
      {
        ...args,
        ...(scanCursor ? { scanCursor } : {}),
      },
      nativePage,
    );
    log.push(reads);
    if (value.status !== "scanning") return value;
    expect(value.page).toEqual([]);
    expect(value.pallets).toEqual([]);
    expect(value.scanCursor).toBeTruthy();
    scanCursor = value.scanCursor;
  }
  throw new Error("lot scan did not settle");
}

async function traverseLot(
  world: ConvexTenantWorld,
  lot: string,
  pageSize: 20 | 50 | 100 = 20,
  nativePage?: (table: string, options: unknown) => unknown,
) {
  const log: RequestReads[] = [];
  const pages: UnitPageRow[][] = [];
  const cursors: (string | undefined)[] = [undefined];
  let cursor: string | undefined;
  for (let i = 0; i < 60; i++) {
    const res = await settle(
      world,
      {
        filters: { ...newFilters(), lot },
        pageSize,
        ...(cursor ? { cursor } : {}),
      },
      log,
      nativePage,
    );
    expect(res.status).toBe("ready");
    expect(res.page.length).toBeLessThanOrEqual(pageSize);
    expect(res.pallets).toEqual(res.page);
    pages.push(res.page);
    if (res.isDone) return { pages, rows: pages.flat(), cursors, log };
    cursor = res.continueCursor;
    expect(cursor).toBeTruthy();
    cursors.push(cursor);
  }
  throw new Error("lot traversal did not finish");
}

async function referenceLotOrder(world: ConvexTenantWorld, lot: string) {
  const needle = lot.trim().toLocaleLowerCase();
  return world.t.run(async (ctx) => {
    const rows = await ctx.db
      .query("finishedGoodsPallets")
      .withIndex("by_orgId_warehouseId_updatedAt", (q) =>
        q.eq("orgId", world.orgA).eq("warehouseId", world.warehouses.alphaA),
      )
      .order("desc")
      .collect();
    return rows
      .filter(
        (row) =>
          row.retiredAt === undefined &&
          (row.lot ?? "").toLocaleLowerCase().includes(needle),
      )
      .map((row) => row._id);
  });
}

function moveTakeCount(log: RequestReads[]) {
  return log
    .flatMap((entry) => entry.takes)
    .filter((take) => take.table === "finishedGoodsMoves").length;
}

function shardReadCount(log: RequestReads[]) {
  return log
    .flatMap((entry) => entry.takes)
    .filter((take) => take.table === "finishedGoodsChangeShards").length;
}

function seedFiveHundred(matchRank: (rank: number) => boolean) {
  return seed(
    Array.from({ length: 10 }, (_, product) => ({
      name: `Product ${product}`,
      units: Array.from({ length: 50 }, (_, unit) => {
        const rank = product * 50 + unit;
        return {
          code: `AUDIT-${rank}`,
          lot: matchRank(rank) ? "Lot-Match" : "Other",
          updatedAt: 500 - rank,
        };
      }),
    })),
  );
}

async function insertActiveMove(
  world: ConvexTenantWorld,
  palletId: Id<"finishedGoodsPallets">,
  status: "RESERVED" | "IN_TRANSIT",
) {
  return world.t.run(async (ctx) => {
    const stamps = {
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    };
    const buildingId = await ctx.db.insert("storageBuildings", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      code: "B1",
      name: "Building 1",
      widthMm: 10_000,
      depthMm: 10_000,
      defaultFloorHeightMm: 4_000,
      floorCount: 1,
      totalHeightMm: 4_000,
      grossAreaSqMm: 100_000_000,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 100_000_000,
      status: "ACTIVE",
      version: 1,
      ...stamps,
    });
    const floorId = await ctx.db.insert("storageFloors", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      buildingId,
      floorNumber: 1,
      widthMm: 10_000,
      depthMm: 10_000,
      heightMm: 4_000,
      grossAreaSqMm: 100_000_000,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 100_000_000,
      version: 1,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    const locationId = await ctx.db.insert("locations", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      code: "LOC-1",
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    const zoneId = await ctx.db.insert("storageZones", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      buildingId,
      floorId,
      locationId,
      code: "Z1",
      label: "Zone 1",
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 0,
      yMm: 0,
      widthMm: 5_000,
      depthMm: 5_000,
      maxStackHeightMm: 4_000,
      status: "ACTIVE",
      ...stamps,
    });
    const placementId = await ctx.db.insert("finishedGoodsPlacements", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      palletId,
      buildingId,
      floorId,
      zoneId,
      locationId,
      positionCode: "LOC-1",
      qrValue: "LOC-1",
      status: "STORED",
      xMm: 0,
      yMm: 0,
      zMm: 0,
      widthMm: 1_000,
      depthMm: 1_000,
      heightMm: 1_000,
      rotation: 0,
      ...stamps,
    });
    return ctx.db.insert("finishedGoodsMoves", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      palletId,
      sourcePlacementId: placementId,
      targetPlacementId: placementId,
      sourceUpdatedAt: 1,
      palletUpdatedAt: 1,
      targetUpdatedAt: 1,
      ownerUserId: world.userA,
      status,
      ...stamps,
    });
  });
}

describe("unsorted finished goods unit lot-only pagination", () => {
  it("keeps controls bounded: 0 matches, 1 late match, 20 early matches (1 request), 21st match on a later native page, and unfiltered control", async () => {
    // 1. No matches
    {
      const { world } = await seedFiveHundred(() => false);
      const log: RequestReads[] = [];
      const result = await settle(
        world,
        { filters: { ...newFilters(), lot: "lot-match" }, pageSize: 20 },
        log,
      );
      expect(result.status).toBe("ready");
      expect(result.isDone).toBe(true);
      expect(result.page).toEqual([]);
      expect(log.length).toBeLessThanOrEqual(6);
      expect(log.every((r) => r.paginate <= 1)).toBe(true);
      expect(moveTakeCount(log)).toBe(0);
      expect(
        log
          .flatMap((r) => r.gets)
          .filter((g) => g.table === "finishedGoodsProducts"),
      ).toEqual([]);
    }

    // 2. One late match at rank 499
    {
      const { world } = await seedFiveHundred((rank) => rank === 499);
      const log: RequestReads[] = [];
      const result = await settle(
        world,
        { filters: { ...newFilters(), lot: "lot-match" }, pageSize: 20 },
        log,
      );
      expect(result.status).toBe("ready");
      expect(result.isDone).toBe(true);
      expect(result.page.map((r) => r.code)).toEqual(["AUDIT-499"]);
      expect(log.length).toBeLessThanOrEqual(6);
      expect(log.every((r) => r.paginate <= 1)).toBe(true);
      expect(moveTakeCount(log)).toBeLessThanOrEqual(2);
    }

    // 3. 20 early matches: ready in 1 request without lookahead delay or shard reads
    {
      const { world } = await seedFiveHundred((rank) => rank < 20);
      const firstLog: RequestReads[] = [];
      const first = await settle(
        world,
        { filters: { ...newFilters(), lot: "lot-match" }, pageSize: 20 },
        firstLog,
      );
      expect(first.status).toBe("ready");
      expect(first.isDone).toBe(false);
      expect(first.continueCursor).toBeTruthy();
      expect(first.page.map((r) => r.code)).toEqual(
        Array.from({ length: 20 }, (_, i) => `AUDIT-${i}`),
      );
      expect(firstLog).toHaveLength(1);
      expect(firstLog[0]!.paginate).toBe(1);
      expect(moveTakeCount(firstLog)).toBeLessThanOrEqual(40);
      expect(shardReadCount(firstLog)).toBe(0);

      // Next page scans the rest in bounded chunks and finishes empty.
      const secondLog: RequestReads[] = [];
      const second = await settle(
        world,
        {
          filters: { ...newFilters(), lot: "lot-match" },
          pageSize: 20,
          cursor: first.continueCursor,
        },
        secondLog,
      );
      expect(second.status).toBe("ready");
      expect(second.isDone).toBe(true);
      expect(second.page).toEqual([]);
      expect(secondLog.length).toBeLessThanOrEqual(5);
      expect(moveTakeCount(secondLog)).toBe(0);

      // Unfiltered and whitespace-only lot controls keep single-request behavior with 0 shard reads.
      for (const lot of ["", "   "]) {
        const unfilteredLog: RequestReads[] = [];
        const unfiltered = await settle(
          world,
          { filters: { ...newFilters(), lot }, pageSize: 20 },
          unfilteredLog,
        );
        expect(unfiltered.status).toBe("ready");
        expect(unfiltered.page).toHaveLength(20);
        expect(unfiltered.isDone).toBe(false);
        expect(unfilteredLog).toHaveLength(1);
        expect(shardReadCount(unfilteredLog)).toBe(0);
      }
    }

    // 4. 21st match on a later native page (rank 350)
    {
      const { world } = await seedFiveHundred(
        (rank) => rank < 20 || rank === 350,
      );
      const page1Log: RequestReads[] = [];
      const page1 = await settle(
        world,
        { filters: { ...newFilters(), lot: "lot-match" }, pageSize: 20 },
        page1Log,
      );
      expect(page1.status).toBe("ready");
      expect(page1.isDone).toBe(false);
      expect(page1Log).toHaveLength(1);
      expect(shardReadCount(page1Log)).toBe(0);
      expect(page1.page.map((r) => r.code)).toEqual(
        Array.from({ length: 20 }, (_, i) => `AUDIT-${i}`),
      );

      const page2Log: RequestReads[] = [];
      const page2 = await settle(
        world,
        {
          filters: { ...newFilters(), lot: "lot-match" },
          pageSize: 20,
          cursor: page1.continueCursor,
        },
        page2Log,
      );
      expect(page2.status).toBe("ready");
      expect(page2.isDone).toBe(true);
      expect(page2.page.map((r) => r.code)).toEqual(["AUDIT-350"]);
      expect(page2Log.length).toBeLessThanOrEqual(5);
      expect(moveTakeCount(page2Log)).toBeLessThanOrEqual(2);
    }
  }, 30_000);

  it("traverses dense lot matches with equal timestamps and retired rows across page sizes 20, 50 and 100, and supports Next/Previous", async () => {
    const units: UnitSpec[] = Array.from({ length: 320 }, (_, i) => ({
      code: `D-${String(i).padStart(3, "0")}`,
      // 245 live matches, 25 retired matches, 50 non-matches; equal updatedAt buckets of 8.
      lot: i < 270 ? `BATCH-DENSE-${i % 5}` : "UNRELATED",
      retired: i >= 245 && i < 270,
      updatedAt: 1000 - Math.floor(i / 8),
    }));
    const { world } = await seed([{ name: "Dense Product", units }]);
    const expected = await referenceLotOrder(world, " batch-dense ");
    expect(expected).toHaveLength(245);

    for (const pageSize of [20, 50, 100] as const) {
      const result = await traverseLot(world, " batch-dense ", pageSize);
      expect(result.rows.map((r) => r._id)).toEqual(expected);
      expect(new Set(result.rows.map((r) => r._id)).size).toBe(245);
      expect(result.log.every((r) => r.paginate <= 1)).toBe(true);

      // Next / Previous: revisiting page 2 and page 1 via saved cursors is deterministic.
      if (result.cursors.length >= 3) {
        const backToPage2 = await settle(
          world,
          {
            filters: { ...newFilters(), lot: " batch-dense " },
            pageSize,
            cursor: result.cursors[1],
          },
          [],
        );
        expect(backToPage2.status).toBe("ready");
        expect(backToPage2.page.map((r) => r._id)).toEqual(
          result.pages[1]!.map((r) => r._id),
        );

        const backToPage1 = await settle(
          world,
          {
            filters: { ...newFilters(), lot: " batch-dense " },
            pageSize,
          },
          [],
        );
        expect(backToPage1.status).toBe("ready");
        expect(backToPage1.page.map((r) => r._id)).toEqual(
          result.pages[0]!.map((r) => r._id),
        );
      }
    }
  }, 30_000);

  it("preserves all 101 surplus IDs from a simulated enlarged live native page and decodes across the advanced boundary", async () => {
    const units: UnitSpec[] = Array.from({ length: 140 }, (_, i) => ({
      code: `GROW-${String(i).padStart(3, "0")}`,
      lot: "GROW-LOT",
      updatedAt: 500 - i,
    }));
    const { world } = await seed([{ name: "Overgrowth Product", units }]);
    const orderedDocs = await world.t.run((ctx) =>
      ctx.db
        .query("finishedGoodsPallets")
        .withIndex("by_orgId_warehouseId_updatedAt", (q) =>
          q.eq("orgId", world.orgA).eq("warehouseId", world.warehouses.alphaA),
        )
        .order("desc")
        .collect(),
    );
    expect(orderedDocs).toHaveLength(140);

    const nativeCursorsSeen: Array<string | null> = [];
    const nativePage = (table: string, input: unknown) => {
      expect(table).toBe("finishedGoodsPallets");
      const options = input as { cursor: string | null; endCursor?: string };
      nativeCursorsSeen.push(options.cursor);
      if (options.cursor === null) {
        // Enlarged live page: 121 matching rows => 20 shown + 101 surplus IDs.
        return {
          page: orderedDocs.slice(0, 121),
          isDone: false,
          continueCursor: "after-121",
        };
      }
      if (options.cursor === "after-121") {
        return {
          page: orderedDocs.slice(121),
          isDone: true,
          continueCursor: "done-140",
        };
      }
      throw new Error(`Unexpected cursor: ${String(options.cursor)}`);
    };

    const page1Log: RequestReads[] = [];
    const page1 = await settle(
      world,
      { filters: { ...newFilters(), lot: "grow-lot" }, pageSize: 20 },
      page1Log,
      nativePage,
    );
    expect(page1.status).toBe("ready");
    expect(page1.isDone).toBe(false);
    expect(page1.page.map((r) => r._id)).toEqual(
      orderedDocs.slice(0, 20).map((d) => d._id),
    );
    const decodedContinue = JSON.parse(page1.continueCursor) as {
      ids: string[];
      range: { raw?: string };
    };
    expect(decodedContinue.ids).toHaveLength(101);
    expect(decodedContinue.range.raw).toBe("after-121");

    // Traverse pages 2..7 starting from the 101-surplus cursor.
    const seen = [...page1.page.map((r) => r._id)];
    let cursor: string | undefined = page1.continueCursor;
    let pageCount = 1;
    while (cursor) {
      const log: RequestReads[] = [];
      const next = await settle(
        world,
        { filters: { ...newFilters(), lot: "grow-lot" }, pageSize: 20, cursor },
        log,
        nativePage,
      );
      expect(next.status).toBe("ready");
      seen.push(...next.page.map((r) => r._id));
      pageCount++;
      // Pages 2..6 drain surplus without issuing native paginate calls.
      if (pageCount <= 6) {
        expect(log.every((r) => r.paginate === 0)).toBe(true);
      }
      cursor = next.isDone ? undefined : next.continueCursor;
    }

    expect(pageCount).toBe(7);
    expect(seen).toEqual(orderedDocs.map((d) => d._id));
    expect(new Set(seen).size).toBe(140);
    expect(nativeCursorsSeen).toEqual([null, "after-121"]);
  });

  it("handles nested SplitRequired native ranges without dropping or duplicating lot matches", async () => {
    const units: UnitSpec[] = Array.from({ length: 45 }, (_, i) => ({
      code: `SPLIT-${String(i).padStart(2, "0")}`,
      lot: i % 2 === 0 ? "SPLIT-LOT" : "OTHER",
      updatedAt: 500 - i,
    }));
    const { world } = await seed([{ name: "Split Product", units }]);
    const orderedDocs = await world.t.run((ctx) =>
      ctx.db
        .query("finishedGoodsPallets")
        .withIndex("by_orgId_warehouseId_updatedAt", (q) =>
          q.eq("orgId", world.orgA).eq("warehouseId", world.warehouses.alphaA),
        )
        .order("desc")
        .collect(),
    );
    const expected = orderedDocs
      .filter((d) => d.lot === "SPLIT-LOT")
      .map((d) => d._id);
    expect(expected).toHaveLength(23);

    const calls: Array<[string | null, string | undefined]> = [];
    const nativePage = (table: string, input: unknown) => {
      expect(table).toBe("finishedGoodsPallets");
      const options = input as { cursor: string | null; endCursor?: string };
      calls.push([options.cursor, options.endCursor]);
      if (options.cursor === null && !options.endCursor) {
        return {
          page: [],
          isDone: false,
          continueCursor: "c-end",
          splitCursor: "m1",
          pageStatus: "SplitRequired" as const,
        };
      }
      if (options.cursor === null && options.endCursor === "m1") {
        return {
          page: [],
          isDone: false,
          continueCursor: "m1",
          splitCursor: "m2",
          pageStatus: "SplitRequired" as const,
        };
      }
      if (options.cursor === null && options.endCursor === "m2") {
        return {
          page: orderedDocs.slice(0, 12),
          isDone: true,
          continueCursor: "m2",
        };
      }
      if (options.cursor === "m2" && !options.endCursor) {
        return {
          page: orderedDocs.slice(12, 34),
          isDone: false,
          continueCursor: "m3",
        };
      }
      if (options.cursor === "m3" && !options.endCursor) {
        return {
          page: orderedDocs.slice(34),
          isDone: true,
          continueCursor: "done",
        };
      }
      throw new Error(`Unexpected split call: ${JSON.stringify(options)}`);
    };

    const traversal = await traverseLot(world, "split-lot", 20, nativePage);
    expect(traversal.rows.map((r) => r._id)).toEqual(expected);
    expect(traversal.pages.map((p) => p.length)).toEqual([20, 3]);
    expect(calls).toEqual([
      [null, undefined],
      [null, "m1"],
      [null, "m2"],
      ["m2", undefined],
      ["m3", undefined],
    ]);
  });

  it("preserves unit projection, product deduplication, move precedence, and sorted/relational fallbacks", async () => {
    const { world, productIds, palletIds } = await seed([
      {
        name: "Alpha Box",
        sku: "ALPHA-01",
        unit: "BOX",
        storageFormat: "BOX",
        units: [
          {
            code: "P-BOTH-MOVES",
            lot: "SHARED-LOT",
            quantity: 5,
            status: "STORED",
            updatedAt: 300,
          },
          {
            code: "P-TRANSIT",
            lot: "SHARED-LOT",
            quantity: 2,
            storageFormat: "PALLET",
            status: "STORED",
            lengthMm: 1000,
            widthMm: 1000,
            heightMm: 1000,
            updatedAt: 200,
          },
        ],
      },
      {
        name: "Beta Pieces",
        sku: "BETA-02",
        unit: "PCS",
        storageFormat: "PALLET",
        units: [
          {
            code: "P-PLAIN",
            lot: "SHARED-LOT",
            quantity: 10,
            status: "AWAITING_MEASUREMENT",
            updatedAt: 100,
          },
          {
            code: "P-OTHER",
            lot: "OTHER-LOT",
            quantity: 99,
            status: "STORED",
            updatedAt: 50,
          },
        ],
      },
    ]);

    // Attach BOTH IN_TRANSIT and RESERVED to pallet 0; RESERVED must win.
    await insertActiveMove(world, palletIds[0]!, "IN_TRANSIT");
    const reservedMoveId = await insertActiveMove(
      world,
      palletIds[0]!,
      "RESERVED",
    );
    const transitMoveId = await insertActiveMove(
      world,
      palletIds[1]!,
      "IN_TRANSIT",
    );

    const log: RequestReads[] = [];
    const lotOnly = await settle(
      world,
      { filters: { ...newFilters(), lot: " shared-lot " }, pageSize: 20 },
      log,
    );
    expect(lotOnly.status).toBe("ready");
    expect(lotOnly.isDone).toBe(true);
    expect(lotOnly.page).toMatchObject([
      {
        _id: palletIds[0],
        code: "P-BOTH-MOVES",
        productName: "Alpha Box",
        sku: "ALPHA-01",
        unit: "BOX",
        storageFormat: "BOX",
        moveStatus: "RESERVED",
        activeMoveId: reservedMoveId,
      },
      {
        _id: palletIds[1],
        code: "P-TRANSIT",
        productName: "Alpha Box",
        sku: "ALPHA-01",
        unit: "BOX",
        storageFormat: "PALLET",
        moveStatus: "IN_TRANSIT",
        activeMoveId: transitMoveId,
      },
      {
        _id: palletIds[2],
        code: "P-PLAIN",
        productName: "Beta Pieces",
        sku: "BETA-02",
        unit: "PCS",
        storageFormat: "PALLET",
      },
    ]);
    expect(lotOnly.page[2]).not.toHaveProperty("moveStatus");
    // Shared productIds[0] is deduplicated to a single point read across both matching pallets.
    expect(
      log
        .flatMap((r) => r.gets)
        .filter(
          (g) => g.table === "finishedGoodsProducts" && g.id === productIds[0],
        ),
    ).toHaveLength(1);

    // Sorted fallback: quantity:asc
    const sorted = await settle(
      world,
      {
        filters: { ...newFilters(), lot: "shared-lot", sort: "quantity:asc" },
        pageSize: 20,
      },
      [],
    );
    expect(sorted.page.map((r) => r.code)).toEqual([
      "P-TRANSIT",
      "P-BOTH-MOVES",
      "P-PLAIN",
    ]);

    // Relational fallback: lot + MOVE_RESERVED status
    const moveReserved = await settle(
      world,
      {
        filters: {
          ...newFilters(),
          lot: "shared-lot",
          statuses: ["MOVE_RESERVED"],
        },
        pageSize: 20,
      },
      [],
    );
    expect(moveReserved.page.map((r) => r.code)).toEqual(["P-BOTH-MOVES"]);

    // Relational fallback: lot + product unit
    const byUnit = await settle(
      world,
      {
        filters: { ...newFilters(), lot: "shared-lot", unit: "PCS" },
        pageSize: 20,
      },
      [],
    );
    expect(byUnit.page.map((r) => r.code)).toEqual(["P-PLAIN"]);

    // Combined fallback: lot + free-text search (matches product SKU)
    const withSearch = await settle(
      world,
      {
        search: "BETA-02",
        filters: { ...newFilters(), lot: "shared-lot" },
        pageSize: 20,
      },
      [],
    );
    expect(withSearch.page.map((r) => r.code)).toEqual(["P-PLAIN"]);

    // Combined fallback: lot + measurement
    const measuredOnly = await settle(
      world,
      {
        filters: {
          ...newFilters(),
          lot: "shared-lot",
          measurement: "measured",
        },
        pageSize: 20,
      },
      [],
    );
    expect(measuredOnly.page.map((r) => r.code)).toEqual(["P-TRANSIT"]);

    // Combined fallback: lot + record
    const withRecord = await settle(
      world,
      {
        filters: { ...newFilters(), lot: "shared-lot", record: "ALPHA-01" },
        pageSize: 20,
      },
      [],
    );
    expect(withRecord.page.map((r) => r.code)).toEqual([
      "P-BOTH-MOVES",
      "P-TRANSIT",
    ]);

    // Combined fallback: lot + non-empty progress (units have no progress, returns empty)
    const withProgress = await settle(
      world,
      {
        filters: { ...newFilters(), lot: "shared-lot", progress: ["stored"] },
        pageSize: 20,
      },
      [],
    );
    expect(withProgress.page).toEqual([]);
  });

  it("resets deployed legacy cursors, malformed cursors, changed lot mid-scan, and cross-warehouse/tenant cursors cleanly", async () => {
    const { world, palletIds } = await seedFiveHundred(
      (rank) => rank < 25 || rank === 450,
    );
    const lotFilters = { ...newFilters(), lot: "lot-match" };

    // Capture a real page-1 continueCursor (has 5 surplus IDs) and a mid-scan scanCursor (for sparse lot).
    const firstPage = await settle(
      world,
      { filters: lotFilters, pageSize: 20 },
      [],
    );
    expect(firstPage.status).toBe("ready");
    expect(firstPage.isDone).toBe(false);

    const sparseScan = await request(world, {
      filters: { ...newFilters(), lot: "no-early-match" },
      pageSize: 20,
    });
    expect(sparseScan.value.status).toBe("scanning");
    expect(sparseScan.value.scanCursor).toBeTruthy();

    // 1. Simulated deployed older unversioned paginatedScan cursors (both cursor and scanCursor) reset cleanly.
    const legacyScope = JSON.stringify([
      world.orgA,
      world.userA,
      [
        {
          warehouseId: world.warehouses.alphaA,
          tab: "pallets",
          search: "",
          filters: lotFilters,
          locale: "en",
        },
        20,
      ],
    ]);
    const legacyCursor = JSON.stringify({
      scope: legacyScope,
      raw: "legacy-native-cursor",
      ids: [],
      scanned: 0,
    });
    const legacyScanCursor = JSON.stringify({
      scope: legacyScope,
      raw: "legacy-native-cursor",
      ids: [palletIds[0]],
      scanned: 20,
      generation: 0,
    });
    expect(
      (await request(world, { filters: lotFilters, cursor: legacyCursor }))
        .value.status,
    ).toBe("reset");
    expect(
      (
        await request(world, {
          filters: lotFilters,
          scanCursor: legacyScanCursor,
        })
      ).value.status,
    ).toBe("reset");

    // Recovery after reset fetches fresh page 1 accurately.
    const recovered = await settle(world, { filters: lotFilters }, []);
    expect(recovered.status).toBe("ready");
    expect(recovered.page).toHaveLength(20);

    // 2. Malformed pallet-lot-v1 cursors reset cleanly.
    const validPageState = JSON.parse(firstPage.continueCursor) as Record<
      string,
      unknown
    >;
    const validScanState = JSON.parse(sparseScan.value.scanCursor!) as Record<
      string,
      unknown
    >;
    const malformedPageStates: Array<Record<string, unknown>> = [
      { ...validPageState, kind: "scan" },
      { ...validPageState, ids: [palletIds[0], palletIds[0]] },
      { ...validPageState, ids: [""] },
      {
        ...validPageState,
        ids: Array.from({ length: 102 }, (_, i) => `id-${i}`),
      },
      { ...validPageState, exhausted: true, ids: [] },
      { ...validPageState, offset: -1 },
      { ...validPageState, scanned: 1.5 },
      { ...validPageState, generation: 0 },
      {
        ...validPageState,
        range: { raw: "x", pending: [{ raw: "a", end: "b" }] },
      },
    ];
    for (const mutated of malformedPageStates) {
      const res = await request(world, {
        filters: lotFilters,
        cursor: JSON.stringify(mutated),
      });
      expect(res.value.status, JSON.stringify(mutated)).toBe("reset");
    }
    const malformedScanStates: Array<Record<string, unknown>> = [
      { ...validScanState, kind: "page" },
      { ...validScanState, exhausted: true },
      {
        ...validScanState,
        ids: Array.from({ length: 20 }, (_, i) => `id-${i}`),
      },
      { ...validScanState, offset: 20 },
      { ...validScanState, generation: undefined },
    ];
    for (const mutated of malformedScanStates) {
      const res = await request(world, {
        filters: { ...newFilters(), lot: "no-early-match" },
        scanCursor: JSON.stringify(mutated),
      });
      expect(res.value.status, JSON.stringify(mutated)).toBe("reset");
    }
    // Invalid native raw cursor inside an otherwise valid pallet-lot-v1 cursor resets cleanly.
    expect(
      (
        await request(world, {
          filters: lotFilters,
          cursor: JSON.stringify({
            ...validPageState,
            ids: [],
            range: { raw: "not-a-native-cursor" },
          }),
        })
      ).value.status,
    ).toBe("reset");

    // 3. Changing the lot mid-scan resets cleanly; interrupted scan recovers cleanly on fresh call.
    expect(
      (
        await request(world, {
          filters: { ...newFilters(), lot: "different-lot" },
          scanCursor: sparseScan.value.scanCursor,
        })
      ).value.status,
    ).toBe("reset");

    // 4. Warehouse scoping: warehouse-scoped member is denied bravoA.
    await expect(
      request(world, {
        warehouseId: world.warehouses.bravoA,
        filters: lotFilters,
        cursor: firstPage.continueCursor,
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");

    // ORG_WIDE member switching to bravoA gets reset for alphaA cursors, and forged bravoA/orgB pallet IDs in alphaA cursor reset.
    const { bravoPalletId, orgBPalletId } = await world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", world.userA),
        )
        .unique();
      await ctx.db.patch(membership!._id, { scopeMode: "ORG_WIDE" });
      await ctx.db.insert("finishedGoodsSummaryReadiness", {
        orgId: world.orgA,
        warehouseId: world.warehouses.bravoA,
        version: 1,
        ready: true,
        generation: 1,
        continuationKey: crypto.randomUUID(),
      });
      const bravoProduct = await ctx.db.insert("finishedGoodsProducts", {
        orgId: world.orgA,
        warehouseId: world.warehouses.bravoA,
        sku: "BRV-1",
        name: "Bravo Product",
        unit: "PCS",
        storageFormat: "PALLET",
        storageCondition: "ANY",
        status: "ACTIVE",
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      const bravoPalletId = await ctx.db.insert("finishedGoodsPallets", {
        orgId: world.orgA,
        warehouseId: world.warehouses.bravoA,
        productId: bravoProduct,
        code: "BRV-U1",
        quantity: 1,
        lot: "Lot-Match",
        status: "STORED",
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      const orgBProduct = await ctx.db.insert("finishedGoodsProducts", {
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
        sku: "ORGB-1",
        name: "Org B Product",
        unit: "PCS",
        storageFormat: "PALLET",
        storageCondition: "ANY",
        status: "ACTIVE",
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      const orgBPalletId = await ctx.db.insert("finishedGoodsPallets", {
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
        productId: orgBProduct,
        code: "ORGB-U1",
        quantity: 1,
        lot: "Lot-Match",
        status: "STORED",
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      return { bravoPalletId, orgBPalletId };
    });

    expect(
      (
        await request(world, {
          warehouseId: world.warehouses.bravoA,
          filters: lotFilters,
          cursor: firstPage.continueCursor,
        })
      ).value.status,
    ).toBe("reset");

    for (const foreignId of [bravoPalletId, orgBPalletId]) {
      const forged = JSON.stringify({
        ...validPageState,
        ids: [foreignId],
        exhausted: true,
      });
      const res = await request(world, {
        filters: lotFilters,
        cursor: forged,
      });
      expect(res.value.status).toBe("reset");
      expect(res.value.page).toEqual([]);
    }
  });

  it("handles mid-scan warehouse writes, unrelated generation bumps, and surplus updates, retirements, and deletions", async () => {
    const { world, productIds } = await seedFiveHundred((rank) => rank < 45);
    const lotFilters = { ...newFilters(), lot: "lot-match" };

    // 1. Mid-scan warehouse write invalidates scanCursor and recovers cleanly.
    const midScan = await request(world, {
      filters: { ...newFilters(), lot: "added-midscan" },
      pageSize: 20,
    });
    expect(midScan.value.status).toBe("scanning");
    await world.t.run(async (ctx) => {
      const top = await ctx.db
        .query("finishedGoodsPallets")
        .withIndex("by_orgId_warehouseId_updatedAt", (q) =>
          q.eq("orgId", world.orgA).eq("warehouseId", world.warehouses.alphaA),
        )
        .order("desc")
        .first();
      await ctx.db.patch(top!._id, { lot: "added-midscan" });
      await ctx.db.insert("finishedGoodsChangeShards", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        shard: 0,
        count: 1,
      });
    });
    expect(
      (
        await request(world, {
          filters: { ...newFilters(), lot: "added-midscan" },
          scanCursor: midScan.value.scanCursor,
        })
      ).value.status,
    ).toBe("reset");
    const recoveredMidScan = await settle(
      world,
      { filters: { ...newFilters(), lot: "added-midscan" }, pageSize: 20 },
      [],
    );
    expect(recoveredMidScan.status).toBe("ready");
    expect(recoveredMidScan.page).toHaveLength(1);

    // Restore rank 0 back to Lot-Match for surplus tests.
    await world.t.run(async (ctx) => {
      const top = await ctx.db
        .query("finishedGoodsPallets")
        .withIndex("by_orgId_warehouseId_updatedAt", (q) =>
          q.eq("orgId", world.orgA).eq("warehouseId", world.warehouses.alphaA),
        )
        .order("desc")
        .first();
      await ctx.db.patch(top!._id, { lot: "Lot-Match" });
    });

    // 2. Capture page 1 with 25 surplus matches (ranks 20..44).
    const page1 = await settle(
      world,
      { filters: lotFilters, pageSize: 20 },
      [],
    );
    expect(page1.status).toBe("ready");
    expect(page1.isDone).toBe(false);
    const surplusIds = (
      JSON.parse(page1.continueCursor) as { ids: Id<"finishedGoodsPallets">[] }
    ).ids;
    expect(surplusIds).toHaveLength(25);

    // 3. Unrelated readiness generation bump + non-filter pallet/product update keeps page 2 valid with fresh values.
    await world.t.run(async (ctx) => {
      const readiness = await ctx.db
        .query("finishedGoodsSummaryReadiness")
        .first();
      if (readiness) {
        await ctx.db.patch(readiness._id, {
          generation: (readiness.generation ?? 0) + 1,
        });
      }
      await ctx.db.patch(surplusIds[0]!, { quantity: 77 });
      await ctx.db.patch(productIds[0]!, { name: "Renamed Live Product" });
    });
    const page2Updated = await settle(
      world,
      { filters: lotFilters, pageSize: 20, cursor: page1.continueCursor },
      [],
    );
    expect(page2Updated.status).toBe("ready");
    expect(page2Updated.page).toHaveLength(20);
    expect(page2Updated.page[0]).toMatchObject({
      _id: surplusIds[0],
      quantity: 77,
      productName: "Renamed Live Product",
    });

    // 4. Changing a surplus pallet's lot so it no longer matches resets page 2 cleanly.
    await world.t.run((ctx) =>
      ctx.db.patch(surplusIds[1]!, { lot: "No-Longer-Match" }),
    );
    expect(
      (
        await request(world, {
          filters: lotFilters,
          pageSize: 20,
          cursor: page1.continueCursor,
        })
      ).value.status,
    ).toBe("reset");

    // 5. Retiring a surplus pallet resets cleanly.
    const afterLotChange = await settle(
      world,
      { filters: lotFilters, pageSize: 20 },
      [],
    );
    const nextSurplus = (
      JSON.parse(afterLotChange.continueCursor) as {
        ids: Id<"finishedGoodsPallets">[];
      }
    ).ids;
    await world.t.run((ctx) =>
      ctx.db.patch(nextSurplus[0]!, { retiredAt: 999 }),
    );
    expect(
      (
        await request(world, {
          filters: lotFilters,
          pageSize: 20,
          cursor: afterLotChange.continueCursor,
        })
      ).value.status,
    ).toBe("reset");

    // 6. Deleting a surplus pallet resets cleanly.
    const afterRetire = await settle(
      world,
      { filters: lotFilters, pageSize: 20 },
      [],
    );
    const deleteSurplus = (
      JSON.parse(afterRetire.continueCursor) as {
        ids: Id<"finishedGoodsPallets">[];
      }
    ).ids;
    await world.t.run((ctx) => ctx.db.delete(deleteSurplus[0]!));
    expect(
      (
        await request(world, {
          filters: lotFilters,
          pageSize: 20,
          cursor: afterRetire.continueCursor,
        })
      ).value.status,
    ).toBe("reset");
  });

  it("bounds reads for large pallet and product documents in the lot fixture", async () => {
    // 60 pallets * ~12 KiB (~720 KiB total > 512 KiB maximumBytesRead) with large product docs.
    const largePad = "L".repeat(12_000);
    const largeProductName = `Heavy ${"P".repeat(12_000)}`;
    const { world, palletIds } = await seed([
      {
        name: largeProductName,
        units: Array.from({ length: 60 }, (_, i) => ({
          code: `BIG-${String(i).padStart(2, "0")}`,
          lot: i % 3 === 0 ? `HEAVY-HIT-${largePad}` : `HEAVY-MISS-${largePad}`,
          updatedAt: 200 - i,
        })),
      },
    ]);
    await insertActiveMove(world, palletIds[0]!, "RESERVED");

    const expected = await referenceLotOrder(world, "heavy-hit");
    expect(expected).toHaveLength(20);

    const traversal = await traverseLot(world, "heavy-hit", 20);
    expect(traversal.rows.map((r) => r._id)).toEqual(expected);
    expect(traversal.rows[0]?.productName).toBe(largeProductName);
    expect(traversal.rows[0]?.moveStatus).toBe("RESERVED");
    expect(traversal.log.every((r) => r.paginate <= 1)).toBe(true);
    // Every request stays comfortably under Convex's 16 MiB transaction read limit.
    expect(traversal.log.every((r) => r.bytes < 4 * 1024 * 1024)).toBe(true);
  }, 30_000);
});
