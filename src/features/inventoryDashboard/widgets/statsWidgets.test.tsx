import {
  server,
  laterVisit,
  nativeBack,
  lastArgs,
  SIAM,
  EASTERN,
  GONE,
  TODAY,
  quality,
} from "@tests/fixtures/inventory-ui";
import {
  dashboardContext,
  renderWidget,
} from "@tests/fixtures/inventory-widgets";
import { zeroCounts } from "@tests/fixtures/dashboard-counts";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NO_FILTERS } from "../dashboardState";
import { DataQuality } from "./dataQuality";
import { defaultLayout } from "./registry";
import { DaysInStock, DeliveryPerformance, OnTime } from "./stats";
import {
  DaysInStockByCustomer,
  OldStockShare,
  PalletFlow,
  stockNights,
} from "./statsTrends";

const zero = { ...zeroCounts, stockJobs: 0, oldStockJobs: 0 };
const range = (extra: Record<string, unknown> = {}) => ({
  ok: true,
  // Before last month: the two months compare.
  historyStartedOn: "2026-10-01",
  stockStartedOn: "2026-10-15",
  period: { from: "2026-12-01", to: TODAY, ongoing: true, days: 12 },
  prev: { from: "2026-11-01", to: "2026-11-12" },
  palletCounts: true,
  unappliedFilters: [],
  totals: {
    ...zero,
    shippedOnTime: 3,
    shippedLate: 1,
    jobsShipped: 4,
    palletsIn: 3,
    palletsOut: 1,
    stockJobs: 16,
    oldStockJobs: 6,
  },
  prevTotals: { ...zero, stockJobs: 20, oldStockJobs: 4 },
  days: [
    {
      date: "2026-12-05",
      ...zero,
      palletsIn: 3,
      stockJobs: 8,
      oldStockJobs: 2,
    },
    {
      date: "2026-12-06",
      ...zero,
      palletsOut: 1,
      stockJobs: 8,
      oldStockJobs: 4,
    },
  ],
  ...extra,
});
beforeEach(() => {
  server.answers = {
    "dashboard/stats:range": () => range(),
    "dashboard/quality:summary": () => quality(),
    "dashboard/stats:byCustomer": () => ({
      ok: true,
      historyStartedOn: "2026-11-25",
      period: { from: "2026-12-01", to: TODAY },
      unappliedFilters: [],
      customers: [
        {
          customerId: GONE,
          name: null,
          ...zero,
          jobsShipped: 2,
          daysInStockSum: 20,
        },
        {
          customerId: SIAM,
          name: "Siam Steel",
          ...zero,
          jobsShipped: 3,
          daysInStockSum: 18,
        },
        {
          customerId: EASTERN,
          name: "Eastern Wire",
          ...zero,
          jobsShipped: 1,
          daysInStockSum: 2,
        },
      ],
      moreCustomers: 4,
    }),
  };
});
afterEach(() => cleanup());

describe("every stat says what it means", () => {
  it("puts the on-time definition and what it counted behind the ⓘ", async () => {
    await renderWidget("onTime", OnTime);
    const card = screen.getByRole("region", { name: "Shipped on time" });
    expect(within(card).getByText("75%")).toHaveClass("text-[26px]");
    fireEvent.click(
      within(card).getByRole("button", { name: "About Shipped on time" }),
    );
    const about = await screen.findByRole("dialog", {
      name: "Shipped on time",
    });
    expect(
      within(about).getByText(
        "On time = shipped on or before its delivery date. Jobs without a readable delivery date aren't counted.",
      ),
    ).toBeVisible();
    expect(
      within(about).getByText("Counts 4 jobs shipped with a delivery date."),
    ).toBeVisible();
    // What the bare "–" chip means, for everyone, not only screen readers.
    expect(
      within(about).getByText("– = no earlier period to compare"),
    ).toBeVisible();
  });

  it("says what the bare “–” chip means behind the days-in-stock ⓘ", async () => {
    await renderWidget("daysInStock", DaysInStock);
    const card = screen.getByRole("region", { name: "Average days in stock" });
    fireEvent.click(
      within(card).getByRole("button", {
        name: "About Average days in stock",
      }),
    );
    const about = await screen.findByRole("dialog", {
      name: "Average days in stock",
    });
    expect(
      within(about).getByText("– = no earlier period to compare"),
    ).toBeVisible();
    await nativeBack();
  });

  it("says what the bare “–” chip means behind the delivery performance ⓘ", async () => {
    await renderWidget("deliveryPerformance", DeliveryPerformance);
    const card = screen.getByRole("region", { name: "Delivery performance" });
    fireEvent.click(
      within(card).getByRole("button", { name: "About Delivery performance" }),
    );
    const about = await screen.findByRole("dialog", {
      name: "Delivery performance",
    });
    expect(
      within(about).getByText("– = no earlier period to compare"),
    ).toBeVisible();
    await nativeBack();
  });
});

