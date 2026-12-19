import {
  server,
  laterVisit,
  flushQueries,
  nativeBack,
  lastArgs,
  router,
  NOW,
  READ,
  TODAY,
  count,
  job,
  quality,
  zone,
} from "@tests/fixtures/inventory-ui";
import {
  dashboardContext,
  renderWidget,
} from "@tests/fixtures/inventory-widgets";
import { zeroCounts } from "@tests/fixtures/dashboard-counts";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { jobScanRecordSearchPath } from "@/lib/navigation";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../../convex/model/dashboard/settings";
import { WIDGET_COMPONENTS } from "./components";
import type { WidgetKey } from "./registry";

const PREVIOUS = "/en/finished-goods";
const DASHBOARD = "/en/finished-goods/dashboard";
const SCAN_RECORDS = "finishedGoods.scanRecords.read";

/** Late jobs FO-from to FO-to, most days late first. */
const jobs = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) =>
    job(String(from + index), { daysLate: 40 - from - index }),
  );
const latePage = (from: number, to: number, next: string | null) => ({
  ok: true,
  items: jobs(from, to),
  isDone: next === null,
  continueCursor: next ?? "",
});

/** Zones Z01 (99% used) down by one point each. */
const zones = (total: number) => ({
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
  zones: Array.from({ length: total }, (_, index) =>
    zone(`Z${String(index + 1).padStart(2, "0")}`, 99 - index),
  ),
});

const customer = (n: number) => ({
  customerId: `customer-${n}`,
  name: `Customer ${n}`,
  jobs: 100 - n,
  late: 0,
  oldStock: 0,
  oldestDays: 40,
  medianDaysInStock: 10,
  longerThanUsual: 0,
});
const byCustomer = (total: number, others = 0) => ({
  ok: true,
  total: 1000,
  longerThanUsual: 2,
  customers: Array.from({ length: total }, (_, index) => customer(index + 1)),
  others: { customers: others, jobs: others * 2 },
});

const alerts = (late: { count: number | null; capped: boolean }) => ({
  ok: true,
  today: TODAY,
  settings: DEFAULT_DASHBOARD_SETTINGS,
  late: { ...late, veryLate: null, mostDaysLate: 39 },
  dueSoon: count(0),
  oldStock: count(0),
  unreadableDates: count(0),
  noDeliveryDate: count(0),
  notRead: count(0),
  fullZones: { count: 0, codes: [], occupancyReady: true, capped: false },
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
    palletsIn: 3,
    palletsOut: 1,
    stockJobs: 16,
    oldStockJobs: 6,
  },
  prevTotals: { ...zeroCounts },
  days: [
    {
      date: "2026-12-05",
      ...zeroCounts,
      jobsIn: 2,
      jobsShipped: 1,
      palletsIn: 3,
      stockJobs: 8,
      oldStockJobs: 2,
    },
    {
      date: "2026-12-06",
      ...zeroCounts,
      jobsIn: 3,
      jobsShipped: 3,
      palletsOut: 1,
      stockJobs: 8,
      oldStockJobs: 4,
    },
  ],
});

const aging = () => ({
  ok: true,
  total: 10,
  buckets: [
    { minDays: 0, maxDays: 7, jobs: 4 },
    { minDays: 8, maxDays: 30, jobs: 3 },
    { minDays: 31, maxDays: 90, jobs: 2 },
    { minDays: 91, maxDays: null, jobs: 1 },
  ],
  oldStockDays: 90,
  oldStock: 1,
  oldest: [],
});

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.answers = {
    "dashboard/alerts:summary": () => alerts(count(23)),
    // 23 late jobs, read 20 at a time.
    "dashboard/delivery:late": (args) =>
      args["cursor"] === "page-2"
        ? latePage(21, 23, null)
        : latePage(1, 20, "page-2"),
    "dashboard/space:zones": () => zones(12),
    "dashboard/stock:byCustomer": () => byCustomer(7),
    "dashboard/stock:aging": () => aging(),
    "dashboard/stats:range": () => stats(),
    "dashboard/quality:summary": () =>
      quality({ jobs: { ...quality().jobs, located: 49, aiAccepted: 20 } }),
  };
  // A dashboard reached from another page, so Back has somewhere to go.
  history.replaceState({ appNavigationIndex: 0 }, "", PREVIOUS);
  history.pushState({ appNavigationIndex: 1 }, "", DASHBOARD);
  stop = trackAppHistory();
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  stop?.();
});

