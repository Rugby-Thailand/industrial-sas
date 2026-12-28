/**
 * Everything that reads old paper sheets: a sheet that became a pallet is in
 * none of it, the job is there once, and undo puts the sheet back in all of it
 * exactly as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as activity from "../../convex/customers/activity";
import * as due from "../../convex/customers/due";
import * as linking from "../../convex/customers/linking";
import * as workspace from "../../convex/customers/workspace";
import * as alerts from "../../convex/dashboard/alerts";
import * as delivery from "../../convex/dashboard/delivery";
import * as quality from "../../convex/dashboard/quality";
import * as space from "../../convex/dashboard/space";
import * as spaceInsights from "../../convex/dashboard/spaceInsights";
import * as stats from "../../convex/dashboard/stats";
import * as stock from "../../convex/dashboard/stock";
import * as dailyHistorySweep from "../../convex/finishedGoods/dailyHistorySweep";
import * as jobRequirements from "../../convex/finishedGoods/jobRequirements";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as floor from "../../convex/stock/floor";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as plans from "../../convex/storageLayouts/plans";
import {
  LEAVES,
  oldSheetsWorld,
  onSheet,
  thaiDay,
  type OldSheetsWorld,
} from "../fixtures/old-sheets";
import {
  call,
  expectAllowed,
  expectWritten,
  type PlaceCode,
} from "../fixtures/stock-world";

type SheetId = Id<"finishedGoodsJobScans">;

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

/** Three sheets of FO-1, and one of FO-2 that nothing may happen to. */
async function readersWorld(leavesOn = LEAVES) {
  const world = await oldSheetsWorld();
  const day = { deliveryDate: onSheet(leavesOn) };
  const ids = [
    await world.sheet({ ...day, at: "A01", days: 40 }),
    await world.sheet({ ...day, at: "A02", days: 11 }),
    await world.sheet({ ...day, at: "B01", days: 2 }),
  ];
  const other = await world.sheet({
    ...{ ...day, number: "FO-2", at: "A01", days: 5 },
  });
  // A name that nobody linked to a customer yet.
  const unknown = await world.sheet({
    ...{ ...day, at: "SH1", days: 4, customer: "Siam Prnt" },
  });
  return { ...world, ids: [...ids, unknown], other };
}
type ReadersWorld = Awaited<ReturnType<typeof readersWorld>>;

const PLACES: readonly PlaceCode[] = ["A01", "A02", "SH1", "B01"];
const FILTERS = ["ALL", "MAPPED", "UNMAPPED", "SHIPPED"] as const;

/** What every reader answers now. */
async function readAll(w: ReadersWorld) {
  const { warehouseId, customerId } = w;
  const today = thaiDay(0);
  const read = async (fn: unknown, args: object = {}) =>
    expectAllowed({
      ok: true,
      value: ((await call(w.world, fn, args)) as { ok: true; value: unknown })
        .value,
    }) as unknown;
  const live = { warehouseId, today };
  const period = {
    ...live,
    period: { mode: "custom", from: thaiDay(-29), to: today },
  };
  const theirs = { ...live, filters: { customerIds: [customerId] } };
  const answers: Record<string, unknown> = {
    "dashboard: per day": await read(stats.range, period),
    "dashboard: per day of a customer": await read(stats.range, {
      ...period,
      filters: { customerIds: [customerId] },
    }),
    "dashboard: per customer": await read(stats.byCustomer, period),
    "dashboard: age": await read(stock.aging, live),
    "dashboard: stock per customer": await read(stock.byCustomer, live),
    "dashboard: customers": await read(stock.customers, live),
    "dashboard: late": await read(delivery.late, live),
    "dashboard: soon": await read(delivery.soon, live),
    "dashboard: soon of a customer": await read(delivery.soon, theirs),
    "dashboard: fit": await read(spaceInsights.fit, live),
    "dashboard: zones": await read(space.zones, period),
    "dashboard: zone history": await read(spaceInsights.history, live),
    "dashboard: alerts": await read(alerts.summary, live),
    "dashboard: quality": await read(quality.summary, live),
    "customers: latest": await read(linking.listCustomerActivitySummaries, {
      customerIds: [customerId],
    }),
    "customers: to review": await read(linking.reviewSummary),
    "customers: unknown names": await read(linking.listUnresolvedNames),
    "customer: page": await read(workspace.getCustomerWorkspace, {
      ...{ customerId, includeOverview: true },
      ...{ includePendingReview: true, includeLinkedJobsCount: true },
    }),
    "customer: jobs": await read(workspace.listCustomerWorkspaceJobs, {
      customerId,
    }),
    "customer: activity": await read(activity.getCustomerActivity, {
      customerId,
    }),
    "customer: work": await read(due.getCustomerWork, { customerId, today }),
    "customers: due": await read(due.listDueCustomers, { today }),
    "requirements of the sheets": await read(jobRequirements.forJobs, {
      warehouseId,
      jobScanIds: [...w.ids, w.other],
    }),
    "storage layouts": await read(plans.list, { warehouseId }),
  };
  for (const zone of PLACES)
    answers[`dashboard: zone ${zone}`] = await read(spaceInsights.zone, {
      ...live,
      zoneId: w.places[zone].zoneId,
    });
  for (const place of PLACES)
    answers[`map: place ${place}`] = await read(handling.place, {
      warehouseId,
      locationId: w.places[place].id,
    });
  for (const filter of FILTERS)
    answers[`list: ${filter}`] = await read(jobScans.listJobScans, {
      warehouseId,
      filter,
    });
  for (const search of ["FO-1", "Film", "Siam", "A02"])
    answers[`search: ${search}`] = await read(jobScans.listJobScans, {
      ...{ warehouseId, filter: "ALL", search },
    });
  answers["search: a whole number"] = await read(jobScans.listJobScans, {
    ...{ warehouseId, filter: "ALL", search: "FO-1", exactCode: true },
  });
  for (const [name, more] of Object.entries({
    "of a customer": { customerId },
    due: { dueBy: thaiDay(7) },
    "at a place": { locationId: w.places.A02.id },
  }))
    answers[`list: ${name}`] = await read(jobScans.listJobScans, {
      ...{ warehouseId, filter: "ALL", ...more },
    });
  answers["scan: the number"] = await read(floor.seen, {
    warehouseId,
    code: "FO-1",
  });
  return answers;
}