describe("delta chips", () => {
  const chip = (card: HTMLElement) =>
    card.querySelector<HTMLElement>("[data-tone]");

  it.each([
    {
      name: "on time up 25 points is good",
      key: "onTime" as const,
      Widget: OnTime,
      title: "Shipped on time",
      totals: {},
      prevTotals: { shippedOnTime: 1, shippedLate: 1 },
      shown: "+25 points",
      tone: "good",
      heard: "25 points better vs the previous month",
    },
    {
      name: "days in stock up 1 day is bad",
      key: "daysInStock" as const,
      Widget: DaysInStock,
      title: "Average days in stock",
      totals: { daysInStockSum: 8 },
      prevTotals: { jobsShipped: 2, daysInStockSum: 2 },
      shown: "+1 day",
      tone: "bad",
      heard: "1 day worse vs the previous month",
    },
    {
      name: "days in stock down 1 day is good",
      key: "daysInStock" as const,
      Widget: DaysInStock,
      title: "Average days in stock",
      totals: { daysInStockSum: 8 },
      prevTotals: { jobsShipped: 2, daysInStockSum: 6 },
      shown: "\u22121 day",
      tone: "good",
      heard: "1 day better vs the previous month",
    },
  ])(
    "$name",
    async ({ key, Widget, title, totals, prevTotals, shown, tone, heard }) => {
      const base = range();
      server.answers["dashboard/stats:range"] = () => ({
        ...base,
        totals: { ...base.totals, ...totals },
        prevTotals: { ...base.prevTotals, ...prevTotals },
      });
      await renderWidget(key, Widget);
      const card = screen.getByRole("region", { name: title });
      const delta = chip(card)!;
      expect(delta).toHaveAttribute("data-tone", tone);
      expect(delta).toHaveClass(
        tone === "good" ? "text-badge-success" : "text-badge-danger",
      );
      expect(within(delta).getByText(shown)).toHaveAttribute("aria-hidden");
      expect(within(delta).getByText(heard)).toHaveClass("sr-only");
      // The arrow shows the direction, the colour whether that is good.
      expect(delta.querySelector("svg")).toHaveClass(
        shown.startsWith("+") ? "lucide-arrow-up" : "lucide-arrow-down",
      );
    },
  );
});

