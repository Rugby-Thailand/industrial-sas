import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { getFunctionName } from "convex/server";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { jobScanRecordsPath } from "@/lib/navigation";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { getTestMutation } from "@tests/fixtures/convex-mutation";
import {
  finishedGoodsWorkspace,
  queryDenied,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../convex/model/dashboard/settings";
import { InventoryDashboardScreen } from "./InventoryDashboardScreen";

type Args = Record<string, unknown> & {
  filters?: { customerIds?: string[]; lateOnly?: boolean };
  period?: unknown;
};
type Answer = (args: Args) => unknown;

/** 10:00 on 12 December 2026 in Bangkok. */
const NOW = Date.UTC(2026, 11, 12, 3);
// IDs in the shape Convex gives them.
const SIAM = "k57a1siamsteel000000000000000001";
const EASTERN = "k57a1easternwire00000000000000002";
/** Shaped like an ID, but not a customer the backend knows. */
const GONE = "k57a1deletedcustomer0000000000003";
const BUILDING_A = "kd7b2buildinga000000000000000004";
const CUSTOMERS = [
  { id: SIAM, name: "Siam Steel" },
  { id: EASTERN, name: "Eastern Wire" },
];
const READ = "finishedGoods.dashboard.read";
const count = (value: number) => ({ count: value, capped: false });
const job = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  factoryOrder: `FO-${id}`,
  customerId: SIAM,
  customerName: "Siam Steel",
  partName: "Steel bracket",
  quantity: 10,
  deliveryOn: "2026-12-02",
  daysLate: 10,
  scannedOn: "2026-08-01",
  daysInStock: 133,
  buildingId: null,
  zoneId: null,
  location: "A3",
  storageFormat: "PALLET",
  ...extra,
});
const zone = (
  code: string,
  pct: number,
  extra: Record<string, unknown> = {},
) => ({
  id: `zone-${code}`,
  locationId: `location-${code}`,
  buildingId: BUILDING_A,
  floorId: "floor-a",
  code,
  label: code,
  xMm: 0,
  yMm: 0,
  widthMm: 1000,
  depthMm: 1000,
  storageCondition: null,
  pct,
  held: 2,
  full: pct >= 95,
  daysFull: pct >= 95 ? 3 : 0,
  recordedDays: 7,
  ...extra,
});

