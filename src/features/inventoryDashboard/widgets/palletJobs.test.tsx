import {
  laterVisit,
  server,
  NOW,
  READ,
  TODAY,
  count,
  job,
  palletJob,
} from "@tests/fixtures/inventory-ui";
import {
  dashboardContext,
  renderWidget,
} from "@tests/fixtures/inventory-widgets";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { jobScanRecordSearchPath } from "@/lib/navigation";
import { palletJobPath } from "@/lib/storageMapPaths";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../../convex/model/dashboard/settings";
import type { DashboardContext } from "../dashboardApi";
import { NO_FILTERS } from "../dashboardState";
import { WIDGET_COMPONENTS } from "./components";
import { WIDGETS, type WidgetDefinition, type WidgetKey } from "./registry";

const SCAN_RECORDS = "finishedGoods.scanRecords.read";
const BUILDINGS = "masterData.storageLayout.read";
const NOTES = {
  due: "A pallet job is due from the day it is added until all of it has left.",
  stock: "A pallet job is in stock while one of its pallets is here.",
  shipped:
    "A pallet job comes in with its first pallet and ships when the last one leaves.",
};
const LEFT_OUT = "This building or storage type leaves pallet jobs out.";
const NOT_ALL =
  "Too many pallet jobs to count them all: late ones are counted first.";

const lateBy = {
  customers: [
    { customerId: "a", name: "Siam Steel", late: 5, open: 9 },
    { customerId: null, name: null, late: 2, open: 7 },
  ],
  others: { customers: 0, late: 0 },
  capped: false,
};
const byCustomer = (more: Partial<typeof lateBy> = {}) => ({
  ok: true,
  total: 0,
  longerThanUsual: 2,
  customers: [],
  others: { customers: 0, jobs: 0 },
  lateBy: { ...lateBy, ...more },
});

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.answers = {
    "dashboard/alerts:summary": () => ({
      ok: true,
      today: TODAY,
      settings: DEFAULT_DASHBOARD_SETTINGS,
      late: { ...count(3), veryLate: 1, mostDaysLate: 12 },
      dueSoon: count(0),
      oldStock: count(0),
      unreadableDates: count(0),
      noDeliveryDate: count(0),
      notRead: count(0),
      fullZones: { count: 0, codes: [], occupancyReady: true, capped: false },
    }),
    "dashboard/delivery:late": () => ({
      ok: true,
      items: [
        job("1", { daysLate: 12 }),
        palletJob("half"),
        palletJob("new", { pallets: { left: 0, due: 1, all: 1 } }),
      ],
      isDone: true,
      continueCursor: "",
    }),
    "dashboard/delivery:soon": () => ({
      ok: true,
      soonDays: 3,
      capped: false,
      count: 0,
      days: [],
    }),
    "dashboard/stock:byCustomer": () => byCustomer(),
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const render = (
  key: WidgetKey,
  {
    grants = [READ],
    ...more
  }: Partial<DashboardContext> & { grants?: readonly string[] } = {},
) =>
  renderWidget(key, WIDGET_COMPONENTS[key], {
    ctx: { ...dashboardContext(), hasPalletJobs: true, ...more },
    grants,
  });
const about = () => {
  const button = screen.queryByRole("button", { name: /^About / });
  if (button) fireEvent.click(button);
};

it("says how much of a job on pallets still has to leave, and opens it on the jobs page", async () => {
  await render("lateList", { grants: [READ, SCAN_RECORDS, BUILDINGS] });
  const links = screen.getAllByRole("link");
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    jobScanRecordSearchPath("warehouse-a", "FO-1"),
    palletJobPath("half", "warehouse-a"),
    palletJobPath("new", "warehouse-a"),
  ]);
  expect(palletJobPath("half", "warehouse-a")).toBe(
    "/storage-map/jobs?warehouseId=warehouse-a&job=half",
  );
  expect(links[1]).toHaveAccessibleName(
    "PJ-half · Siam Steel 10 days late Print box · Due 2 Dec · 2 still due · 3 of 5 pallets left",
  );
  // Nothing of it left yet.
  expect(links[2]).toHaveAccessibleName(/ · 1 pallet still due$/);
});

