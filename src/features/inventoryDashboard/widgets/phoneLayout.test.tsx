import {
  server,
  nativeBack,
  lastArgs,
  router,
  READ,
  NOW,
  SIAM,
  quality,
} from "@tests/fixtures/inventory-ui";
import { zeroCounts } from "@tests/fixtures/dashboard-counts";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { jobScanRecordSearchPath } from "@/lib/navigation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../../convex/model/dashboard/settings";
import type { DashboardContext } from "../dashboardApi";
import { NO_FILTERS } from "../dashboardState";
import { pagePeriod } from "../period";
import { WIDGET_COMPONENTS } from "./components";
import { WIDGETS, type WidgetKey } from "./registry";

const TODAY = "2026-12-12";
const PREVIOUS = "/en/finished-goods";
const DASHBOARD = "/en/finished-goods/dashboard";
const SCAN_RECORDS = "finishedGoods.scanRecords.read";
const count = (value: number) => ({ count: value, capped: false });

const job = (n: number) => ({
  id: `job-${n}`,
  factoryOrder: `FO-${n}`,
  customerId: SIAM,
  customerName: "Siam Steel",
  partName: "Steel bracket",
  quantity: 10,
  deliveryOn: "2026-12-02",
  daysLate: 40 - n,
  scannedOn: "2026-08-01",
  daysInStock: 133,
  buildingId: null,
  zoneId: null,
  location: "A3",
  storageFormat: "PALLET",
});
const jobs = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => job(from + index));

const zone = (n: number) => ({
  id: `zone-${n}`,
  locationId: `location-${n}`,
  buildingId: "building-a",
  floorId: "floor-a",
  code: `Z${String(n).padStart(2, "0")}`,
  label: `Z${n}`,
  xMm: 0,
  yMm: 0,
  widthMm: 1000,
  depthMm: 1000,
  storageCondition: null,
  pct: 100 - n,
  held: 2,
  full: 100 - n >= 95,
  daysFull: 0,
  recordedDays: 7,
});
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
  zones: Array.from({ length: total }, (_, index) => zone(index + 1)),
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