function defaults(): Record<string, Answer> {
  return {
    "dashboard/settings:get": () => ({
      settings: DEFAULT_DASHBOARD_SETTINGS,
      version: 0,
      timezone: "Asia/Bangkok",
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

const server = vi.hoisted(() => ({
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  /** Reads the authorization layer denies. */
  denied: new Set<string>(),
  warehouseId: "warehouse-a",
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    server.calls.push({ name, args: args as Record<string, unknown> });
    if (server.denied.has(name)) return queryDenied("request-1");
    const answer = server.answers[name];
    return answer
      ? querySuccess(answer(args as Record<string, unknown>))
      : undefined;
  },
  // The page itself writes nothing; a stray write fails the test.
  useMutation: getTestMutation,
}));
vi.mock("@clerk/nextjs", async (original) => ({
  ...(await original<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: "user-a" }),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => finishedGoodsWorkspace,
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(server.warehouseId),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.answers = defaults() as typeof server.answers;
  server.calls = [];
  server.denied = new Set();
  server.warehouseId = "warehouse-a";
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

function render(
  grants: readonly string[] | null = [READ, "finishedGoods.scanRecords.read"],
  locale: "en" | "th" = "en",
) {
  return renderWithIntl(
    <EffectiveGrantsProvider
      value={grants === null ? null : { ready: true, grantedCodes: grants }}
    >
      <InventoryDashboardScreen />
    </EffectiveGrantsProvider>,
    { finishedGoodsWorkflow: "inventoryDashboard", locale, workspace: false },
  );
}

const linkState = () => {
  const value = new URLSearchParams(location.search).get("d");
  return value ? JSON.parse(value) : null;
};
const region = (name: string) => screen.getByRole("region", { name });
const tab = (name: string) =>
  screen.getByRole("tab", { name: new RegExp(`^${name}`) });
async function nativeBack() {
  await act(async () => {
    history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
const lastArgs = (name: string) =>
  server.calls.filter((call) => call.name === name).at(-1)?.args;

describe("access", () => {
  it("waits for grants before deciding", () => {
    render(null);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading the dashboard…",
    );
    expect(server.calls).toEqual([]);
  });

  it("refuses the page without the dashboard Read and reads nothing", () => {
    render(["masterData.storageLayout.read"]);
    expect(
      screen.getByText("You can't open the inventory dashboard"),
    ).toBeVisible();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(server.calls).toEqual([]);
  });
});

describe("Today", () => {
  it("lists what needs action with what each number counts", () => {
    render();
    expect(
      screen.getByRole("heading", { level: 1, name: "Inventory dashboard" }),
    ).toBeVisible();
    expect(tab("Today")).toHaveAttribute("aria-selected", "true");
    const doNow = region("Do now");
    expect(within(doNow).getByText("Past delivery date")).toBeVisible();
    expect(within(doNow).getByText("3 jobs")).toBeVisible();
    expect(within(doNow).getByText("Most late: 12 days")).toBeVisible();
    expect(within(doNow).getByText("Zones 95%+ full")).toBeVisible();
    expect(within(doNow).getByText("Registered pallets: A3")).toBeVisible();
    expect(
      within(doNow).getByRole("link", {
        name: "Fix the dates in scanned records",
      }),
    ).toHaveAttribute("href", jobScanRecordsPath());
    expect(within(region("Jobs in stock")).getByText("10")).toBeVisible();
    expect(
      within(region("Jobs in stock")).getByText("jobs not shipped yet"),
    ).toBeVisible();
    expect(within(region("Space used")).getByText("69%")).toBeVisible();
    expect(
      within(region("Space used")).getByText(
        "of zone floor, by registered pallets",
      ),
    ).toBeVisible();
    // Late (3) plus full zones (1).
    expect(tab("Today")).toHaveAccessibleName("Today 4 alerts");
    expect(lastArgs("dashboard/alerts:summary")).toEqual({
      warehouseId: "warehouse-a",
      today: "2026-12-12",
      filters: {},
    });
  });

  it("is honest about capped counts", () => {
    const base = server.answers["dashboard/alerts:summary"]!;
    server.answers["dashboard/alerts:summary"] = (args) => ({
      ...(base(args) as object),
      late: { count: 2000, capped: true, veryLate: null, mostDaysLate: 40 },
      dueSoon: { count: null, capped: true },
    });
    render();
    const doNow = region("Do now");
    expect(within(doNow).getByText("2,000+ jobs")).toBeVisible();
    expect(within(doNow).getByText("Too many to count")).toBeVisible();
    expect(
      within(doNow).getByText("Too many to count. Narrow the filters."),
    ).toBeVisible();
  });

  it("leaves Space out when the warehouse has no registered pallets", () => {
    const base = server.answers["dashboard/space:zones"]!;
    server.answers["dashboard/space:zones"] = (args) => ({
      ...(base(args) as object),
      hasPlacements: false,
      zones: [zone("A1", 0, { held: 0 })],
    });
    render();
    expect(screen.queryByRole("tab", { name: /^Space/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Space used" })).toBeNull();
    expect(within(region("Do now")).queryByText("Zones 95%+ full")).toBeNull();
  });
});

describe("Delivery", () => {
  it("shows late jobs, the pick list and who leaves goods late", () => {
    render();
    fireEvent.click(tab("Delivery"));
    expect(linkState()).toEqual({ tab: "delivery" });
    expect(within(region("Late")).getByText("3")).toBeVisible();
    expect(
      within(region("Late")).getByText("jobs past their delivery date"),
    ).toBeVisible();
    const late = region("Late jobs");
    expect(within(late).getByText("FO-1")).toBeVisible();
    expect(within(late).getByText("12 days late")).toBeVisible();
    const soon = region("Ship in the next 3 days");
    expect(within(soon).getByText("Today")).toBeVisible();
    expect(within(soon).getByText("In 2 days")).toBeVisible();
    expect(within(soon).getByText("Eastern Wire (1)")).toBeVisible();
    const how = region("How late?");
    expect(within(how).getByText("1–7 days late")).toBeVisible();
    expect(within(how).getByText("Over 7 days late")).toBeVisible();
    fireEvent.click(within(how).getByRole("button", { name: "Show as table" }));
    expect(within(how).getByRole("table")).toBeVisible();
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
  it("ranks the fullest zones by registered pallets", () => {
    render();
    fireEvent.click(tab("Space"));
    const list = region("Fullest zones");
    expect(within(list).getByText("98%")).toBeVisible();
    expect(
      within(list).getByText("Collecting history since 5 Dec."),
    ).toBeVisible();
    expect(within(region("Zones 95%+ full")).getByText("1")).toBeVisible();
  });

  it("opens a linked Space tab with its empty state when nothing is placed", () => {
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
    render();
    expect(tab("Space")).toHaveAttribute("aria-selected", "true");
    expect(
      within(region("Fullest zones")).getByText("No registered pallets yet"),
    ).toBeVisible();
    expect(
      within(region("Space map")).getByText("No registered pallets yet"),
    ).toBeVisible();
  });

  it("fills each zone of the map to the floor its registered pallets use", () => {
    render();
    fireEvent.click(tab("Space"));
    const map = region("Space map");
    expect(
      within(map).getByRole("group", {
        name: "Floor plan of Building A: zones filled to the floor registered pallets use",
      }),
    ).toBeVisible();
    expect(
      within(map).getByRole("button", {
        name: "A3: 98% of floor used by registered pallets, full",
      }),
    ).toBeVisible();
    expect(
      within(map).getByRole("button", {
        name: "A1: 40% of floor used by registered pallets",
      }),
    ).toBeVisible();
    fireEvent.click(within(map).getByRole("button", { name: "Often full" }));
    expect(
      within(map).getByRole("button", {
        name: "A3: full on 12 of the last 30 days",
      }),
    ).toBeVisible();
    expect(
      within(map).getByRole("button", {
        name: "A1: full on 0 of the last 30 days",
      }),
    ).toBeVisible();
  });

  it("opens a zone's sheet from the map and closes it with Back", async () => {
    render([
      READ,
      "finishedGoods.scanRecords.read",
      "masterData.storageLayout.read",
    ]);
    fireEvent.click(tab("Space"));
    expect(server.calls.some((call) => call.name.endsWith(":zone"))).toBe(
      false,
    );
    const a3 = within(region("Space map")).getByRole("button", {
      name: "A3: 98% of floor used by registered pallets, full",
    });
    a3.focus();
    fireEvent.keyDown(a3, { key: "Enter" });
    const sheet = await screen.findByRole("dialog", { name: "Zone A3" });
    expect(lastArgs("dashboard/spaceInsights:zone")).toEqual({
      warehouseId: "warehouse-a",
      today: "2026-12-12",
      filters: {},
      zoneId: "zone-A3",
    });
    expect(within(sheet).getByText("98%")).toBeVisible();
    expect(within(sheet).getByText("FO-9")).toBeVisible();
    expect(within(sheet).getByText("Siam Steel · 2 jobs")).toBeVisible();
    expect(
      within(sheet).getByRole("link", { name: "See jobs at this zone" }),
    ).toHaveAttribute(
      "href",
      jobScanRecordsPath({
        warehouseId: "warehouse-a",
        search: "",
        locationId: "location-A3",
      }),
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

  it("says what the floor use means, by which rule, and what to do", () => {
    render([READ, "masterData.storageLayout.read"]);
    fireEvent.click(tab("Space"));
    const insights = region("What it means");
    expect(
      within(insights).getByText("1 zone was full on 10+ of the last 30 days"),
    ).toBeVisible();
    expect(within(insights).getByText("A3 · 12 days")).toBeVisible();
    expect(
      within(insights).getByText(
        "Rule: at least 10 of the last 30 days at 95%+ of the floor, by registered pallets.",
      ),
    ).toBeVisible();
    expect(within(insights).getByText("Registered pallets")).toBeVisible();
    expect(
      within(insights).getByRole("link", { name: "Pallets in A3" }),
    ).toHaveAttribute("href", expect.stringContaining("location-A3"));
  });

  it("leaves out insight actions the user can't open", () => {
    render();
    fireEvent.click(tab("Space"));
    const insights = region("What it means");
    expect(within(insights).getByText("A3 · 12 days")).toBeVisible();
    expect(within(insights).queryByRole("link")).toBeNull();
  });

  it("says when nothing stands out", () => {
    server.answers["dashboard/spaceInsights:history"] = () => ({
      ...(defaults()["dashboard/spaceInsights:history"]!({}) as object),
      oftenFull: [],
    });
    render();
    fireEvent.click(tab("Space"));
    expect(
      within(region("What it means")).getByText(
        "Nothing stands out right now.",
      ),
    ).toBeVisible();
  });
});

describe("Stats", () => {
  it("compares with the previous period and says when history started", () => {
    render();
    fireEvent.click(tab("Stats"));
    const performance = region("Delivery performance");
    expect(within(performance).getByText("75%")).toBeVisible();
    expect(
      within(performance).getByText(
        "Collecting history since 5 Dec; earlier days aren't counted.",
      ),
    ).toBeVisible();
    const flow = region("Jobs in vs shipped");
    expect(
      within(flow).getByRole("img", {
        name: "Line chart of jobs scanned in and jobs shipped: 5 in, 4 shipped in the period",
      }),
    ).toBeVisible();
    fireEvent.click(
      within(flow).getByRole("button", { name: "Show as table" }),
    );
    expect(within(flow).getAllByRole("row")).toHaveLength(9);
    expect(
      within(region("Jobs by time since scan")).getByText("Over 365 days"),
    ).toBeVisible();
    expect(
      within(region("Jobs by time since scan")).queryByText("As of 12 Dec"),
    ).toBeNull();
  });

  it("shows the collecting-history state before history starts", () => {
    const base = server.answers["dashboard/stats:range"]!;
    server.answers["dashboard/stats:range"] = (args) => ({
      ...(base(args) as object),
      historyStartedOn: null,
      totals: {},
      days: [],
    });
    render();
    expect(
      within(region("Shipped on time")).getByText(
        "Daily history hasn't started yet. Stats count from the day it starts.",
      ),
    ).toBeVisible();
  });
});

describe("period", () => {
  it("steps by month, never past today, and tags live widgets", () => {
    render();
    const period = () => screen.getByRole("button", { name: /^Period: / });
    expect(period()).toHaveTextContent("December 2026 · to date");
    expect(screen.getByRole("button", { name: "Next period" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
    expect(period()).toHaveTextContent("November 2026");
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
    render();
    fireEvent.click(screen.getByRole("button", { name: /^Period: / }));
    const sheet = screen.getByRole("dialog", { name: "Period" });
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
    expect(screen.getByRole("button", { name: /^Period: / })).toHaveTextContent(
      /26 Oct.*25 Nov/,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Period: / }));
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

describe("filters in the link", () => {
  it("applies filters through the sheet with a live count, and Back restores the view", async () => {
    render();
    const start = history.state.appNavigationIndex;
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    let sheet = screen.getByRole("dialog", { name: "Filters" });
    expect(
      within(sheet).getByRole("button", { name: "Show 10 jobs" }),
    ).toBeVisible();
    fireEvent.click(within(sheet).getByRole("button", { name: "Siam Steel" }));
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
    sheet = screen.getByRole("dialog", { name: "Filters" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Siam Steel" }));
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Late jobs only" }),
    );
    fireEvent.click(
      within(sheet).getByRole("button", { name: /^Show \d+ jobs$/ }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull(),
    );
    expect(linkState()).toEqual({ customers: [SIAM], lateOnly: true });
    expect(location.search).toContain("other=keep");
    expect(location.hash).toBe("#top");
    expect(
      screen.getByRole("button", { name: "Remove filter: Siam Steel" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Filters (2)" })).toBeVisible();
    expect(lastArgs("dashboard/alerts:summary")?.filters).toEqual({
      customerIds: [SIAM],
      lateOnly: true,
    });
    expect(within(region("Do now")).getByText("Filtered")).toBeVisible();

    await nativeBack();
    await waitFor(() => expect(linkState()).toBeNull());
    expect(
      screen.queryByRole("button", { name: "Remove filter: Siam Steel" }),
    ).toBeNull();
    expect(location.search).toBe("?other=keep");
    expect(location.hash).toBe("#top");
  });

  it("keeps a direct link's tab, filters, query and hash", () => {
    const linked = { tab: "delivery", customers: [EASTERN] };
    history.replaceState(
      { appNavigationIndex: 0 },
      "",
      `/en/finished-goods/dashboard?d=${encodeURIComponent(JSON.stringify(linked))}&other=keep#top`,
    );
    render();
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
  it("tags only numbers the filter narrows and keeps unfiltered zones out of the badge", () => {
    openLink({ customers: [SIAM] });
    render();
    expect(within(region("Do now")).getByText("Filtered")).toBeVisible();
    expect(
      within(region("Do now")).getByText(
        "The customer filter doesn't apply here.",
      ),
    ).toBeVisible();
    const space = region("Space used");
    expect(within(space).queryByText("Filtered")).toBeNull();
    expect(
      within(space).getByText("The customer filter doesn't apply here."),
    ).toBeVisible();
    // Daily history is kept per customer.
    expect(
      within(region("Shipped on time")).getByText("Filtered"),
    ).toBeVisible();
    // Late jobs (3) only: the full zone ignores the customer filter.
    expect(tab("Today")).toHaveAccessibleName("Today 3 alerts");
  });

  it("counts full zones in the badge when only the building filter is on", () => {
    openLink({ buildings: [BUILDING_A] });
    render();
    expect(within(region("Space used")).getByText("Filtered")).toBeVisible();
    expect(tab("Today")).toHaveAccessibleName("Today 4 alerts");
    fireEvent.click(tab("Space"));
    expect(
      within(region("Zones 95%+ full")).getByText("Filtered"),
    ).toBeVisible();
  });

  it("marks the Today badge when the zone read was capped", () => {
    const base = server.answers["dashboard/alerts:summary"]!;
    server.answers["dashboard/alerts:summary"] = (args) => ({
      ...(base(args) as object),
      fullZones: { count: 0, codes: [], occupancyReady: true, capped: true },
    });
    render();
    expect(tab("Today")).toHaveAccessibleName("Today Too many alerts to count");
    expect(tab("Delivery")).toHaveAccessibleName("Delivery 3 alerts");
  });

  it("marks a badge it cannot count", () => {
    const base = server.answers["dashboard/alerts:summary"]!;
    server.answers["dashboard/alerts:summary"] = (args) => ({
      ...(base(args) as object),
      late: { count: null, capped: true, veryLate: null, mostDaysLate: null },
    });
    openLink({ lateOnly: true });
    render();
    expect(tab("Today")).toHaveAccessibleName("Today Too many alerts to count");
    expect(tab("Delivery")).toHaveAccessibleName(
      "Delivery Too many alerts to count",
    );
  });
});

describe("widget reads that fail", () => {
  it("says 2,000+ only when no filter is on", () => {
    server.answers["dashboard/stock:aging"] = () => ({
      ok: false,
      code: "TOO_MANY_ROWS",
    });
    render();
    expect(within(region("Jobs in stock")).getByText("2,000+")).toBeVisible();
    cleanup();
    openLink({ customers: [SIAM] });
    render();
    const stock = region("Jobs in stock");
    expect(within(stock).getByText("—")).toBeVisible();
    expect(
      within(stock).getByText("Too many to count. Narrow the filters."),
    ).toBeVisible();
  });

  it("keeps a widget's frame when its read is refused or denied", () => {
    server.denied.add("dashboard/stats:range");
    render();
    expect(
      within(region("Shipped on time")).getByRole("alert"),
    ).toHaveTextContent("You can't see this. Request ID: request-1");
    expect(within(region("Do now")).getByText("3 jobs")).toBeVisible();
    cleanup();
    server.denied.clear();
    server.answers["dashboard/stats:range"] = () => ({
      ok: false,
      code: "RANGE_TOO_LARGE",
    });
    render();
    expect(
      within(region("Average days in stock")).getByText(
        "This period is too long. Choose 366 days or fewer.",
      ),
    ).toBeVisible();
  });
});

describe("filter IDs from a link", () => {
  it("leaves out malformed and unknown IDs and never writes them back", () => {
    const goneBuilding = "kd7b2gonebuilding000000000000005";
    openLink({
      tab: "delivery",
      customers: [SIAM, "abc", "<b>x</b>", GONE],
      buildings: [BUILDING_A, goneBuilding],
    });
    render();
    expect(
      screen.getAllByRole("button", { name: /^Remove filter: / }),
    ).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Remove filter: Siam Steel" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Remove filter: Building A" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Filters (2)" })).toBeVisible();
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
  it("keeps each warehouse's own view", () => {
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
    fireEvent.click(tab("Delivery"));
    expect(lastArgs("dashboard/delivery:soon")?.warehouseId).toBe(
      "warehouse-a",
    );
    server.warehouseId = "warehouse-b";
    view.rerender(ui());
    expect(tab("Today")).toHaveAttribute("aria-selected", "true");
    expect(lastArgs("dashboard/alerts:summary")?.warehouseId).toBe(
      "warehouse-b",
    );
    server.warehouseId = "warehouse-a";
    view.rerender(ui());
    expect(tab("Delivery")).toHaveAttribute("aria-selected", "true");
  });
});

describe("period edges", () => {
  it("offers next year's cut-off cycle once it has started in late December", async () => {
    vi.mocked(Date.now).mockReturnValue(Date.UTC(2026, 11, 27, 3));
    render();
    fireEvent.click(screen.getByRole("button", { name: /^Period: / }));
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

  it("refuses a custom range that starts before 2000", () => {
    render();
    fireEvent.click(screen.getByRole("button", { name: /^Period: / }));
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

it("renders Thai first", () => {
  render(undefined, "th");
  expect(
    screen.getByRole("heading", { level: 1, name: "แดชบอร์ดสินค้าคงคลัง" }),
  ).toBeVisible();
  expect(within(region("ต้องทำตอนนี้")).getByText("3 งาน")).toBeVisible();
  expect(screen.getByRole("tab", { name: /^การส่ง/ })).toBeVisible();
});