describe("old stock share over time", () => {
  it("leads with the period's share, compares it with the period before and plots each night", async () => {
    await renderWidget("oldStockShare", OldStockShare);
    const card = screen.getByRole("region", {
      name: "Old stock share over time",
    });
    // 6 old of 16 job-nights this month against 4 of 20 last month.
    expect(within(card).getByText("37.5%")).toHaveClass("text-[26px]");
    // The headline says it is the period's average; the line's last point
    // shows the last night's own share (4 of 8).
    expect(within(card).getByText("avg")).toHaveClass("text-muted");
    expect(within(card).getByText("37.5%")).toHaveTextContent("avg 37.5%");
    expect(
      within(card).getByRole("img", { name: /: 50% at the last point$/ }),
    ).toBeVisible();
    // The end label beside the last point (the axis has a 50% tick too).
    expect(card.querySelector('svg text[font-weight="600"]')).toHaveTextContent(
      /^50%$/,
    );
    expect(within(card).getByText("+17.5 points")).toBeVisible();
    expect(
      within(card).getByText("17.5 points worse vs the previous month"),
    ).toHaveClass("sr-only");
    expect(
      within(card).queryByText(/^Counted each night since/),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(card).getByRole("button", {
        name: "About Old stock share over time",
      }),
    );
    const about = await screen.findByRole("dialog", {
      name: "Old stock share over time",
    });
    expect(
      within(about).getByText(
        /^Avg = the old stock share over the whole period: jobs in stock 90\+ days .* its last point is the latest night\.$/,
      ),
    ).toBeVisible();
    expect(within(about).getByText("Across 2 counted nights.")).toBeVisible();
    expect(
      within(about).getByText("– = no earlier period to compare"),
    ).toBeVisible();
    await nativeBack();
    fireEvent.click(within(card).getByRole("button", { name: "Table" }));
    const rows = within(card).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText("25%")).toBeVisible();
  });

  it("compares only once the period before was counted every night", async () => {
    server.answers["dashboard/stats:range"] = () =>
      range({ stockStartedOn: "2026-12-05" });
    await renderWidget("oldStockShare", OldStockShare);
    const card = screen.getByRole("region", {
      name: "Old stock share over time",
    });
    expect(within(card).getByText("37.5%")).toHaveClass("text-[26px]");
    // Nothing to compare with: a muted dash that says so, neither good nor bad.
    expect(card.querySelector("[data-tone]")).toBeNull();
    expect(
      within(card).getByTitle("No earlier history to compare with."),
    ).toHaveTextContent("–");
    expect(
      within(card).getByText("Counted each night since 5 Dec."),
    ).toBeVisible();
  });

  it("keeps the last counted night of each week over a long period", () => {
    const night = (date: string, stockJobs: number, oldStockJobs = 0) => ({
      date,
      ...zero,
      stockJobs,
      oldStockJobs,
    });
    const year = range({
      historyStartedOn: "2026-01-01",
      period: { from: "2026-01-01", to: TODAY, ongoing: true, days: 346 },
      days: [
        night("2026-01-02", 4, 1),
        night("2026-01-06", 10, 5),
        // Recorded, nothing in stock: no share that night.
        night("2026-01-07", 0),
        night("2026-01-08", 8, 2),
      ],
    }) as Parameters<typeof stockNights>[0];
    expect(stockNights(year)).toEqual([
      { date: "2026-01-06", stock: 10, old: 5, pct: 50 },
      { date: "2026-01-08", stock: 8, old: 2, pct: 25 },
    ]);
  });

  it("says when no night has been counted yet, and before history starts", async () => {
    server.answers["dashboard/stats:range"] = () =>
      range({ totals: zero, prevTotals: zero, days: [] });
    await renderWidget("oldStockShare", OldStockShare);
    expect(
      screen.getByText(
        "No stock recorded in this period yet. Jobs in stock are counted each night.",
      ),
    ).toBeVisible();
    cleanup();
    laterVisit();
    server.answers["dashboard/stats:range"] = () =>
      range({ historyStartedOn: null, totals: {}, prevTotals: {}, days: [] });
    await renderWidget("oldStockShare", OldStockShare);
    expect(
      screen.getByText(
        "Daily history hasn't started yet. Stats count from the day it starts.",
      ),
    ).toBeVisible();
  });
});

describe("pallets in vs out", () => {
  it("reads the whole warehouse whatever the customer filter, and says so", async () => {
    await renderWidget("palletFlow", PalletFlow, {
      ctx: dashboardContext({ ...NO_FILTERS, customerIds: [SIAM] }),
    });
    expect(lastArgs("dashboard/stats:range")?.["filters"]).toEqual({});
    const card = screen.getByRole("region", { name: "Pallets in vs out" });
    expect(
      within(card).getByRole("img", {
        name: "Line chart of registered pallets in and out: 3 in, 1 out in the period",
      }),
    ).toBeVisible();
    // One short muted chip, not a sentence; the sentence is its title.
    const whole = within(card).getByTitle(
      "The customer filter doesn't apply here.",
    );
    expect(whole).toHaveTextContent("Whole warehouse");
    expect(whole).toHaveClass("text-muted");
    expect(
      within(whole).getByText("The customer filter doesn't apply here."),
    ).toHaveClass("sr-only");
    expect(
      within(card).queryByText("The customer filter doesn't apply here.", {
        selector: "p",
      }),
    ).toBeNull();
    // The card's ⓘ says it in full.
    fireEvent.click(
      within(card).getByRole("button", { name: "About Pallets in vs out" }),
    );
    const about = await screen.findByRole("dialog", {
      name: "Pallets in vs out",
    });
    expect(
      within(about).getByText("The customer filter doesn't apply here."),
    ).toBeVisible();
    await nativeBack();
  });

  it("says when no pallet moved", async () => {
    server.answers["dashboard/stats:range"] = () =>
      range({ totals: { ...zero, jobsIn: 4 }, days: [] });
    await renderWidget("palletFlow", PalletFlow);
    expect(
      screen.getByText(
        "No registered pallets were stored or shipped in this period.",
      ),
    ).toBeVisible();
  });

  it("is left out of the default layout without registered pallets", () => {
    const stats = (hasPlacements: boolean) =>
      defaultLayout(hasPlacements)
        .find(({ tab }) => tab === "stats")!
        .widgets.map(({ key }) => key);
    expect(stats(true)).toContain("palletFlow");
    expect(stats(false)).not.toContain("palletFlow");
    expect(stats(false)).toEqual(
      expect.arrayContaining([
        "oldStockShare",
        "daysInStockByCustomer",
        "dataQuality",
      ]),
    );
  });
});