it("opens a kind only for who may read it", async () => {
  await render("lateList", { grants: [READ, SCAN_RECORDS] });
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByText("PJ-half")).toBeVisible();
  cleanup();
  await render("lateList", { grants: [READ, BUILDINGS] });
  expect(screen.getAllByRole("link")).toHaveLength(2);
  expect(screen.getByText("FO-1")).toBeVisible();
});

it("tells who is late out of everything not delivered yet", async () => {
  await render("lateByCustomer");
  expect(
    screen
      .getAllByRole("listitem")
      .map((bar) => bar.getAttribute("aria-label")),
  ).toEqual([
    "Siam Steel: 5 late jobs of 9 not delivered yet",
    "No customer: 2 late jobs of 7 not delivered yet",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Table" }));
  expect(
    screen.getByRole("columnheader", { name: "Not delivered yet" }),
  ).toBeVisible();
});

it("says what the figures per customer leave out", async () => {
  server.answers["dashboard/stock:byCustomer"] = () =>
    byCustomer({
      customers: Array.from({ length: 6 }, (_, n) => ({
        customerId: String(n),
        name: `Buyer ${n}`,
        late: 9 - n,
        open: 20,
      })),
      others: { customers: 2, late: 5 },
      capped: true,
    });
  await render("lateByCustomer");
  const note = `2 other customers: 5 late jobs · ${NOT_ALL}`;
  // On the card, and again under every row in the sheet.
  expect(screen.getByText(note)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /^See all/ }));
  expect(within(screen.getByRole("dialog")).getByText(note)).toBeVisible();
});

it("says on the card itself what a short list leaves out, also when nothing is late", async () => {
  server.answers["dashboard/stock:byCustomer"] = () =>
    byCustomer({ capped: true });
  await render("lateByCustomer");
  expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText(NOT_ALL)).toBeVisible();
  cleanup();

  server.answers["dashboard/stock:byCustomer"] = () =>
    byCustomer({ customers: [], capped: true });
  laterVisit();
  await render("lateByCustomer");
  expect(screen.getByText("Nothing late.")).toBeVisible();
  expect(screen.getByText(NOT_ALL)).toBeVisible();
  cleanup();

  // Everything was counted: nothing to add.
  server.answers["dashboard/stock:byCustomer"] = () =>
    byCustomer({ customers: [] });
  laterVisit();
  await render("lateByCustomer");
  expect(screen.getByText("Nothing late.")).toBeVisible();
  expect(screen.queryByText(NOT_ALL)).toBeNull();
});

it("works with a server from before jobs on pallets, which leaves the new fields out", async () => {
  const customer = (customerId: string, jobs: number, late: number) => ({
    customerId,
    name: `Buyer ${customerId}`,
    jobs,
    late,
    oldStock: 0,
    oldestDays: 1,
    medianDaysInStock: 1,
    longerThanUsual: 0,
  });
  server.answers["dashboard/stock:byCustomer"] = () => ({
    ok: true,
    total: 12,
    longerThanUsual: 0,
    customers: [customer("a", 6, 1), customer("b", 4, 0), customer("c", 2, 2)],
    others: { customers: 0, jobs: 0 },
  });
  await render("lateByCustomer");
  expect(
    screen
      .getAllByRole("listitem")
      .map((bar) => bar.getAttribute("aria-label")),
  ).toEqual([
    "Buyer c: 2 late jobs of 2 not delivered yet",
    "Buyer a: 1 late job of 6 not delivered yet",
  ]);
  cleanup();

  const { kind: _kind, ...sheet } = job("1");
  server.answers["dashboard/delivery:late"] = () => ({
    ok: true,
    items: [sheet],
    isDone: true,
    continueCursor: "",
  });
  await render("lateList", { grants: [READ, SCAN_RECORDS, BUILDINGS] });
  expect(screen.getByRole("link")).toHaveAttribute(
    "href",
    jobScanRecordSearchPath("warehouse-a", "FO-1"),
  );
});

