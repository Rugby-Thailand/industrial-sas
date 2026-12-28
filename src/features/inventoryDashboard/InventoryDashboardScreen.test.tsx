import {
  server,
  flushQueries,
  nativeBack,
  lastArgs,
  READ,
  NOW,
  SIAM,
  EASTERN,
  GONE,
  BUILDING_A,
  count,
  job,
  quality,
  zone,
} from "@tests/fixtures/inventory-ui";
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
import { jobScanRecordsPath } from "@/lib/navigation";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../convex/model/dashboard/settings";
import { InventoryDashboardScreen } from "./InventoryDashboardScreen";

type Args = Record<string, unknown> & {
  filters?: { customerIds?: string[]; lateOnly?: boolean };
  period?: unknown;
};
type Answer = (args: Args) => unknown;

const CUSTOMERS = [
  { id: SIAM, name: "Siam Steel" },
  { id: EASTERN, name: "Eastern Wire" },
];
function defaults(): Record<string, Answer> {
  return {
    "dashboard/settings:get": () => ({
      settings: DEFAULT_DASHBOARD_SETTINGS,
      version: 0,
      timezone: "Asia/Bangkok",
      hasPalletJobs: false,
    }),
    // No saved layout: the registry default (customization has its own test).
    "dashboard/layouts:get": () => ({
      own: { tabs: null, version: 0 },
      warehouseDefault: { tabs: null, version: 0 },
    }),
    "dashboard/views:list": () => ({ views: [] }),
    "dashboard/alerts:summary": () => ({
      ok: true,
      today: "2026-12-12",
      settings: DEFAULT_DASHBOARD_SETTINGS,
      late: { ...count(3), veryLate: 1, mostDaysLate: 12 },
      dueSoon: count(2),
      oldStock: count(1),
      unreadableDates: count(1),
      noDeliveryDate: count(0),
      notRead: count(0),
      fullZones: {
        count: 1,
        codes: ["A3"],
        occupancyReady: true,
        capped: false,
      },
    }),
    "dashboard/delivery:late": () => ({
      ok: true,
      items: [job("1", { daysLate: 12 }), job("2", { daysLate: 3 })],
      isDone: true,
      continueCursor: "",
    }),
    "dashboard/delivery:soon": () => ({
      ok: true,
      soonDays: 3,
      capped: false,
      count: 2,
      days: [
        {
          deliveryOn: "2026-12-12",
          jobs: 1,
          customers: [{ name: "Siam Steel", jobs: 1 }],
          customerCount: 1,
        },
        {
          deliveryOn: "2026-12-14",
          jobs: 1,
          customers: [{ name: "Eastern Wire", jobs: 1 }],
          customerCount: 1,
        },
      ],
    }),
    "dashboard/stock:aging": (args) => {
      const total = args.filters?.customerIds?.includes(SIAM) ? 6 : 10;
      return {
        ok: true,
        total,
        buckets: [
          { minDays: 0, maxDays: 7, jobs: 2 },
          { minDays: 8, maxDays: 30, jobs: 3 },
          { minDays: 31, maxDays: 60, jobs: 2 },
          { minDays: 61, maxDays: 90, jobs: 2 },
          { minDays: 91, maxDays: 180, jobs: 1 },
          { minDays: 181, maxDays: 365, jobs: 0 },
          { minDays: 366, maxDays: null, jobs: 0 },
        ],
        oldStockDays: 90,
        oldStock: 1,
        oldest: [job("9", { daysInStock: 133 })],
      };
    },
    "dashboard/stock:byCustomer": () => ({
      ok: true,
      total: 10,
      longerThanUsual: 2,
      customers: [
        {
          customerId: SIAM,
          name: "Siam Steel",
          jobs: 6,
          late: 2,
          oldStock: 1,
          oldestDays: 133,
          medianDaysInStock: 20,
          longerThanUsual: 1,
        },
        {
          customerId: EASTERN,
          name: "Eastern Wire",
          jobs: 4,
          late: 1,
          oldStock: 0,
          oldestDays: 40,
          medianDaysInStock: 10,
          longerThanUsual: 0,
        },
      ],
      others: { customers: 0, jobs: 0 },
      lateBy: {
        customers: [
          { customerId: SIAM, name: "Siam Steel", late: 2, open: 6 },
          { customerId: EASTERN, name: "Eastern Wire", late: 1, open: 4 },
        ],
        others: { customers: 0, jobs: 0 },
        capped: false,
      },
    }),
    "dashboard/stock:customers": (args) => {
      const selected = (args["selected"] as string[] | undefined) ?? [];
      const search = String(args["search"] ?? "").toLocaleLowerCase();
      return {
        ok: true,
        customers: args["namesOnly"]
          ? []
          : CUSTOMERS.filter((row) =>
              row.name.toLocaleLowerCase().includes(search),
            ),
        capped: false,
        selected: CUSTOMERS.filter((row) => selected.includes(row.id)),
        unknownIds: selected.filter(
          (id) => !CUSTOMERS.some((row) => row.id === id),
        ),
      };
    },
    "dashboard/space:zones": () => ({
      ok: true,
      period: { from: "2026-12-01", to: "2026-12-12" },
      zoneFullPct: 95,
      occupancyReady: true,
      historyStartedOn: "2026-12-05",
      historyCapped: false,
      unappliedFilters: [],
      hasPlacements: true,
      buildings: [
        {
          id: BUILDING_A,
          code: "A",
          name: "Building A",
          widthMm: 10000,
          depthMm: 10000,
          floorCount: 1,
        },
      ],
      floors: [],
      zones: [zone("A3", 98), zone("A1", 40)],
    }),
    "dashboard/spaceInsights:history": () => ({
      ok: true,
      zoneFullPct: 95,
      occupancyReady: true,
      historyStartedOn: "2026-11-01",
      historyCapped: false,
      unappliedFilters: [],
      zones: [
        { id: "zone-A3", fullDays: 12, recordedDays: 30 },
        { id: "zone-A1", fullDays: 0, recordedDays: 30 },
      ],
      oftenFull: [
        {
          id: "zone-A3",
          code: "A3",
          buildingId: BUILDING_A,
          locationId: "location-A3",
          fullDays: 12,
          recordedDays: 30,
        },
      ],
      unused: [],
      buildings: [],
    }),
    "dashboard/spaceInsights:fit": () => ({
      ok: true,
      occupancyReady: true,
      unappliedFilters: [],
      capped: false,
      height: [],
      wrongCondition: [],
    }),
    "dashboard/spaceInsights:zone": () => ({
      ok: true,
      zoneFullPct: 95,
      oldStockDays: 90,
      historyStartedOn: "2026-11-01",
      zone: {
        id: "zone-A3",
        code: "A3",
        label: "A3",
        buildingId: BUILDING_A,
        locationId: "location-A3",
        storageCondition: null,
        maxStackHeightMm: 3000,
        pct: 98,
        held: 2,
      },
      days: [
        { date: "2026-12-10", peakPct: 90, lastPct: 88 },
        { date: "2026-12-11", peakPct: 98, lastPct: 97 },
      ],
      fullDays: 1,
      recordedDays: 2,
      jobs: {
        capped: false,
        count: 2,
        oldStock: 1,
        oldest: [job("9", { zoneId: "zone-A3", daysInStock: 133 })],
        customers: [{ name: "Siam Steel", jobs: 2 }],
        otherCustomers: 0,
      },
    }),
    "dashboard/stats:range": () => ({
      ok: true,
      historyStartedOn: "2026-12-05",
      period: { from: "2026-12-01", to: "2026-12-12", ongoing: true, days: 12 },
      prev: { from: "2026-11-01", to: "2026-11-12" },
      palletCounts: true,
      unappliedFilters: [],
      totals: {
        jobsIn: 5,
        jobsShipped: 4,
        shippedOnTime: 3,
        shippedLate: 1,
        daysLateSum: 2,
        daysInStockSum: 40,
        palletsIn: 0,
        palletsOut: 0,
      },
      prevTotals: {},
      days: [
        { date: "2026-12-05", jobsIn: 2, jobsShipped: 1 },
        { date: "2026-12-08", jobsIn: 3, jobsShipped: 3 },
      ],
    }),
  };
}

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.answers = defaults() as typeof server.answers;
  clearCursorPositions();
  localStorage.clear();
  history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/dashboard?other=keep#top",
  );
  stop = trackAppHistory();
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  stop?.();
  clearCursorPositions();
});

