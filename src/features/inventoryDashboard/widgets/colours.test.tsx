import { server, NOW, TODAY, count, zone } from "@tests/fixtures/inventory-ui";
import { renderWidget } from "@tests/fixtures/inventory-widgets";
import { zeroCounts } from "@tests/fixtures/dashboard-counts";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../../convex/model/dashboard/settings";
import { WIDGET_COMPONENTS } from "./components";
import type { WidgetKey } from "./registry";

// Colour jobs on the dashboard (docs/design/colors.md): space on the
// occupancy scale, one data blue, teal for a second line, the ramp only for
// ordered buckets, and the light selected look.

const zones = (pcts: readonly number[]) => ({
  ok: true,
  period: { from: "2026-12-01", to: TODAY },
  zoneFullPct: 95,
  occupancyReady: true,
  historyStartedOn: "2026-11-01",
  historyCapped: false,
  unappliedFilters: [],
  hasPlacements: true,
  buildings: [],
  floors: [],
  zones: pcts.map((pct, index) => zone(`Z${index + 1}`, pct)),
});

const day = (
  date: string,
  extra: Partial<typeof zeroCounts & { oldStockJobs: number }>,
) => ({
  date,
  ...zeroCounts,
  stockJobs: 8,
  oldStockJobs: 2,
  ...extra,
});
const stats = () => ({
  ok: true,
  historyStartedOn: "2026-10-01",
  stockStartedOn: "2026-10-01",
  period: { from: "2026-12-01", to: TODAY, ongoing: true, days: 12 },
  prev: { from: "2026-11-01", to: "2026-11-12" },
  palletCounts: true,
  unappliedFilters: [],
  totals: {
    ...zeroCounts,
    jobsIn: 5,
    jobsShipped: 4,
    stockJobs: 16,
    oldStockJobs: 6,
  },
  prevTotals: { ...zeroCounts },
  days: [
    day("2026-12-05", { jobsIn: 2, jobsShipped: 1 }),
    day("2026-12-06", { jobsIn: 3, jobsShipped: 3, oldStockJobs: 4 }),
  ],
});

const customer = (n: number, jobs: number) => ({
  customerId: `customer-${n}`,
  name: `Customer ${n}`,
  jobs,
  late: 0,
  oldStock: 0,
  oldestDays: 40,
  medianDaysInStock: 10,
  longerThanUsual: 0,
});

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.answers = {
    "dashboard/space:zones": () => zones([100, 96, 95, 94, 88, 84, 60]),
    "dashboard/stats:range": () => stats(),
    "dashboard/stock:byCustomer": () => ({
      ok: true,
      total: 100,
      longerThanUsual: 0,
      // From far apart to close: a graded list would shade these differently.
      customers: [customer(1, 90), customer(2, 40), customer(3, 5)],
      others: { customers: 0, jobs: 0 },
    }),
    "dashboard/alerts:summary": () => ({
      ok: true,
      today: TODAY,
      settings: DEFAULT_DASHBOARD_SETTINGS,
      late: { count: 9, capped: false, veryLate: 4, mostDaysLate: 20 },
      dueSoon: count(0),
      oldStock: count(0),
      unreadableDates: count(0),
      noDeliveryDate: count(0),
      notRead: count(0),
      fullZones: { count: 0, codes: [], occupancyReady: true, capped: false },
    }),
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const render = (key: WidgetKey) => renderWidget(key, WIDGET_COMPONENTS[key]);
const region = (name: string) => screen.getByRole("region", { name });
/** Each bar's fill token, in list order. */
const fills = (root: HTMLElement) =>
  within(root)
    .getAllByRole("listitem")
    .map(
      (item) =>
        item.children[1]?.firstElementChild?.className.match(
          /\bbg-(?:data|ramp|occupancy)-[\w-]+/,
        )?.[0],
    );

describe("dashboard colours", () => {
  it("draws the fullest zones on the map's scale, in the card and its sheet", async () => {
    await render("zoneList");
    const card = region("Fullest zones");
    // 100, 96 and 95 % are full (red); 94 and 88 % nearly full (amber).
    expect(fills(card)).toEqual([
      "bg-occupancy-4",
      "bg-occupancy-4",
      "bg-occupancy-4",
      "bg-occupancy-3",
      "bg-occupancy-3",
    ]);
    fireEvent.click(within(card).getByRole("button", { name: /^See all/ }));
    const sheet = screen.getByRole("dialog", { name: "Fullest zones" });
    // Under 85 %, nothing to flag: the neutral data mark.
    expect(fills(sheet).slice(-3)).toEqual([
      "bg-occupancy-3",
      "bg-data-neutral",
      "bg-data-neutral",
    ]);
  });

  it("fills every bar of a ranked list with the one data blue", async () => {
    await render("byCustomer");
    expect(fills(region("Who has the most jobs"))).toEqual([
      "bg-data-1",
      "bg-data-1",
      "bg-data-1",
    ]);
  });

  it("shades days late on the ramp: ordered buckets", async () => {
    await render("howLate");
    expect(fills(region("How late?"))).toEqual(["bg-ramp-2", "bg-ramp-4"]);
  });

  it("draws two lines and their keys in data-1 and teal data-2", async () => {
    await render("flow");
    const card = region("Jobs in vs shipped");
    const chart = within(card).getByRole("img", { name: /^Line chart/ });
    expect(
      [...chart.querySelectorAll("polyline")].map((line) =>
        line.getAttribute("class"),
      ),
    ).toEqual(["stroke-data-1", "stroke-data-2"]);
    expect(
      [...chart.querySelectorAll("circle")].map((dot) =>
        dot.getAttribute("class"),
      ),
    ).toEqual(["fill-data-1 stroke-surface", "fill-data-2 stroke-surface"]);
    const keys = within(card)
      .getAllByRole("listitem")
      .map((item) => [
        item.textContent,
        item.querySelector("[aria-hidden]")?.className.match(/bg-data-\d/)?.[0],
      ]);
    expect(keys).toEqual([
      ["Scanned in", "bg-data-1"],
      ["Shipped", "bg-data-2"],
    ]);
  });

  it("draws a single line in data-1", async () => {
    await render("oldStockShare");
    const chart = within(region("Old stock share over time")).getByRole("img", {
      name: /^Line chart/,
    });
    expect(
      [...chart.querySelectorAll("polyline")].map((line) =>
        line.getAttribute("class"),
      ),
    ).toEqual(["stroke-data-1"]);
  });

  it("marks the shown view with the light selected look, not solid accent", async () => {
    await render("flow");
    const card = region("Jobs in vs shipped");
    const chart = within(card).getByRole("button", { name: "Chart" });
    const table = within(card).getByRole("button", { name: "Table" });
    expect(chart).toHaveAttribute("aria-pressed", "true");
    expect(chart).toHaveClass("border-link", "bg-selected", "text-link");
    expect(chart).not.toHaveClass("bg-accent", "text-accent-contrast");
    expect(table).toHaveAttribute("aria-pressed", "false");
    expect(table).toHaveClass("border-border", "bg-surface", "text-text");
    // Forced colours replace fills and edges: an outline marks the selected one.
    expect(chart).toHaveClass("forced-colors:outline-2");
    expect(table).not.toHaveClass("forced-colors:outline-2");
    fireEvent.click(table);
    expect(table).toHaveAttribute("aria-pressed", "true");
    expect(table).toHaveClass("border-link", "bg-selected", "text-link");
    expect(chart).toHaveAttribute("aria-pressed", "false");
  });
});
