import {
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
import { WIDGETS, type WidgetKey } from "./registry";

const SCAN_RECORDS = "finishedGoods.scanRecords.read";
const BUILDINGS = "masterData.storageLayout.read";
const DUE =
  "A pallet job is due from the day it is added until all of it has left.";
const LEFT_OUT =
  "Pallet jobs are left out: one job can stand in several places.";

const lateBy = {
  customers: [
    { customerId: "a", name: "Siam Steel", late: 2, open: 9 },
    { customerId: null, name: null, late: 5, open: 7 },
  ],
  others: { customers: 0, jobs: 0 },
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

it("tells who is late out of everything not sent yet", async () => {
  await render("lateByCustomer");
  expect(
    screen
      .getAllByRole("listitem")
      .map((bar) => bar.getAttribute("aria-label")),
  ).toEqual([
    "No customer: 5 late jobs of 7 not sent yet",
    "Siam Steel: 2 late jobs of 9 not sent yet",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Table" }));
  expect(
    screen.getByRole("columnheader", { name: "Not sent yet" }),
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
      others: { customers: 2, jobs: 5 },
      capped: true,
    });
  await render("lateByCustomer");
  fireEvent.click(screen.getByRole("button", { name: /^See all/ }));
  expect(
    within(screen.getByRole("dialog")).getByText(
      "2 other customers: 5 jobs not sent yet · More pallet jobs than one read can count",
    ),
  ).toBeVisible();
});

const COUNTING = (Object.keys(WIDGETS) as WidgetKey[]).filter(
  (key) => "palletJobs" in WIDGETS[key],
);
it("marks every card that counts late or due jobs", () => {
  expect(COUNTING).toEqual([
    "doNow",
    "lateTile",
    "soonTile",
    "howLate",
    "lateList",
    "shipSoon",
    "lateByCustomer",
  ]);
});

it.each(COUNTING)("%s says when a job on pallets is due", async (key) => {
  await render(key);
  about();
  expect(screen.getByText(DUE)).toBeVisible();
  expect(screen.queryByText("Tickets only")).toBeNull();
  cleanup();
  // A building or a storage type leaves them out, and the card says that.
  for (const filters of [
    { ...NO_FILTERS, buildingIds: ["building-a"] },
    { ...NO_FILTERS, storageFormats: ["BOX" as const] },
  ]) {
    await render(key, { filters });
    expect(screen.getByText("Tickets only")).toBeVisible();
    about();
    expect(screen.getByText(LEFT_OUT)).toBeVisible();
    expect(screen.queryByText(DUE)).toBeNull();
    cleanup();
  }
  // Without jobs on pallets no card speaks of them.
  await render(key, {
    hasPalletJobs: false,
    filters: { ...NO_FILTERS, buildingIds: ["building-a"] },
  });
  about();
  expect(screen.queryByText(/pallet job/i)).toBeNull();
  expect(screen.queryByText("Tickets only")).toBeNull();
});