async function render(
  grants: readonly string[] | null = [READ, "finishedGoods.scanRecords.read"],
  locale: "en" | "th" = "en",
) {
  const result = renderWithIntl(
    <EffectiveGrantsProvider
      value={grants === null ? null : { ready: true, grantedCodes: grants }}
    >
      <InventoryDashboardScreen />
    </EffectiveGrantsProvider>,
    { finishedGoodsWorkflow: "inventoryDashboard", locale, workspace: false },
  );
  await flushQueries();
  return result;
}

const linkState = () => {
  const value = new URLSearchParams(location.search).get("d");
  return value ? JSON.parse(value) : null;
};
const region = (name: string) => screen.getByRole("region", { name });
const tab = (name: string) =>
  screen.getByRole("tab", { name: new RegExp(`^${name}`) });
/** A paragraph by its whole text, codes and all. */
const sentence = (root: HTMLElement, text: string | RegExp) =>
  within(root).getByText(
    (_, element) =>
      element?.tagName === "P" &&
      (typeof text === "string"
        ? element.textContent === text
        : text.test(element.textContent ?? "")),
  );

describe("access", () => {
  it("waits for grants before deciding", async () => {
    await render(null);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading the dashboard…",
    );
    expect(server.calls).toEqual([]);
  });

  it("refuses the page without the dashboard Read and reads nothing", async () => {
    await render(["masterData.storageLayout.read"]);
    expect(
      screen.getByText("You can't open the inventory dashboard"),
    ).toBeVisible();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(server.calls).toEqual([]);
  });
});