/** Without what only says that a row was written again. */
const WRITTEN = new Set(["version", "updatedAt", "updatedByUserId"]);
const plain = (answers: unknown) =>
  JSON.parse(
    JSON.stringify(answers, (key, value: unknown) =>
      WRITTEN.has(key) ||
      // "They have or had a job on pallets" stays true after a job that was
      // taken back, as for each job that was cancelled.
      (key === "palletJobs" && typeof value === "boolean")
        ? undefined
        : value,
    ),
  ) as Record<string, unknown>;

/** What is counted once and kept: days, zones, customers, words. */
async function kept(w: OldSheetsWorld) {
  // A row that is nothing any more is deleted, and comes back as a new one.
  const rows = async (table: Parameters<OldSheetsWorld["rows"]>[0]) =>
    (await w.rows(table))
      .map((row) =>
        JSON.stringify(plain({ ...row, _id: undefined, _creationTime: 0 })),
      )
      .sort();
  return {
    days: await rows("finishedGoodsDailyStats"),
    zones: await rows("storageZoneOccupancy"),
    zoneEntries: await rows("storageZoneOccupancyEntries"),
    zoneDays: await rows("storageZoneDailyOccupancy"),
    zoneMonths: await rows("storageZoneMonthlyOccupancy"),
    customers: await rows("customerWarehouseActivity"),
    search: await rows("finishedGoodsJobScanSearchRows"),
    words: await rows("finishedGoodsJobScanTerms"),
    wordParts: await rows("finishedGoodsJobScanTermGrams"),
    parts: await rows("finishedGoodsJobScanGrams"),
  };
}

async function convertAll(w: ReadersWorld) {
  const { sheets } = (await w.seen())!;
  const answer = await w.convert("FO-1", {
    deliveryOn: sheets[0]!.deliveryOn,
  });
  expectWritten(answer);
  return expectAllowed(answer) as unknown as {
    documentId: Id<"stockPackJobs">;
    historyId: Id<"stockHistory">;
    palletIds: Id<"finishedGoodsPallets">[];
  };
}

/** The figures people look at, short enough to compare. */
async function figures(w: ReadersWorld) {
  const answers = await readAll(w);
  const at = <T>(name: string) => answers[name] as T;
  type Late = {
    items: { factoryOrder: string; deliveryOn: string; quantity: number }[];
  };
  const listed = (name: string) => at<{ items: object[] }>(name).items.length;
  const zone = (place: PlaceCode) =>
    at<{ tickets?: { items: object[] } }>(`map: place ${place}`).tickets?.items
      .length;
  return {
    late: at<Late>("dashboard: late")
      .items.map((job) => [job.factoryOrder, job.deliveryOn, job.quantity])
      .sort(),
    listed: Object.fromEntries(
      FILTERS.map((filter) => [filter, listed(`list: ${filter}`)]),
    ),
    found: listed("search: a whole number"),
    tickets: Object.fromEntries(PLACES.map((code) => [code, zone(code)])),
    scanned: at<object>("scan: the number"),
  };
}