describe("days in stock by customer", () => {
  it("ranks customers by average days in stock, with a table view", async () => {
    await renderWidget("daysInStockByCustomer", DaysInStockByCustomer);
    const card = screen.getByRole("region", {
      name: "Days in stock by customer",
    });
    expect(
      within(card).getByRole("listitem", {
        name: "Customer no longer listed: 10 days on average, 2 jobs shipped",
      }),
    ).toBeVisible();
    expect(
      within(card).getByRole("listitem", {
        name: "Siam Steel: 6 days on average, 3 jobs shipped",
      }),
    ).toBeVisible();
    expect(
      within(card).getByText("4 more customers shipped in this period."),
    ).toBeVisible();
    expect(
      within(card).queryByText(/^Average days from scan to shipped/),
    ).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Table" }));
    expect(within(card).getAllByRole("row")).toHaveLength(4);
  });

  it("asks for a shorter period when the period holds too much history", async () => {
    server.answers["dashboard/stats:byCustomer"] = () => ({
      ok: false,
      code: "HISTORY_TOO_LARGE",
    });
    await renderWidget("daysInStockByCustomer", DaysInStockByCustomer);
    expect(
      screen.getByText(
        "Too much history to add up here. Choose a shorter period.",
      ),
    ).toBeVisible();
  });

  it("shows the collecting-history state before history starts", async () => {
    server.answers["dashboard/stats:byCustomer"] = () => ({
      ok: true,
      historyStartedOn: null,
      period: { from: "2026-12-01", to: TODAY },
      unappliedFilters: [],
      customers: [],
      moreCustomers: 0,
    });
    await renderWidget("daysInStockByCustomer", DaysInStockByCustomer);
    expect(
      screen.getByText(
        "Daily history hasn't started yet. Stats count from the day it starts.",
      ),
    ).toBeVisible();
  });
});

describe("data quality", () => {
  it("shows one meter per share, marking any under 90%, with counts and meanings behind the ⓘ", async () => {
    await renderWidget("dataQuality", DataQuality);
    const row = (id: string) => screen.getByTestId(`quality-${id}`);
    expect(within(row("dates")).getByText("96%")).toBeVisible();
    expect(row("dates")).toHaveAttribute("title", "48 of 50 tickets in stock");
    expect(within(row("located")).getByText("80%")).toBeVisible();
    expect(within(row("located")).getByText("needs attention")).toHaveClass(
      "sr-only",
    );
    // The meter: data-1 on its track.
    expect(row("ai").querySelector(".bg-data-track > .bg-data-1")).toHaveStyle({
      width: "95%",
    });
    expect(
      screen.queryByText("30 of 30 pallets in the warehouse"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "About Data quality" }));
    const about = await screen.findByRole("dialog", { name: "Data quality" });
    expect(
      within(about).getByText(
        "48 of 50 tickets in stock · 1 unreadable · 0 missing on the ticket · 1 not read yet",
      ),
    ).toBeVisible();
    expect(
      within(about).getByText("19 of 20 tickets read by AI"),
    ).toBeVisible();
    expect(
      within(about).getByText("30 of 30 pallets in the warehouse"),
    ).toBeVisible();
    expect(
      within(about).getByText(/^Measured = length, width and height/),
    ).toBeVisible();
  });

  it("leaves out pallets when the warehouse has none, and says when jobs are too many to check", async () => {
    server.answers["dashboard/quality:summary"] = () =>
      quality({ jobs: null, pallets: { total: 0, measured: 0 } });
    await renderWidget("dataQuality", DataQuality);
    expect(
      screen.getByText(
        "Too many tickets in stock to check. Narrow the filters.",
      ),
    ).toBeVisible();
    expect(screen.queryByTestId("quality-measured")).toBeNull();
    expect(screen.queryByTestId("quality-dates")).toBeNull();
  });
});