const COUNTING = (Object.keys(WIDGETS) as WidgetKey[]).flatMap((key) => {
  const definition: WidgetDefinition = WIDGETS[key];
  return definition.palletJobs ? [[key, definition.palletJobs] as const] : [];
});
const keysOf = (kind: string) =>
  COUNTING.flatMap(([key, counted]) => (counted === kind ? [key] : []));

it("marks every card that counts jobs by what it counts of a job on pallets", () => {
  expect(keysOf("due")).toEqual([
    "doNow",
    "lateTile",
    "soonTile",
    "howLate",
    "lateList",
    "shipSoon",
    "lateByCustomer",
  ]);
  expect(keysOf("stock")).toEqual([
    "longerThanUsual",
    "jobsInStock",
    "oldStock",
    "stockAge",
    "byCustomer",
    "oldStockShare",
  ]);
  expect(keysOf("shipped")).toEqual([
    "onTime",
    "daysInStock",
    "deliveryPerformance",
    "flow",
    "daysInStockByCustomer",
  ]);
});

it.each(COUNTING)(
  "%s says how it counts a job on pallets",
  async (key, kind) => {
    const note = NOTES[kind];
    await render(key);
    about();
    expect(screen.getByText(note)).toBeVisible();
    expect(screen.queryByText("Tickets only")).toBeNull();
    cleanup();
    // A building or a storage type leaves them out, and the card says that. The
    // daily history has neither: it shows the whole warehouse then, all of it.
    const applies = (WIDGETS[key].filters as readonly string[]).includes(
      "buildingIds",
    );
    for (const filters of [
      { ...NO_FILTERS, buildingIds: ["building-a"] },
      { ...NO_FILTERS, storageFormats: ["BOX" as const, "OTHER" as const] },
    ]) {
      await render(key, { filters });
      expect(screen.queryAllByText("Tickets only")).toHaveLength(
        applies ? 1 : 0,
      );
      about();
      expect(screen.queryAllByText(LEFT_OUT)).toHaveLength(applies ? 1 : 0);
      expect(screen.queryAllByText(note)).toHaveLength(applies ? 0 : 1);
      cleanup();
    }
    // They stand on pallets, so that storage type keeps them in.
    await render(key, {
      filters: { ...NO_FILTERS, storageFormats: ["PALLET", "BOX"] },
    });
    expect(screen.queryByText("Tickets only")).toBeNull();
    about();
    expect(screen.getByText(note)).toBeVisible();
    cleanup();
    // Without jobs on pallets no card speaks of them.
    await render(key, {
      hasPalletJobs: false,
      filters: { ...NO_FILTERS, buildingIds: ["building-a"] },
    });
    about();
    expect(screen.queryByText(/pallet job/i)).toBeNull();
    expect(screen.queryByText("Tickets only")).toBeNull();
  },
);

it.each([
  "lateTile",
  "soonTile",
  "howLate",
  "doNow",
  "lateByCustomer",
] as const)(
  "%s calls a job late or due while it is not delivered, not while it is in stock",
  async (key) => {
    await render(key);
    about();
    const text = screen.getByRole("dialog").textContent;
    expect(text).toContain("not delivered yet");
    expect(text).not.toMatch(/still in stock/i);
  },
);

it("lists the oldest stock of both kinds: where a sheet is, and how many pallets of a job are here", async () => {
  const old = { daysInStock: 120, customerName: "Siam Steel" };
  server.answers["dashboard/stock:aging"] = () => ({
    ok: true,
    total: 3,
    oldStock: 3,
    oldStockDays: 90,
    buckets: [],
    oldest: [
      palletJob("half", { ...old, palletsHere: 2 }),
      palletJob("one", { ...old, palletsHere: 1 }),
      job("1", { ...old, palletsHere: null }),
    ],
  });
  await render("oldStock");
  const rows = screen.getAllByRole("listitem").map((row) => row.textContent);
  expect(rows[0]).toMatch(/^PJ-half · Siam Steel.*Print box · 2 pallets here$/);
  expect(rows[1]).toMatch(/ · 1 pallet here$/);
  expect(rows[2]).toMatch(/^FO-1 /);
  expect(rows[2]).not.toContain("pallet");
});