describe("Today", () => {
  it("lists what needs action, one line each, units for screen readers only", async () => {
    await render();
    expect(
      screen.getByRole("heading", { level: 1, name: "Inventory dashboard" }),
    ).toBeVisible();
    expect(tab("Today")).toHaveAttribute("aria-selected", "true");
    const doNow = region("Do now");
    const late = within(doNow).getByRole("button", {
      name: "Late up to 12 days 3 jobs",
    });
    expect(within(late).getByText("3")).toHaveAttribute("aria-hidden");
    expect(within(late).getByText("3 jobs")).toHaveClass("sr-only");
    expect(
      within(doNow).getByRole("button", { name: "Ship in 3 days 2 jobs" }),
    ).toBeVisible();
    expect(
      within(doNow).getByRole("button", { name: "Full zones A3 1 zone" }),
    ).toBeVisible();
    expect(
      within(doNow).getByRole("link", {
        name: "Date unreadable Fix in scan records 1 job",
      }),
    ).toHaveAttribute("href", jobScanRecordsPath());
    expect(within(region("Jobs in stock")).getByText("10")).toBeVisible();
    expect(within(region("Space used")).getByText("69%")).toBeVisible();
    expect(
      within(region("Space used")).getByRole("meter", {
        name: "Floor used by registered pallets",
      }),
    ).toHaveAttribute("aria-valuetext", "69% used");
    // Definitions sit behind each card's ⓘ.
    expect(
      within(region("Jobs in stock")).queryByText(
        "Jobs that came in and have not been shipped yet.",
      ),
    ).toBeNull();
    // Late (3) plus full zones (1).
    expect(tab("Today")).toHaveAccessibleName("Today 4 alerts");
    expect(lastArgs("dashboard/alerts:summary")).toEqual({
      warehouseId: "warehouse-a",
      today: "2026-12-12",
      filters: {},
    });
  });

  it("opens a card's definition in a Back-aware dialog", async () => {
    await render();
    const about = within(region("Jobs in stock")).getByRole("button", {
      name: "About Jobs in stock",
    });
    fireEvent.click(about);
    const dialog = await screen.findByRole("dialog", { name: "Jobs in stock" });
    expect(
      within(dialog).getByText(
        "Jobs that came in and have not been shipped yet.",
      ),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.pathname).toBe("/en/finished-goods/dashboard");
    expect(location.search).toBe("?other=keep");
    await waitFor(() => expect(about).toHaveFocus());
  });

  it("opens the list behind a do-now row like a tab press, adding no Back step", async () => {
    await render([READ]);
    const entries = history.length;
    const row = (name: RegExp) =>
      within(region("Do now")).getByRole("button", { name });
    fireEvent.click(row(/^Late /));
    await flushQueries();
    expect(tab("Delivery")).toHaveAttribute("aria-selected", "true");
    expect(linkState()).toEqual({ tab: "delivery" });
    expect(history.length).toBe(entries);
    await waitFor(() => expect(tab("Delivery")).toHaveFocus());
    expect(region("Late jobs")).toBeVisible();
    fireEvent.click(tab("Today"));
    await flushQueries();
    fireEvent.click(row(/^Full zones /));
    await flushQueries();
    expect(tab("Space")).toHaveAttribute("aria-selected", "true");
    expect(region("Space map")).toBeVisible();
    fireEvent.click(tab("Today"));
    await flushQueries();
    fireEvent.click(row(/^90\+ days in stock /));
    await flushQueries();
    expect(tab("Stats")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(tab("Today"));
    await flushQueries();
    // Without scan records Read, fixing dates leads nowhere: no link.
    expect(
      within(region("Do now")).queryByRole("link", {
        name: /^Date unreadable/,
      }),
    ).toBeNull();
    expect(
      within(region("Do now")).getByText("Fix so alerts work"),
    ).toBeVisible();
  });

  it("is honest about capped counts", async () => {
    const base = server.answers["dashboard/alerts:summary"]!;
    server.answers["dashboard/alerts:summary"] = (args) => ({
      ...(base(args) as object),
      late: { count: 2000, capped: true, veryLate: null, mostDaysLate: 40 },
      dueSoon: { count: null, capped: true },
    });
    await render();
    const doNow = region("Do now");
    expect(
      within(doNow).getByRole("button", {
        name: "Late up to 40 days 2,000+ jobs",
      }),
    ).toBeVisible();
    expect(
      within(doNow).getByRole("button", {
        // "Too many to count" once, as the count; the detail only says what to do.
        name: "Ship in 3 days Narrow the filters. Too many to count",
      }),
    ).toBeVisible();
  });

  it("leaves Space out when the warehouse has no registered pallets", async () => {
    const base = server.answers["dashboard/space:zones"]!;
    server.answers["dashboard/space:zones"] = (args) => ({
      ...(base(args) as object),
      hasPlacements: false,
      zones: [zone("A1", 0, { held: 0 })],
    });
    await render();
    expect(screen.queryByRole("tab", { name: /^Space/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Space used" })).toBeNull();
    expect(
      within(region("Do now")).queryByRole("button", { name: /^Full zones/ }),
    ).toBeNull();
  });
});

describe("Delivery", () => {
  it("shows late jobs, the pick list and who leaves goods late", async () => {
    await render();
    fireEvent.click(tab("Delivery"));
    await flushQueries();
    expect(linkState()).toEqual({ tab: "delivery" });
    expect(within(region("Late")).getByText("3")).toBeVisible();
    const late = region("Late jobs");
    expect(within(late).getByText("FO-1")).toBeVisible();
    expect(within(late).getByText("12 days late")).toBeVisible();
    const soon = region("Ship in the next 3 days");
    expect(within(soon).getByText("Today")).toBeVisible();
    expect(within(soon).getByText("In 2 days")).toBeVisible();
    expect(within(soon).getByText("Eastern Wire (1)")).toBeVisible();
    // A no-break space keeps a customer's count with its name.
    expect(within(soon).getByText("Eastern Wire (1)").textContent).toContain(
      "Eastern Wire\u00a0(1)",
    );
    const how = region("How late?");
    const bands = within(how).getAllByRole("listitem");
    expect(bands.map((band) => band.getAttribute("aria-label"))).toEqual([
      "1–7 days: 2 jobs",
      "Over 7 days: 1 job",
    ]);
    // Short labels in a fixed 5.5 rem column, so neither is cut off.
    for (const band of bands)
      expect(band).toHaveClass("grid-cols-[5.5rem_1fr_auto]");
    expect(within(how).getByText("Over 7 days")).not.toHaveClass("truncate");
    expect(within(how).getByText("Most late: 12 days")).toBeVisible();
    // The card header switches chart and table with two pressed icons.
    const chart = within(how).getByRole("button", { name: "Chart" });
    const table = within(how).getByRole("button", { name: "Table" });
    expect(table.closest("header")).not.toBeNull();
    expect(chart).toHaveAttribute("aria-pressed", "true");
    expect(table).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(table);
    expect(within(how).getByRole("table")).toBeVisible();
    expect(within(how).queryByRole("list")).toBeNull();
    expect(table).toHaveAttribute("aria-pressed", "true");
    expect(chart).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(chart);
    expect(within(how).queryByRole("table")).toBeNull();
    expect(
      within(region("Late jobs by customer")).getByText("Siam Steel"),
    ).toBeVisible();
    expect(
      within(region("Staying longer than usual")).getByText(
        "Usual stay 20 days · oldest 133 days",
      ),
    ).toBeVisible();
  });
});

describe("Space", () => {
  it("ranks the fullest zones by registered pallets", async () => {
    await render();
    fireEvent.click(tab("Space"));
    await flushQueries();
    const list = region("Fullest zones");
    expect(within(list).getByText("98%")).toBeVisible();
    expect(
      within(list).getByText("Collecting history since 5 Dec."),
    ).toBeVisible();
    expect(within(region("Zones 95%+ full")).getByText("1")).toBeVisible();
  });

  it("opens a linked Space tab with its empty state when nothing is placed", async () => {
    const base = server.answers["dashboard/space:zones"]!;
    server.answers["dashboard/space:zones"] = (args) => ({
      ...(base(args) as object),
      hasPlacements: false,
    });
    history.replaceState(
      { appNavigationIndex: 0 },
      "",
      `/en/finished-goods/dashboard?d=${encodeURIComponent(JSON.stringify({ tab: "space" }))}`,
    );
    await render();
    expect(tab("Space")).toHaveAttribute("aria-selected", "true");
    expect(
      within(region("Fullest zones")).getByText("No registered pallets yet"),
    ).toBeVisible();
    expect(
      within(region("Space map")).getByText("No registered pallets yet"),
    ).toBeVisible();
  });

  it("colours each zone of the map by the floor its registered pallets use", async () => {
    await render();
    fireEvent.click(tab("Space"));
    await flushQueries();
    const map = region("Space map");
    const legend = () =>
      within(map)
        .getAllByRole("listitem")
        .map((item) => item.textContent);
    expect(
      within(map).getByRole("group", {
        name: "Floor plan of Building A: zones filled to the floor registered pallets use",
      }),
    ).toBeVisible();
    expect(
      within(map).getByRole("button", {
        name: "A3: 98% of floor used by registered pallets, full",
      }),
    ).toHaveAttribute("data-step", "4");
    expect(
      within(map).getByRole("button", {
        name: "A1: 40% of floor used by registered pallets",
      }),
    ).toHaveAttribute("data-step", "1");
    expect(
      within(map).getByRole("list", { name: "Colour scale" }),
    ).toBeVisible();
    expect(legend()).toEqual(["<20%", "20–49", "50–84", "85–94", "≥95%"]);
    fireEvent.click(within(map).getByRole("button", { name: "Often full" }));
    // The same five steps, by days full of the last 30.
    expect(
      within(map).getByRole("button", {
        name: "A3: full on 12 of the last 30 days",
      }),
    ).toHaveAttribute("data-step", "4");
    expect(
      within(map).getByRole("button", {
        name: "A1: full on 0 of the last 30 days",
      }),
    ).toHaveAttribute("data-step", "1");
    expect(legend()).toEqual(["0 d", "1–4", "5–9", "≥10"]);
    expect(
      within(map).getByText("Days at 95%+ in the last 30 days"),
    ).toBeVisible();
  });

  it("opens a zone's sheet from the map and closes it with Back", async () => {
    await render([
      READ,
      "finishedGoods.scanRecords.read",
      "masterData.storageLayout.read",
    ]);
    fireEvent.click(tab("Space"));
    await flushQueries();
    expect(server.calls.some((call) => call.name.endsWith(":zone"))).toBe(
      false,
    );
    const a3 = within(region("Space map")).getByRole("button", {
      name: "A3: 98% of floor used by registered pallets, full",
    });
    a3.focus();
    fireEvent.keyDown(a3, { key: "Enter" });
    await flushQueries();
    const sheet = await screen.findByRole("dialog", { name: "Zone A3" });
    // A half sheet on a phone, so the map stays in view above it.
    expect(sheet).toHaveAttribute("data-side", "bottom");
    expect(lastArgs("dashboard/spaceInsights:zone")).toEqual({
      warehouseId: "warehouse-a",
      today: "2026-12-12",
      filters: {},
      zoneId: "zone-A3",
    });
    expect(within(sheet).getByText("98%")).toBeVisible();
    // A top row of its own: a tall tank, read as a meter, beside the value,
    // its label and its state in words.
    const tank = within(sheet).getByRole("meter", {
      name: "Floor used in zone A3",
    });
    expect(tank).toHaveAttribute("aria-valuenow", "98");
    expect(tank).toHaveAttribute("aria-valuetext", "98% used, full");
    expect(tank).toHaveClass("h-[84px]", "w-12");
    const hero = tank.parentElement!;
    expect(within(hero).getByText("98%")).toHaveClass("text-danger");
    expect(within(hero).getByText("floor used now")).toBeVisible();
    expect(within(hero).getByText("Full")).toBeVisible();
    // The other two figures below it, in two columns.
    const below = hero.nextElementSibling as HTMLElement;
    expect(below).toHaveClass("grid-cols-2");
    expect(below.children).toHaveLength(2);
    expect(within(below).getByText("days full in the last 30")).toBeVisible();
    expect(within(below).getByText("2 days recorded")).toBeVisible();
    expect(within(below).getByText("jobs here")).toBeVisible();
    expect(within(sheet).getByText("FO-9")).toBeVisible();
    expect(within(sheet).getByText("Siam Steel · 2 jobs")).toBeVisible();
    expect(
      within(sheet).getByRole("link", { name: "See tickets at this zone" }),
    ).toHaveAttribute(
      "href",
      jobScanRecordsPath({
        warehouseId: "warehouse-a",
        search: "",
        locationId: "location-A3",
      }),
    );
    // Both links are full touch targets (48 px), not a 20 px text line.
    for (const name of ["See tickets at this zone", "See pallets at this zone"])
      expect(within(sheet).getByRole("link", { name })).toHaveClass(
        "min-h-touch",
      );
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.pathname).toBe("/en/finished-goods/dashboard");
    await waitFor(() => expect(a3).toHaveFocus());
    // Closed, the sheet reads nothing, even when the page renders again.
    const zoneReads = () =>
      server.calls.filter(({ name }) => name.endsWith(":zone")).length;
    const before = zoneReads();
    fireEvent.click(
      within(region("Space map")).getByRole("button", { name: "Often full" }),
    );
    expect(zoneReads()).toBe(before);
  });

  it("charts a zone's 30 days against a labelled full line, in a side sheet when wide", async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      ...matchMedia(query),
      matches: query === "(min-width: 768px)",
    }));
    await render();
    fireEvent.click(tab("Space"));
    await flushQueries();
    fireEvent.click(
      within(region("Space map")).getByRole("button", {
        name: "A3: 98% of floor used by registered pallets, full",
      }),
    );
    await flushQueries();
    const sheet = await screen.findByRole("dialog", { name: "Zone A3" });
    expect(sheet).toHaveAttribute("data-side", "right");
    expect(
      within(sheet).getByRole("img", {
        name: "Floor used by registered pallets each day, last 30 days",
      }),
    ).toBeVisible();
    expect(within(sheet).getByText("Full 95%")).toBeVisible();
    expect(within(sheet).getByText("13 Nov")).toBeVisible();
    expect(within(sheet).getByText("12 Dec")).toBeVisible();
    // The strip colours each recorded day with the map's scale.
    const days = [...sheet.querySelectorAll("[data-step]")].map((day) =>
      day.getAttribute("data-step"),
    );
    expect(days).toEqual(["3", "4"]);
    // The card's Chart / Table switch is behind the sheet: it has its own.
    const view = within(sheet).getByRole("group", { name: "Show as" });
    fireEvent.click(within(view).getByRole("button", { name: "Table" }));
    expect(within(view).getByRole("button", { name: "Table" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      within(sheet).getByRole("table", {
        name: "Floor used by registered pallets each day, last 30 days",
      }),
    ).toBeVisible();
    expect(
      within(sheet).queryByRole("img", { name: /^Floor used/ }),
    ).toBeNull();
  });

  it("says what the floor use means, by which rule, and what to do", async () => {
    await render([READ, "masterData.storageLayout.read"]);
    fireEvent.click(tab("Space"));
    await flushQueries();
    const insights = region("What it means");
    expect(
      within(insights).getByText("1 zone was full on 10+ of the last 30 days"),
    ).toBeVisible();
    expect(sentence(insights, "A3 · 12 days")).toBeVisible();
    expect(within(insights).getByText("1 insight")).toBeVisible();
    expect(
      within(insights).getByRole("link", { name: "Pallets in A3" }),
    ).toHaveAttribute("href", expect.stringContaining("location-A3"));
    // What it counts and each rule sit behind the ⓘ.
    fireEvent.click(
      within(insights).getByRole("button", { name: "About What it means" }),
    );
    const about = await screen.findByRole("dialog", { name: "What it means" });
    expect(
      within(about).getByText(
        "Counts registered pallets only. Each insight follows its rule:",
      ),
    ).toBeVisible();
    expect(
      within(about).getByText(
        "Needs more space. Rule: at least 10 of the last 30 days at 95%+ of the floor, by registered pallets.",
      ),
    ).toBeVisible();
  });

  it("leaves out insight actions the user can't open", async () => {
    await render();
    fireEvent.click(tab("Space"));
    await flushQueries();
    const insights = region("What it means");
    expect(sentence(insights, "A3 · 12 days")).toBeVisible();
    expect(within(insights).queryByRole("link")).toBeNull();
  });

  it("keeps zone codes whole inside the insight sentences", async () => {
    const history = defaults()["dashboard/spaceInsights:history"]!(
      {},
    ) as Record<string, unknown>;
    const ref = (code: string) => ({
      id: `zone-${code}`,
      code,
      buildingId: BUILDING_A,
      locationId: `location-${code}`,
    });
    server.answers["dashboard/spaceInsights:history"] = () => ({
      ...history,
      oftenFull: [{ ...ref("A-03"), fullDays: 12, recordedDays: 30 }],
      unused: [
        { ...ref("B-01"), pct: 5, freeAreaSqMm: 20e6 },
        { ...ref("B-02"), pct: 5, freeAreaSqMm: 20e6 },
      ],
    });
    server.answers["dashboard/spaceInsights:fit"] = () => ({
      ...(defaults()["dashboard/spaceInsights:fit"]!({}) as object),
      wrongCondition: [
        {
          ...ref("C-07"),
          pallets: 2,
          zoneCondition: "AMBIENT",
          productConditions: ["COOL"],
        },
      ],
    });
    await render([READ, "masterData.storageLayout.read"]);
    fireEvent.click(tab("Space"));
    await flushQueries();
    const insights = region("What it means");
    for (const [text, codes] of [
      ["A-03 · 12 days", ["A-03"]],
      ["B-01, B-02 · about 40 m² of floor free.", ["B-01", "B-02"]],
      [/^C-07: the product needs /, ["C-07"]],
    ] as const) {
      const why = sentence(insights, text);
      for (const code of codes)
        expect(within(why).getByText(code)).toHaveClass("whitespace-nowrap");
    }
  });

  it("says when nothing stands out", async () => {
    server.answers["dashboard/spaceInsights:history"] = () => ({
      ...(defaults()["dashboard/spaceInsights:history"]!({}) as object),
      oftenFull: [],
    });
    await render();
    fireEvent.click(tab("Space"));
    await flushQueries();
    expect(
      within(region("What it means")).getByText(
        "Nothing stands out right now.",
      ),
    ).toBeVisible();
  });
});

describe("Stats", () => {
  it("compares with the previous period and says when history started", async () => {
    await render();
    fireEvent.click(tab("Stats"));
    await flushQueries();
    const performance = region("Delivery performance");
    expect(within(performance).getByText("75%")).toBeVisible();
    // History began after the period before: a dash says why there is no change.
    expect(
      within(performance).getByTitle("No earlier history to compare with."),
    ).toHaveTextContent("–");
    expect(
      within(performance).getByText(
        "Collecting history since 5 Dec; earlier days aren't counted.",
      ),
    ).toBeVisible();
    const flow = region("Jobs in vs shipped");
    expect(
      within(flow).getByRole("img", {
        name: "Line chart of jobs in and jobs shipped: 5 in, 4 shipped in the period",
      }),
    ).toBeVisible();
    fireEvent.click(within(flow).getByRole("button", { name: "Table" }));
    expect(within(flow).getAllByRole("row")).toHaveLength(9);
    // Job age: one bar on the ramp, old stock darkest; the total by
    // the title and every band in the table.
    const age = region("Jobs by time in stock");
    expect(within(age).getByText("10 jobs")).toBeVisible();
    const bar = within(age).getByRole("img", {
      name: "0–7 days: 2 jobs, 8–30 days: 3 jobs, 31–90 days: 4 jobs, Over 90 days (old stock): 1 job",
    });
    expect(
      [...bar.children].map((part) => part.className.match(/bg-ramp-\d/)?.[0]),
    ).toEqual(["bg-ramp-1", "bg-ramp-2", "bg-ramp-3", "bg-ramp-4"]);
    fireEvent.click(within(age).getByRole("button", { name: "Table" }));
    expect(within(age).getAllByRole("row")).toHaveLength(8);
    expect(within(age).getByText("Over 365 days (old stock)")).toBeVisible();
    expect(within(age).queryByText("As of 12 Dec")).toBeNull();
  });

  it("says there are no jobs instead of an empty job-age bar", async () => {
    server.answers["dashboard/stock:aging"] = () => ({
      ok: true,
      total: 0,
      buckets: [
        { minDays: 0, maxDays: 7, jobs: 0 },
        { minDays: 8, maxDays: 30, jobs: 0 },
        { minDays: 31, maxDays: null, jobs: 0 },
      ],
      oldStockDays: 90,
      oldStock: 0,
      oldest: [],
    });
    await render();
    fireEvent.click(tab("Stats"));
    await flushQueries();
    const age = region("Jobs by time in stock");
    expect(within(age).getByText("No jobs in stock.")).toBeVisible();
    expect(within(age).queryByRole("img")).toBeNull();
    expect(within(age).queryByRole("group", { name: "Show as" })).toBeNull();
    expect(within(age).queryByText(/jobs?$/)).toBeNull();
  });

  it("shows the collecting-history state before history starts", async () => {
    const base = server.answers["dashboard/stats:range"]!;
    server.answers["dashboard/stats:range"] = (args) => ({
      ...(base(args) as object),
      historyStartedOn: null,
      totals: {},
      days: [],
    });
    await render();
    expect(
      within(region("Shipped on time")).getByText(
        "Daily history hasn't started yet. Stats count from the day it starts.",
      ),
    ).toBeVisible();
  });
});

describe("period", () => {
  it("steps by month, never past today, and tags live widgets", async () => {
    await render();
    const period = () => screen.getByRole("button", { name: /· Period: / });
    expect(period()).toHaveAccessibleName(
      "Dec 2026 · Period: December 2026 · to date. Change period",
    );
    expect(screen.getByRole("button", { name: "Next period" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
    await flushQueries();
    expect(period()).toHaveAccessibleName(
      "Nov 2026 · Period: November 2026. Change period",
    );
    expect(linkState()).toEqual({
      period: { mode: "month", year: 2026, month: 11 },
    });
    expect(lastArgs("dashboard/stats:range")?.period).toEqual({
      mode: "month",
      year: 2026,
      month: 11,
    });
    expect(within(region("Do now")).getByText("Now")).toBeVisible();
    expect(
      within(region("Jobs in stock")).getByText("As of 12 Dec"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Next period" })).toBeEnabled();
  });

  it("chooses a cut-off cycle or a custom range in the period sheet", async () => {
    await render();
    fireEvent.click(screen.getByRole("button", { name: /· Period: / }));
    const sheet = screen.getByRole("dialog", { name: "Period" });
    // The month shown is selected in the light look, not solid accent.
    const shown = within(sheet).getByRole("button", { name: /^Dec/ });
    expect(shown).toHaveAttribute("aria-pressed", "true");
    expect(shown).toHaveClass("border-link", "bg-selected", "text-link");
    expect(within(sheet).getByRole("button", { name: /^Nov/ })).toHaveClass(
      "border-border",
      "bg-surface",
    );
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Cut-off cycle" }),
    );
    expect(within(sheet).getByText(/Each cycle ends on day 25/)).toBeVisible();
    expect(
      within(sheet).getByRole("button", { name: "Next year" }),
    ).toBeDisabled();
    fireEvent.click(within(sheet).getByRole("button", { name: /^Nov/ }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Period" })).toBeNull(),
    );
    expect(linkState()).toEqual({
      period: { mode: "cycle", year: 2026, month: 11 },
    });
    expect(
      screen.getByRole("button", { name: /· Period: / }),
    ).toHaveTextContent(/26 Oct.*25 Nov/);

    fireEvent.click(screen.getByRole("button", { name: /· Period: / }));
    const again = screen.getByRole("dialog", { name: "Period" });
    fireEvent.click(
      within(again).getByRole("button", { name: "Custom range" }),
    );
    expect(within(again).getByText("14 days")).toBeVisible();
    fireEvent.change(within(again).getByRole("textbox", { name: "From" }), {
      target: { value: "2026-12-20" },
    });
    expect(
      within(again).getByText("From must be on or before To."),
    ).toBeVisible();
    expect(within(again).getByRole("button", { name: "Apply" })).toBeDisabled();
    fireEvent.change(within(again).getByRole("textbox", { name: "From" }), {
      target: { value: "2026-12-01" },
    });
    fireEvent.click(within(again).getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Period" })).toBeNull(),
    );
    expect(linkState()).toEqual({
      period: { mode: "custom", from: "2026-12-01", to: "2026-12-12" },
    });
  });
});

describe("jobs on pallets", () => {
  it("says so on the cards that count them, and gives the filters no count of sheets", async () => {
    const settings = server.answers["dashboard/settings:get"]!;
    server.answers["dashboard/settings:get"] = (args) => ({
      ...(settings(args) as object),
      hasPalletJobs: true,
    });
    await render();
    fireEvent.click(tab("Delivery"));
    await flushQueries();
    fireEvent.click(screen.getByRole("button", { name: "About Late jobs" }));
    expect(
      screen.getByText(
        "A pallet job is due from the day it is added until all of it has left.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await flushQueries();
    const sheet = screen.getByRole("dialog", { name: "Filters" });
    expect(
      within(sheet).getByRole("button", { name: "Show jobs" }),
    ).toBeVisible();
  });
});

describe("filters in the link", () => {
  it("applies filters through the sheet with a live count, in the page's own history entry", async () => {
    await render();
    const start = history.state.appNavigationIndex;
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await flushQueries();
    let sheet = screen.getByRole("dialog", { name: "Filters" });
    expect(
      within(sheet).getByRole("button", { name: "Show 10 jobs" }),
    ).toBeVisible();
    fireEvent.click(within(sheet).getByRole("button", { name: "Siam Steel" }));
    await flushQueries();
    expect(
      within(sheet).getByRole("button", { name: "Show 6 jobs" }),
    ).toBeVisible();

    // Back closes the sheet without applying.
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull(),
    );
    expect(linkState()).toBeNull();
    expect(history.state.appNavigationIndex).toBe(start);

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await flushQueries();
    sheet = screen.getByRole("dialog", { name: "Filters" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Siam Steel" }));
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Late jobs only" }),
    );
    await flushQueries();
    fireEvent.click(
      within(sheet).getByRole("button", { name: /^Show \d+ jobs$/ }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull(),
    );
    await flushQueries();
    expect(linkState()).toEqual({ customers: [SIAM], lateOnly: true });
    expect(location.search).toContain("other=keep");
    expect(location.hash).toBe("#top");
    expect(
      screen.getByRole("button", { name: "Remove filter: Siam Steel" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Filters (2 on)" }),
    ).toBeVisible();
    expect(lastArgs("dashboard/alerts:summary")?.filters).toEqual({
      customerIds: [SIAM],
      lateOnly: true,
    });
    expect(within(region("Do now")).getByText("Filtered")).toBeVisible();
    // Applying replaced the page's entry: Back leaves the dashboard
    // (InventoryDashboardToolbar.test.tsx).
    expect(history.state.appNavigationIndex).toBe(start);
  });

  it("keeps a direct link's tab, filters, query and hash", async () => {
    const linked = { tab: "delivery", customers: [EASTERN] };
    history.replaceState(
      { appNavigationIndex: 0 },
      "",
      `/en/finished-goods/dashboard?d=${encodeURIComponent(JSON.stringify(linked))}&other=keep#top`,
    );
    await render();
    expect(tab("Delivery")).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("button", { name: "Remove filter: Eastern Wire" }),
    ).toBeVisible();
    expect(linkState()).toEqual(linked);
    expect(location.search).toContain("other=keep");
    expect(location.hash).toBe("#top");
    expect(lastArgs("dashboard/delivery:soon")?.filters).toEqual({
      customerIds: [EASTERN],
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove filter: Eastern Wire" }),
    );
    expect(linkState()).toEqual({ tab: "delivery" });
  });
});

const openLink = (state: object, extra = "") =>
  history.replaceState(
    { appNavigationIndex: 0 },
    "",
    `/en/finished-goods/dashboard?d=${encodeURIComponent(JSON.stringify(state))}${extra}`,
  );

describe("filters a read cannot apply", () => {
  it("says in full, behind the card's ⓘ, which filters a card ignores", async () => {
    openLink({ customers: [SIAM] });
    await render();
    fireEvent.click(
      within(region("Do now")).getByRole("button", { name: "About Do now" }),
    );
    const doNow = await screen.findByRole("dialog", { name: "Do now" });
    expect(
      within(doNow).getByText(
        "Full zones: The customer filter doesn't apply here.",
      ),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(
      within(region("Space used")).getByRole("button", {
        name: "About Space used",
      }),
    );
    const space = await screen.findByRole("dialog", { name: "Space used" });
    expect(
      within(space).getByText("The customer filter doesn't apply here."),
    ).toBeVisible();
  });

  it.each([
    { filter: "customer", state: { customers: [SIAM] }, alerts: 3 },
    { filter: "building", state: { buildings: [BUILDING_A] }, alerts: 4 },
  ])(
    "counts full zones only when the $filter filter applies",
    async ({ filter, state, alerts }) => {
      openLink(state);
      await render();
      expect(tab("Today")).toHaveAccessibleName(`Today ${alerts} alerts`);
      if (filter === "customer") {
        const doNow = region("Do now");
        expect(within(doNow).getByText("Filtered")).toBeVisible();
        // The full-zones row says "Whole warehouse"; no footnote repeats it.
        const zonesRow = within(doNow).getByRole("button", {
          name: /^Full zones /,
        });
        expect(
          within(zonesRow).getByTitle(
            "The customer filter doesn't apply here.",
          ),
        ).toHaveTextContent("Whole warehouse");
        expect(
          within(doNow).queryByText(/^Full zones: /, { selector: "p" }),
        ).toBeNull();
        const space = region("Space used");
        expect(within(space).queryByText("Filtered")).toBeNull();
        expect(
          within(space).getByTitle("The customer filter doesn't apply here."),
        ).toHaveTextContent("Whole warehouse");
        expect(
          within(space).queryByText("The customer filter doesn't apply here.", {
            selector: "p",
          }),
        ).toBeNull();
        // Daily history is kept per customer.
        expect(
          within(region("Shipped on time")).getByText("Filtered"),
        ).toBeVisible();
      } else {
        expect(
          within(region("Space used")).getByText("Filtered"),
        ).toBeVisible();
        fireEvent.click(tab("Space"));
        await flushQueries();
        expect(
          within(region("Zones 95%+ full")).getByText("Filtered"),
        ).toBeVisible();
      }
    },
  );
  it.each([
    {
      metric: "full zones",
      overrides: {
        fullZones: { count: 0, codes: [], occupancyReady: true, capped: true },
      },
      delivery: "3 alerts",
    },
    {
      metric: "late jobs",
      overrides: {
        late: { count: null, capped: true, veryLate: null, mostDaysLate: null },
      },
      delivery: "Too many alerts to count",
    },
  ])(
    "marks affected badges when $metric are capped",
    async ({ metric, overrides, delivery }) => {
      const base = server.answers["dashboard/alerts:summary"]!;
      server.answers["dashboard/alerts:summary"] = (args) => ({
        ...(base(args) as object),
        ...overrides,
      });
      if (metric === "late jobs") openLink({ lateOnly: true });
      await render();
      expect(tab("Today")).toHaveAccessibleName(
        "Today Too many alerts to count",
      );
      expect(tab("Delivery")).toHaveAccessibleName(`Delivery ${delivery}`);
    },
  );
});

describe("widget reads that fail", () => {
  it.each([
    { filtered: false, count: "2,000+" },
    { filtered: true, count: "—" },
  ])(
    "shows $count for a capped stock read (filtered=$filtered)",
    async ({ filtered, count }) => {
      if (filtered) openLink({ customers: [SIAM] });
      server.answers["dashboard/stock:aging"] = () => ({
        ok: false,
        code: "TOO_MANY_ROWS",
      });
      await render();

      const stock = within(region("Jobs in stock"));
      expect(stock.getByText(count)).toBeVisible();
      if (filtered)
        expect(
          stock.getByText("Too many to count. Narrow the filters."),
        ).toBeVisible();
    },
  );
  it.each(["denied", "refused", "error"])(
    "keeps a widget's frame when its read is %s",
    async (failure) => {
      if (failure === "denied") server.denied.add("dashboard/stats:range");
      else if (failure === "refused")
        server.answers["dashboard/stats:range"] = () => ({
          ok: false,
          code: "RANGE_TOO_LARGE",
        });
      else
        server.answers["dashboard/stats:range"] = () => {
          throw new Error("Connection lost");
        };
      await render();
      expect(within(region("Do now")).getByText("3 jobs")).toBeVisible();
      if (failure === "denied") {
        expect(
          within(region("Shipped on time")).getByRole("alert"),
        ).toHaveTextContent("You can't see this. Request ID: request-1");
      } else if (failure === "refused") {
        expect(
          within(region("Average days in stock")).getByText(
            "This period is too long. Choose 366 days or fewer.",
          ),
        ).toBeVisible();
      } else {
        expect(
          within(region("Average days in stock")).getByRole("status"),
        ).toHaveTextContent("This can't be shown right now.");
      }
    },
  );
});

describe("filter IDs from a link", () => {
  it("leaves out malformed and unknown IDs and never writes them back", async () => {
    const goneBuilding = "kd7b2gonebuilding000000000000005";
    openLink({
      tab: "delivery",
      customers: [SIAM, "abc", "<b>x</b>", GONE],
      buildings: [BUILDING_A, goneBuilding],
    });
    await render();
    expect(
      screen.getAllByRole("button", { name: /^Remove filter: / }),
    ).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Remove filter: Siam Steel" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Remove filter: Building A" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Filters (2 on)" }),
    ).toBeVisible();
    expect(lastArgs("dashboard/alerts:summary")?.filters).toEqual({
      customerIds: [SIAM],
      buildingIds: [BUILDING_A],
    });
    // Chip names only: no choices list behind them.
    expect(lastArgs("dashboard/stock:customers")).toEqual({
      warehouseId: "warehouse-a",
      selected: [SIAM, GONE],
      namesOnly: true,
    });
    fireEvent.click(tab("Today"));
    expect(linkState()).toEqual({
      customers: [SIAM],
      buildings: [BUILDING_A],
    });
    expect(JSON.stringify({ ...localStorage })).not.toContain(GONE);
    expect(JSON.stringify({ ...localStorage })).not.toContain(goneBuilding);
  });
});

describe("warehouse switch", () => {
  it("keeps each warehouse's own view", async () => {
    const ui = () => (
      <EffectiveGrantsProvider value={{ ready: true, grantedCodes: [READ] }}>
        <InventoryDashboardScreen />
      </EffectiveGrantsProvider>
    );
    const view = renderWithIntl(ui(), {
      finishedGoodsWorkflow: "inventoryDashboard",
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    await flushQueries();
    fireEvent.click(tab("Delivery"));
    await flushQueries();
    expect(lastArgs("dashboard/delivery:soon")?.warehouseId).toBe(
      "warehouse-a",
    );
    server.warehouseId = "warehouse-b";
    view.rerender(ui());
    await flushQueries();
    expect(tab("Today")).toHaveAttribute("aria-selected", "true");
    expect(lastArgs("dashboard/alerts:summary")?.warehouseId).toBe(
      "warehouse-b",
    );
    server.warehouseId = "warehouse-a";
    view.rerender(ui());
    await flushQueries();
    expect(tab("Delivery")).toHaveAttribute("aria-selected", "true");
  });
});

describe("period edges", () => {
  it("offers next year's cut-off cycle once it has started in late December", async () => {
    vi.mocked(Date.now).mockReturnValue(Date.UTC(2026, 11, 27, 3));
    await render();
    fireEvent.click(screen.getByRole("button", { name: /· Period: / }));
    const sheet = screen.getByRole("dialog", { name: "Period" });
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Cut-off cycle" }),
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Next year" }));
    expect(
      within(sheet).getByRole("button", { name: "Next year" }),
    ).toBeDisabled();
    expect(within(sheet).getByRole("button", { name: /^Feb/ })).toBeDisabled();
    fireEvent.click(within(sheet).getByRole("button", { name: /^Jan/ }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Period" })).toBeNull(),
    );
    expect(linkState()).toEqual({
      period: { mode: "cycle", year: 2027, month: 1 },
    });
  });

  it("refuses a custom range that starts before 2000", async () => {
    await render();
    fireEvent.click(screen.getByRole("button", { name: /· Period: / }));
    const sheet = screen.getByRole("dialog", { name: "Period" });
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Custom range" }),
    );
    fireEvent.change(within(sheet).getByRole("textbox", { name: "From" }), {
      target: { value: "1999-12-31" },
    });
    expect(
      within(sheet).getByText("Choose dates from 1 January 2000 to today."),
    ).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "Apply" })).toBeDisabled();
  });
});

it("renders Thai first", async () => {
  server.answers["dashboard/quality:summary"] = () => quality();
  await render(undefined, "th");
  expect(
    screen.getByRole("heading", { level: 1, name: "แดชบอร์ดสินค้าคงคลัง" }),
  ).toBeVisible();
  expect(
    within(region("ต้องทำตอนนี้")).getByRole("button", {
      name: "เลยกำหนด นานสุด 12 วัน 3 งาน",
    }),
  ).toBeVisible();
  expect(screen.getByRole("tab", { name: /^การส่ง/ })).toBeVisible();

  fireEvent.click(tab("สถิติ"));
  await flushQueries();
  expect(screen.getByText("คุณภาพข้อมูล")).toBeVisible();
  expect(screen.getByText("อ่านวันส่งได้")).toBeVisible();
});