describe("a sheet that became a pallet", () => {
  it("is in no list, search, total or page, and undo puts it back everywhere", async () => {
    const w = await readersWorld();
    const before = await readAll(w);
    const keptBefore = await kept(w);
    const seenIn = (answers: Record<string, unknown>, id: SheetId) =>
      Object.keys(answers).filter((name) =>
        JSON.stringify(answers[name]).includes(id),
      );
    // So the test really looks where the sheets are.
    expect(seenIn(before, w.ids[0]!)).toMatchInlineSnapshot(`
      [
        "dashboard: age",
        "customer: jobs",
        "requirements of the sheets",
        "dashboard: zone A01",
        "map: place A01",
        "list: ALL",
        "list: MAPPED",
        "search: FO-1",
        "search: Film",
        "search: Siam",
        "search: a whole number",
        "list: of a customer",
        "list: due",
      ]
    `);

    const { historyId } = await convertAll(w);
    const after = await readAll(w);
    for (const id of w.ids) expect(seenIn(after, id)).toEqual([]);
    // The other job is still everywhere it was, and is now the latest sheet.
    expect(seenIn(after, w.other)).toEqual(
      expect.arrayContaining(seenIn(before, w.other)),
    );

    vi.setSystemTime(Date.now() + 60_000);
    expectWritten(await w.ask(history.undo, { historyId }));
    expect(plain(await readAll(w))).toEqual(plain(before));
    expect(await kept(w)).toEqual(keptBefore);
  });

  it("leaves its job on the lists once, with the same day and pieces", async () => {
    const day = thaiDay(-4);
    const w = await readersWorld(day);
    const job = (number: string) => [number, day, 3_000];
    const scanned = { kind: "sheet", number: "FO-1" };
    const before = await figures(w);
    expect(before).toEqual({
      late: ["FO-1", "FO-1", "FO-1", "FO-1", "FO-2"].map(job),
      listed: { ALL: 5, MAPPED: 5, UNMAPPED: 0, SHIPPED: 0 },
      found: 4,
      tickets: { A01: 2, A02: 1, SH1: 1, B01: 1 },
      scanned: { ...scanned, onPaper: true },
    });
    const { historyId } = await convertAll(w);
    expect(await figures(w)).toEqual({
      late: ["FO-1", "FO-2"].map(job),
      listed: { ALL: 1, MAPPED: 1, UNMAPPED: 0, SHIPPED: 0 },
      found: 0,
      tickets: { A01: 1, A02: 0, SH1: 0, B01: 0 },
      scanned: { ...scanned, onPaper: false },
    });
    vi.setSystemTime(Date.now() + 60_000);
    expectWritten(await w.ask(history.undo, { historyId }));
    expect(await figures(w)).toEqual(before);
  });

  it("is counted at midnight with its job, once", async () => {
    const counted = async (undone: boolean) => {
      const w = await readersWorld();
      const { historyId } = await convertAll(w);
      vi.setSystemTime(Date.now() + 60_000);
      if (undone) expectWritten(await w.ask(history.undo, { historyId }));
      // It hands over from the sheets to the jobs on pallets.
      let next: object | null = {
        warehouseId: w.warehouseId,
        businessDate: thaiDay(0),
      };
      while (next) {
        const args: object = next;
        next = null;
        const scheduler = {
          runAfter: (_ms: number, _fn: unknown, more: object) => {
            next = more;
          },
        };
        await w.world.t.run((ctx) =>
          (
            dailyHistorySweep.recordStock as unknown as {
              _handler(ctx: unknown, args: object): Promise<unknown>;
            }
          )._handler({ ...ctx, scheduler }, args),
        );
      }
      const rows = await w.rows("finishedGoodsDailyStock");
      return rows.find(({ customerId }) => !customerId)?.stockJobs;
    };
    // FO-2 on paper and FO-1 on pallets; after undo the four sheets of FO-1.
    expect(await counted(false)).toBe(2);
    expect(await counted(true)).toBe(5);
  });
});

describe("the area of a zone", () => {
  /** What stands in each zone, by its area. */
  const zones = async (w: ReadersWorld) =>
    (await w.rows("storageZoneOccupancy"))
      .filter(({ storedFootprintAreaSqMm }) => storedFootprintAreaSqMm > 0)
      .map(({ zoneId, held, storedFootprintAreaSqMm }) => ({
        place: PLACES.find((code) => w.places[code].zoneId === zoneId),
        held,
        area: storedFootprintAreaSqMm,
      }));

  it("does not change until a pallet is stored, and then counts it once", async () => {
    const w = await readersWorld();
    const before = await zones(w);
    const { historyId, palletIds } = await convertAll(w);
    // A sheet never took floor area, and its pallet waits in the building.
    expect(await zones(w)).toEqual(before);
    vi.setSystemTime(Date.now() + 60_000);
    expectWritten(await w.ask(history.undo, { historyId }));
    expect(await zones(w)).toEqual(before);

    vi.setSystemTime(Date.now() + 60_000);
    const again = await convertAll(w);
    expect(again.palletIds).toHaveLength(palletIds.length);
    // Somebody puts the sticker on where the old sheet hung.
    expectWritten(
      await w.ask(handling.putAway, {
        buildingId: w.buildingId,
        palletIds: [again.palletIds[0]],
        locationId: w.places.A01.id,
        how: "PLACE",
      }),
    );
    expect(await zones(w)).toEqual([
      ...before,
      { place: "A01", held: 1, area: 1_100_000 },
    ]);
  });
});