const render = (key: WidgetKey, grants?: readonly string[]) =>
  renderWidget(key, WIDGET_COMPONENTS[key], grants && { grants });

/** A phone's width: below Tailwind's `sm`. */
function phone() {
  const matchMedia = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === "(width < 40rem)",
  }));
}

const region = (name: string) => screen.getByRole("region", { name });
const historyIndex = () =>
  (history.state as { appNavigationIndex?: number } | null)?.appNavigationIndex;
const reads = (name: string) =>
  server.calls.filter((call) => call.name === name).length;
const bars = (root: HTMLElement) =>
  within(root)
    .getAllByRole("listitem")
    .map((item) => item.getAttribute("aria-label"));

describe("long lists: the top five, then the sheet", () => {
  it("pages every row ten at a time in a bottom sheet that Back closes first", async () => {
    await render("zoneList");
    const card = region("Fullest zones");
    expect(bars(card)).toHaveLength(5);
    const seeAll = within(card).getByRole("button", {
      name: "See all (12): Fullest zones",
    });
    expect(seeAll).toHaveTextContent(/^See all \(12\)$/);
    fireEvent.click(seeAll);
    const sheet = screen.getByRole("dialog", { name: "Fullest zones" });
    expect(sheet).toHaveAttribute("data-side", "bottom");
    expect(historyIndex()).toBe(2);
    // The card's Chart / Table switch is behind the sheet: it has its own.
    expect(within(sheet).getByRole("group", { name: "Show as" })).toBeVisible();
    expect(bars(sheet)).toHaveLength(10);
    // Scaled to the whole list, so a later page's bars stay comparable.
    expect(bars(sheet)[0]).toBe(
      "Z01: 99% of floor used by registered pallets · Full 3 of 7 recorded days",
    );
    // Its pages are named with the card's title.
    expect(
      within(sheet).getByRole("navigation", { name: "Fullest zones" }),
    ).toHaveTextContent("1–10 of 12");
    const url = location.href;
    fireEvent.click(within(sheet).getByRole("button", { name: "Next page" }));
    expect(within(sheet).getByText("11–12 of 12")).toBeVisible();
    expect(bars(sheet).map((bar) => bar?.split(":")[0])).toEqual([
      "Z11",
      "Z12",
    ]);
    // The page stays out of the link and the history.
    expect(location.href).toBe(url);
    expect(historyIndex()).toBe(2);
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Previous page" }),
    );
    expect(within(sheet).getByText("1–10 of 12")).toBeVisible();

    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.pathname).toBe(DASHBOARD);
    await waitFor(() => expect(seeAll).toHaveFocus());

    // Closed with ✕, the next Back leaves the dashboard.
    fireEvent.click(seeAll);
    const again = screen.getByRole("dialog", { name: "Fullest zones" });
    // Each opening starts on page 1.
    expect(within(again).getByText("1–10 of 12")).toBeVisible();
    fireEvent.click(within(again).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(historyIndex()).toBe(1));
    await nativeBack();
    expect(location.pathname).toBe(PREVIOUS);
  });

  it("offers no sheet for five rows or fewer", async () => {
    server.answers["dashboard/space:zones"] = () => zones(5);
    await render("zoneList");
    expect(bars(region("Fullest zones"))).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("lists six rows on one page, and eleven on two", async () => {
    server.answers["dashboard/space:zones"] = () => zones(6);
    const { unmount } = await render("zoneList");
    fireEvent.click(screen.getByRole("button", { name: /^See all \(6\)/ }));
    let sheet = screen.getByRole("dialog", { name: "Fullest zones" });
    expect(bars(sheet)).toHaveLength(6);
    // One page: no pager.
    expect(within(sheet).queryByRole("navigation")).toBeNull();
    unmount();
    laterVisit();
    server.answers["dashboard/space:zones"] = () => zones(11);
    await render("zoneList");
    fireEvent.click(screen.getByRole("button", { name: /^See all \(11\)/ }));
    sheet = screen.getByRole("dialog", { name: "Fullest zones" });
    expect(bars(sheet)).toHaveLength(10);
    fireEvent.click(within(sheet).getByRole("button", { name: "Next page" }));
    expect(bars(sheet).map((bar) => bar?.split(":")[0])).toEqual(["Z11"]);
    expect(within(sheet).getByText("11–11 of 11")).toBeVisible();
  });

  it("keeps an open sheet while its list shrinks to five rows or fewer", async () => {
    await render("zoneList");
    fireEvent.click(screen.getByRole("button", { name: /^See all \(12\)/ }));
    server.answers["dashboard/space:zones"] = () => zones(4);
    vi.spyOn(Date, "now").mockReturnValue(NOW + 60_000);
    window.dispatchEvent(new Event("focus"));
    await flushQueries();
    const sheet = screen.getByRole("dialog", { name: "Fullest zones" });
    expect(bars(sheet)).toHaveLength(4);
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Closed, four rows need no sheet.
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("says a capped list has more, in the words a capped count uses", async () => {
    server.answers["dashboard/stock:byCustomer"] = () => byCustomer(50, 3);
    await render("byCustomer");
    const seeAll = within(region("Who has the most jobs")).getByRole("button", {
      name: "See all (50+): Who has the most jobs",
    });
    fireEvent.click(seeAll);
    const sheet = screen.getByRole("dialog", { name: "Who has the most jobs" });
    expect(within(sheet).getByText("1–10 of 50")).toBeVisible();
    // The customers the read left out, in one line.
    expect(
      within(sheet).getByText("3 other customers: 6 jobs in stock"),
    ).toBeVisible();
  });
});

describe("late jobs", () => {
  it("lists the five most late, then pages every late job from the server", async () => {
    await render("lateList", [READ, SCAN_RECORDS]);
    const card = region("Late jobs");
    expect(within(card).getByText("23 jobs")).toBeVisible();
    expect(within(card).getAllByRole("link")).toHaveLength(5);
    // A job opens its scan record.
    const first = within(card).getByRole("link", { name: /^FO-1 / });
    // Words stay apart for screen readers.
    expect(first).toHaveAccessibleName(
      "FO-1 · Siam Steel 39 days late Steel bracket · Due 2 Dec · A3",
    );
    // A zone code never breaks inside ("A-" / "03").
    expect(within(first).getByText("A3")).toHaveClass("whitespace-nowrap");
    expect(first).toHaveAttribute(
      "href",
      jobScanRecordSearchPath("warehouse-a", "FO-1"),
    );
    fireEvent.click(
      within(card).getByRole("button", { name: "See all (23): Late jobs" }),
    );
    await flushQueries();
    const sheet = screen.getByRole("dialog", { name: "Late jobs" });
    expect(within(sheet).getAllByRole("link")).toHaveLength(20);
    expect(within(sheet).getByText("Page 1")).toBeVisible();
    // The card and the sheet's first page read the same page: one
    // subscription.
    const firstPages = server.calls.filter(
      (call) =>
        call.name === "dashboard/delivery:late" && call.args["cursor"] === null,
    );
    expect(
      new Set(firstPages.map((call) => JSON.stringify(call.args))).size,
    ).toBe(1);
    expect(firstPages[0]?.args).toMatchObject({ pageSize: 20 });
    fireEvent.click(within(sheet).getByRole("button", { name: "Next page" }));
    await flushQueries();
    expect(lastArgs("dashboard/delivery:late")).toMatchObject({
      cursor: "page-2",
      pageSize: 20,
    });
    expect(within(sheet).getAllByRole("link")).toHaveLength(3);
    expect(within(sheet).getByText("FO-23")).toBeVisible();
    expect(within(sheet).getByText("Page 2")).toBeVisible();
  });

  it("gives back the sheet's history entry before a job opens", async () => {
    await render("lateList", [READ, SCAN_RECORDS]);
    fireEvent.click(screen.getByRole("button", { name: /^See all/ }));
    await flushQueries();
    const sheet = screen.getByRole("dialog", { name: "Late jobs" });
    expect(historyIndex()).toBe(2);
    fireEvent.click(within(sheet).getByRole("link", { name: /^FO-7 / }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        jobScanRecordSearchPath("warehouse-a", "FO-7"),
      ),
    );
    // Back from the job then returns to the dashboard, not to the sheet.
    expect(historyIndex()).toBe(1);
    expect(location.pathname).toBe(DASHBOARD);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("uses the capped wording, or no number, when the total is capped", async () => {
    server.answers["dashboard/alerts:summary"] = () =>
      alerts({ count: 2000, capped: true });
    const { unmount } = await render("lateList");
    expect(
      screen.getByRole("button", { name: "See all (2,000+): Late jobs" }),
    ).toBeVisible();
    // Without scan records Read, a job leads nowhere.
    expect(screen.queryByRole("link")).toBeNull();
    unmount();
    laterVisit();
    server.answers["dashboard/alerts:summary"] = () =>
      alerts({ count: null, capped: true });
    await render("lateList");
    expect(
      screen.getByRole("button", { name: "See all: Late jobs" }),
    ).toHaveTextContent(/^See all$/);
  });
});

describe("late jobs: when the list changes", () => {
  it("offers no sheet for exactly five late jobs", async () => {
    server.answers["dashboard/alerts:summary"] = () => alerts(count(5));
    server.answers["dashboard/delivery:late"] = () => latePage(1, 5, null);
    await render("lateList");
    expect(within(region("Late jobs")).getAllByRole("listitem")).toHaveLength(
      5,
    );
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("starts the sheet again from page 1 on a new day", async () => {
    const { readWith } = await render("lateList");
    fireEvent.click(screen.getByRole("button", { name: /^See all/ }));
    await flushQueries();
    const sheet = screen.getByRole("dialog", { name: "Late jobs" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Next page" }));
    await flushQueries();
    expect(within(sheet).getByText("Page 2")).toBeVisible();
    await readWith({ ...dashboardContext(), today: "2026-12-13" });
    // The old cursor read the old day's list: page 1, no cursor.
    expect(within(sheet).getByText("Page 1")).toBeVisible();
    expect(lastArgs("dashboard/delivery:late")).toMatchObject({
      cursor: null,
    });
    expect(within(sheet).getAllByRole("listitem")).toHaveLength(20);
  });

  it("keeps an open sheet when the late jobs drop to five or fewer", async () => {
    await render("lateList");
    fireEvent.click(screen.getByRole("button", { name: /^See all/ }));
    await flushQueries();
    server.answers["dashboard/alerts:summary"] = () => alerts(count(3));
    server.answers["dashboard/delivery:late"] = () => latePage(1, 3, null);
    vi.spyOn(Date, "now").mockReturnValue(NOW + 60_000);
    window.dispatchEvent(new Event("focus"));
    await flushQueries();
    const sheet = screen.getByRole("dialog", { name: "Late jobs" });
    expect(within(sheet).getAllByRole("listitem")).toHaveLength(3);
  });
});

describe("folded cards on a phone", () => {
  const folded = [
    ["byCustomer", "Who has the most jobs", "dashboard/stock:byCustomer"],
    ["stockAge", "Jobs by time since scan", "dashboard/stock:aging"],
    ["palletFlow", "Pallets in vs out", "dashboard/stats:range"],
  ] as const;

  it.each(folded)(
    "starts %s folded and reads nothing until it opens",
    async (key, title, query) => {
      phone();
      await render(key);
      const card = region(title);
      // Named with the title; aria-expanded says whether it is open.
      const show = within(card).getByRole("button", { name: title });
      expect(show).toHaveAttribute("aria-expanded", "false");
      expect(reads(query)).toBe(0);
      expect(within(card).queryByRole("status")).toBeNull();
      show.focus();
      fireEvent.click(show);
      await flushQueries();
      expect(show).toHaveAttribute("aria-expanded", "true");
      expect(show).toHaveAccessibleName(title);
      expect(show).toHaveFocus();
      expect(reads(query)).toBeGreaterThan(0);
      expect(
        document.getElementById(show.getAttribute("aria-controls")!),
      ).toBeVisible();
      fireEvent.click(show);
      expect(show).toHaveAttribute("aria-expanded", "false");
    },
  );

  it("folds data quality only while every check is good", async () => {
    phone();
    const { unmount } = await render("dataQuality");
    expect(
      within(region("Data quality")).getByRole("button", {
        name: "Data quality",
      }),
    ).toHaveAttribute("aria-expanded", "false");
    // It keeps its ⓘ while folded.
    expect(
      within(region("Data quality")).getByRole("button", {
        name: "About Data quality",
      }),
    ).toBeVisible();
    expect(screen.queryByTestId("quality-dates")).toBeNull();
    unmount();
    laterVisit();
    server.answers["dashboard/quality:summary"] = () => quality();
    await render("dataQuality");
    expect(
      within(region("Data quality")).getByRole("button", {
        name: "Data quality",
      }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("quality-located")).toBeVisible();
  });

  it("still folds data quality when no job was read by AI", async () => {
    phone();
    // No AI reads: that share has no data, which is not a bad share.
    server.answers["dashboard/quality:summary"] = () =>
      quality({
        jobs: { ...quality().jobs, located: 49, aiRead: 0, aiAccepted: 0 },
      });
    await render("dataQuality");
    expect(
      within(region("Data quality")).getByRole("button", {
        name: "Data quality",
      }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it.each([...folded, ["dataQuality", "Data quality", ""]] as const)(
    "folds nothing from sm up (%s)",
    async (key, title) => {
      await render(key);
      expect(
        within(region(title)).queryByRole("button", { name: title }),
      ).toBeNull();
    },
  );
});

describe("trend cards on a phone", () => {
  it("shows a small line that expands to the full chart in place", async () => {
    phone();
    await render("flow");
    const card = region("Jobs in vs shipped");
    const toggle = within(card).getByRole("button", {
      name: "Show chart: Jobs in vs shipped",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByRole("img", { name: /^Line chart/ })).toBeNull();
    toggle.focus();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAccessibleName("Hide chart: Jobs in vs shipped");
    expect(toggle).toHaveFocus();
    expect(
      within(card).getByRole("img", { name: /^Line chart of jobs scanned/ }),
    ).toBeVisible();
    // Inline, not a foreground: no Back step.
    expect(historyIndex()).toBe(1);
    // The card's switch still reaches the table, and the chart stays open.
    fireEvent.click(within(card).getByRole("button", { name: "Table" }));
    expect(within(card).getByRole("table")).toBeVisible();
    fireEvent.click(within(card).getByRole("button", { name: "Chart" }));
    expect(
      within(card).getByRole("button", {
        name: "Hide chart: Jobs in vs shipped",
      }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      within(card).getByRole("img", { name: /^Line chart of jobs scanned/ }),
    ).toBeVisible();
  });

  it("draws the small line in the two series colours", async () => {
    phone();
    await render("flow");
    const show = screen.getByRole("button", { name: /^Show chart/ });
    expect(show.querySelector("polyline.stroke-data-1")).not.toBeNull();
    expect(show.querySelector("polyline.stroke-data-2")).not.toBeNull();
    // Decoration: the toggle names what it opens.
    const line = show.querySelector("svg")!;
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line).not.toHaveAttribute("role");
  });

  it("starts old stock share small too, and shows full charts from sm up", async () => {
    phone();
    const { unmount } = await render("oldStockShare");
    const small = screen.getByRole("button", {
      // The visible "latest 50%" is part of the name.
      name: "Show chart: Old stock share over time, latest 50%",
    });
    expect(small).toHaveAttribute("aria-expanded", "false");
    // The headline is the period's average; the small line's last point
    // shows the last night's own share.
    expect(screen.getByText("avg")).toBeVisible();
    expect(within(small).getByText("latest 50%")).toBeVisible();
    unmount();
    vi.mocked(window.matchMedia).mockRestore();
    await render("oldStockShare");
    expect(screen.queryByRole("button", { name: /^Show chart/ })).toBeNull();
    expect(
      screen.getByRole("img", { name: /^Line chart of the share/ }),
    ).toBeVisible();
  });
});

describe("space used on a phone", () => {
  const card = () => region("Space used");

  it("puts a small tank beside the number and its state, toned like the map", async () => {
    phone();
    // Z01–Z12, 99% down to 88%: 94% of the floor, nearly full.
    await render("spaceUsed");
    const value = within(card()).getByText("94%");
    expect(value).toHaveClass("text-warning");
    const tank = within(card()).getByRole("meter", {
      name: "Floor used by registered pallets",
    });
    expect(tank).toHaveAttribute("aria-valuenow", "94");
    expect(tank).toHaveAttribute("aria-valuetext", "94% used, nearly full");
    // The tank holds no text: the number sits on the card beside it.
    expect(tank).toHaveTextContent("");
    expect(tank.compareDocumentPosition(value)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    // Small, so the card row stays about as tall as the number alone.
    expect(tank).toHaveClass("h-12", "w-8");
    // The state in words with a glyph, under the number: never colour alone.
    const pill = within(card()).getByText("Nearly full").parentElement!;
    expect(pill).toHaveClass("text-badge-warning");
    expect(pill.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(within(card()).queryByText(/free$/)).toBeNull();
  });

  it("says how much floor is free while it is calm", async () => {
    phone();
    server.answers["dashboard/space:zones"] = () => ({
      ...zones(1),
      zones: [zone("Z01", 60)],
    });
    await render("spaceUsed");
    expect(within(card()).getByText("60%")).not.toHaveClass("text-warning");
    expect(within(card()).getByText("40% free").parentElement).toHaveClass(
      "text-text",
    );
    expect(within(card()).queryByText("Nearly full")).toBeNull();
    expect(within(card()).queryByText("Full")).toBeNull();
  });

  it("turns the number red when the floor is full", async () => {
    phone();
    server.answers["dashboard/space:zones"] = () => ({
      ...zones(1),
      zones: [zone("Z01", 97)],
    });
    await render("spaceUsed");
    expect(within(card()).getByText("97%")).toHaveClass("text-danger");
    expect(within(card()).getByRole("meter")).toHaveAttribute(
      "aria-valuetext",
      "97% used, full",
    );
    expect(within(card()).getByText("Full").parentElement).toHaveClass(
      "text-badge-danger",
    );
  });

  it("shows no tank while floor use is rebuilding", async () => {
    server.answers["dashboard/space:zones"] = () => ({
      ...zones(3),
      occupancyReady: false,
    });
    await render("spaceUsed");
    expect(within(card()).getByText("—")).toBeVisible();
    expect(within(card()).queryByRole("meter")).toBeNull();
    expect(within(card()).queryByText(/free$|Nearly full|^Full$/)).toBeNull();
  });
});