function context(): DashboardContext {
  return {
    warehouseId: "warehouse-a",
    today: TODAY,
    timezone: "Asia/Bangkok",
    filters: NO_FILTERS,
    page: pagePeriod(null, TODAY, 25),
    settings: DEFAULT_DASHBOARD_SETTINGS,
    hasPlacements: true,
  };
}

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.answers = {
    "dashboard/alerts:summary": () => alerts(count(23)),
    // 23 late jobs, read 20 at a time.
    "dashboard/delivery:late": (args) =>
      args["cursor"] === "page-2"
        ? {
            ok: true,
            items: jobs(21, 23),
            isDone: true,
            continueCursor: "",
          }
        : {
            ok: true,
            items: jobs(1, 20),
            isDone: false,
            continueCursor: "page-2",
          },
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

function render(key: WidgetKey, grants: readonly string[] = [READ]) {
  const Widget = WIDGET_COMPONENTS[key];
  return renderWithIntl(
    <EffectiveGrantsProvider value={{ ready: true, grantedCodes: grants }}>
      <div className="grid grid-cols-2">
        <Widget ctx={context()} size="full" definition={WIDGETS[key]} />
      </div>
    </EffectiveGrantsProvider>,
    {
      finishedGoodsWorkflow: "inventoryDashboard",
      locale: "en",
      workspace: false,
    },
  );
}

/** A phone's width: below Tailwind's `sm`. */
function phone() {
  const matchMedia = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === "(max-width: 639px)",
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
    render("zoneList");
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
      "Z01: 99% of floor used by registered pallets · Full 0 of 7 recorded days",
    );
    expect(within(sheet).getByText("1–10 of 12")).toBeVisible();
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

  it("offers no sheet for five rows or fewer", () => {
    server.answers["dashboard/space:zones"] = () => zones(5);
    render("zoneList");
    expect(bars(region("Fullest zones"))).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("says a capped list has more, in the words a capped count uses", () => {
    server.answers["dashboard/stock:byCustomer"] = () => byCustomer(50, 3);
    render("byCustomer");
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
    render("lateList", [READ, SCAN_RECORDS]);
    const card = region("Late jobs");
    expect(within(card).getByText("23 jobs")).toBeVisible();
    expect(within(card).getAllByRole("link")).toHaveLength(5);
    // A job opens its scan record.
    const first = within(card).getByRole("link", { name: /^FO-1 / });
    // Words stay apart for screen readers.
    expect(first).toHaveAccessibleName(
      "FO-1 · Siam Steel 39 days late Steel bracket · Due 2 Dec · A3",
    );
    expect(first).toHaveAttribute(
      "href",
      jobScanRecordSearchPath("warehouse-a", "FO-1"),
    );
    fireEvent.click(
      within(card).getByRole("button", { name: "See all (23): Late jobs" }),
    );
    const sheet = screen.getByRole("dialog", { name: "Late jobs" });
    expect(within(sheet).getAllByRole("link")).toHaveLength(20);
    fireEvent.click(within(sheet).getByRole("button", { name: "Next page" }));
    expect(lastArgs("dashboard/delivery:late")).toMatchObject({
      cursor: "page-2",
      pageSize: 20,
    });
    expect(within(sheet).getAllByRole("link")).toHaveLength(3);
    expect(within(sheet).getByText("FO-23")).toBeVisible();
  });

  it("gives back the sheet's history entry before a job opens", async () => {
    render("lateList", [READ, SCAN_RECORDS]);
    fireEvent.click(screen.getByRole("button", { name: /^See all/ }));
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

  it("uses the capped wording, or no number, when the total is capped", () => {
    server.answers["dashboard/alerts:summary"] = () =>
      alerts({ count: 2000, capped: true });
    const { unmount } = render("lateList");
    expect(
      screen.getByRole("button", { name: "See all (2,000+): Late jobs" }),
    ).toBeVisible();
    // Without scan records Read, a job leads nowhere.
    expect(screen.queryByRole("link")).toBeNull();
    unmount();
    server.answers["dashboard/alerts:summary"] = () =>
      alerts({ count: null, capped: true });
    render("lateList");
    expect(
      screen.getByRole("button", { name: "See all: Late jobs" }),
    ).toHaveTextContent(/^See all$/);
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
    (key, title, query) => {
      phone();
      render(key);
      const card = region(title);
      const show = within(card).getByRole("button", { name: `Show ${title}` });
      expect(show).toHaveAttribute("aria-expanded", "false");
      expect(reads(query)).toBe(0);
      expect(within(card).queryByRole("status")).toBeNull();
      show.focus();
      fireEvent.click(show);
      expect(show).toHaveAttribute("aria-expanded", "true");
      expect(show).toHaveAccessibleName(`Hide ${title}`);
      expect(show).toHaveFocus();
      expect(reads(query)).toBeGreaterThan(0);
      expect(
        document.getElementById(show.getAttribute("aria-controls")!),
      ).toBeVisible();
      fireEvent.click(show);
      expect(show).toHaveAttribute("aria-expanded", "false");
    },
  );

  it("folds data quality only while every check is good", () => {
    phone();
    const { unmount } = render("dataQuality");
    expect(
      within(region("Data quality")).getByRole("button", {
        name: "Show Data quality",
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
    server.answers["dashboard/quality:summary"] = () => quality();
    render("dataQuality");
    expect(
      within(region("Data quality")).getByRole("button", {
        name: "Hide Data quality",
      }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("quality-located")).toBeVisible();
  });

  it.each([...folded, ["dataQuality", "Data quality", ""]] as const)(
    "folds nothing from sm up (%s)",
    (key, title) => {
      render(key);
      expect(
        within(region(title)).queryByRole("button", { name: /^(Show|Hide) / }),
      ).toBeNull();
    },
  );
});

describe("trend cards on a phone", () => {
  it("shows a small line that expands to the full chart in place", () => {
    phone();
    render("flow");
    const card = region("Jobs in vs shipped");
    const show = within(card).getByRole("button", {
      name: "Show chart: Jobs in vs shipped",
    });
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByRole("img", { name: /^Line chart/ })).toBeNull();
    // The card's switch still reaches the table.
    fireEvent.click(within(card).getByRole("button", { name: "Table" }));
    expect(within(card).getByRole("table")).toBeVisible();
    fireEvent.click(within(card).getByRole("button", { name: "Chart" }));
    const toggle = within(card).getByRole("button", { name: /^Show chart/ });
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
  });

  it("draws the small line in the two series colours", () => {
    phone();
    render("flow");
    const show = screen.getByRole("button", { name: /^Show chart/ });
    expect(show.querySelector("polyline.stroke-series-1")).not.toBeNull();
    expect(show.querySelector("polyline.stroke-series-2")).not.toBeNull();
  });

  it("starts old stock share small too, and shows full charts from sm up", () => {
    phone();
    const { unmount } = render("oldStockShare");
    expect(
      screen.getByRole("button", {
        name: "Show chart: Old stock share over time",
      }),
    ).toHaveAttribute("aria-expanded", "false");
    unmount();
    vi.mocked(window.matchMedia).mockRestore();
    render("oldStockShare");
    expect(screen.queryByRole("button", { name: /^Show chart/ })).toBeNull();
    expect(
      screen.getByRole("img", { name: /^Line chart of the share/ }),
    ).toBeVisible();
  });
});
