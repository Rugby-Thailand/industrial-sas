import { cleanup, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { EntryCounts, StandsInForTime } from "@/components/shell/entryCounts";
import {
  CUSTOMER_LINE_PERMISSION,
  ORDER_PERMISSION,
  SALES_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";
import type { QuickMenuKey } from "../../../convex/model/home/quickMenu";
import { DashboardRecent } from "./DashboardRecent";
import { DashboardWaiting } from "./DashboardWaiting";

const PLANNER = ["masterData.warehouse.read", "masterData.storageLayout.read"];
const CUSTOMERS = ["masterData.customer.read", "masterData.customer.manage"];
const TODAY = "2026-12-30";

const mocks = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  calls: {} as Record<string, unknown>,
  granted: [] as string[],
  authenticated: true,
  readiness: "READY_TO_QUERY",
  warehouse: "wh-1" as string | undefined,
  hr: "READY",
  recent: vi.fn(),
}));
vi.mock("@/lib/convex/react", () => ({
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    const name = getFunctionName(query);
    mocks.calls[name] = args;
    return args === "skip"
      ? { status: "pending" }
      : (mocks.answers[name] ?? { status: "pending" });
  },
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    authenticated: mocks.authenticated,
    readiness: { kind: mocks.readiness },
    selectedWarehouseId: mocks.warehouse,
    organization: { timezone: "Asia/Bangkok" },
  }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({ status: mocks.hr, permissions: [] }),
}));
vi.mock("@/components/shell/search/useGrantedPermissions", () => ({
  useGrantedPermissions: () => mocks.granted,
}));
vi.mock("@/hooks/useBusinessClock", () => ({
  useBusinessDate: () => TODAY,
  useBusinessClock: () => ({ today: TODAY, weekday: "WED", time: "12:00" }),
}));
vi.mock("@/components/shell/search/recent", () => ({
  useRecentDestinations: mocks.recent,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const ok = (value: unknown) => ({
  status: "success",
  data: { ok: true, value },
});
const FLOOR = "stock/floor:today";
const ROAD = "stock/road:due";
const DUE = "customers/due:listDueCustomers";
const NAMES = "customers/linking:reviewSummary";
const CHATS = "customerLine/chats:counts";
const PROBLEMS = "customers/problems:waitingCount";
const QUOTATIONS = "sales/reads:waitingCount";
const ORDERS = "sales/ordersReads:waitingCount";
const floor = (over: object = {}) =>
  ok({
    pack: { jobs: 11, more: false },
    store: { pallets: 16, more: false },
    load: { pallets: 26, late: 8, more: false },
    jobs: { today: 4, late: 3, more: false },
    fetch: null,
    ...over,
  });
const road = (times: readonly string[] = [], moreAt?: string) => {
  const at = (time: string) => Date.parse(`${time}:00+07:00`);
  return ok({ times: times.map(at), moreAt: moreAt ? at(moreAt) : null });
};
const due = (dueCustomerCount: number, complete = true) =>
  ok({ customers: [], dueCustomerCount, complete });
const names = (unresolvedNameCount: number, canReview = true) =>
  ok({ canReview, unresolvedNameCount, hasMore: false });
const NOTHING = floor({
  pack: { jobs: 0, more: false },
  store: { pallets: 0, more: false },
  load: { pallets: 0, late: 0, more: false },
  jobs: { today: 0, late: 0, more: false },
});

const EVERY: readonly QuickMenuKey[] = [
  "planner.palletFloor",
  "planner.palletJobs",
  "planner.customers",
  "hr.approvals",
];
const ui = (
  available: readonly QuickMenuKey[] = EVERY,
  {
    ready = true,
    approvals = 0,
    asked = true,
  }: { ready?: boolean; approvals?: number; asked?: boolean } = {},
) => (
  <StandsInForTime.Provider value={asked ? false : undefined}>
    <EntryCounts.Provider
      value={approvals ? { "hr.approvals": approvals } : {}}
    >
      <DashboardWaiting available={available} ready={ready} />
    </EntryCounts.Provider>
  </StandsInForTime.Provider>
);
const show = (...args: Parameters<typeof ui>) =>
  renderWithIntl(ui(...args), { locale: "en", preserveProviders: true });
const lines = () =>
  screen
    .queryAllByRole("link")
    .map((link) => [link.getAttribute("href"), link.textContent]);
const rooms = () => document.querySelectorAll("[data-home-waiting-room]");

beforeEach(() => {
  mocks.answers = {
    ...{ [FLOOR]: floor(), [ROAD]: road() },
    ...{ [DUE]: due(6), [NAMES]: names(1) },
  };
  mocks.calls = {};
  mocks.granted = [...PLANNER, ...CUSTOMERS];
  mocks.authenticated = true;
  mocks.readiness = "READY_TO_QUERY";
  mocks.warehouse = "wh-1";
  mocks.hr = "READY";
});
afterEach(cleanup);

it("says what waits, one line per module, and opens the page with that work", () => {
  show(EVERY, { approvals: 1 });
  expect(lines()).toEqual([
    [
      "/storage-map/floor",
      "Pallets11 to pack · 16 to store · 26 to load 8 late",
    ],
    ["/storage-map/jobs", "Pallet jobs4 leave today 3 late"],
    [
      expect.stringMatching(/^\/master-data\/customers\?customers=/),
      "Customers6 with jobs due · 1 name to link",
    ],
    ["/hr/approvals", "Approvals1 waits for you"],
  ]);
  expect(mocks.calls[FLOOR]).toEqual({ warehouseId: "wh-1", today: TODAY });
  expect(mocks.calls[DUE]).toEqual({ today: TODAY, summaryOnly: true });
});

it("leaves out what does not wait, and the whole list when nothing does", () => {
  mocks.answers[FLOOR] = floor({
    pack: { jobs: 0, more: false },
    store: null,
    load: { pallets: 1, late: 0, more: false },
    jobs: { today: 0, late: 2, more: false },
  });
  mocks.answers[DUE] = due(0);
  const view = show();
  expect(lines()).toEqual([
    ["/storage-map/floor", "Pallets1 to load"],
    ["/storage-map/jobs", "Pallet jobs 2 late"],
    // Only names wait, so the line opens their page.
    ["/master-data/customers/review", "Customers1 name to link"],
  ]);
  mocks.answers = {
    [FLOOR]: NOTHING,
    [ROAD]: road(),
    [DUE]: due(0),
    [NAMES]: names(0),
  };
  view.rerender(ui());
  expect(screen.queryByRole("region")).toBeNull();
});

it("counts only the trucks that should be there by now, and opens their page", () => {
  mocks.answers = {
    [FLOOR]: NOTHING,
    [ROAD]: road(),
    [DUE]: due(0),
    [NAMES]: names(0),
  };
  mocks.answers[ROAD] = road([
    ...[`2026-12-28T09:00`, `${TODAY}T12:00`],
    `${TODAY}T12:01`,
  ]);
  const view = show();
  expect(lines()).toEqual([["/storage-map/arrive", "On the road 2 late"]]);
  expect(mocks.calls[ROAD]).toEqual({ warehouseId: "wh-1", today: TODAY });
  // A plus says that more are late, and not that more come today.
  mocks.answers[ROAD] = road([`2026-12-28T09:00`], `${TODAY}T12:00`);
  view.rerender(ui());
  expect(lines()).toEqual([["/storage-map/arrive", "On the road 1+ late"]]);
  mocks.answers[ROAD] = road([`2026-12-28T09:00`], `${TODAY}T18:00`);
  view.rerender(ui());
  expect(lines()).toEqual([["/storage-map/arrive", "On the road 1 late"]]);
  // What is not late yet waits for nobody.
  mocks.answers[ROAD] = road([`${TODAY}T12:01`]);
  view.rerender(ui());
  expect(lines()).toEqual([]);
});

it("marks a count that stopped early with a plus", () => {
  mocks.answers[FLOOR] = floor({ store: { pallets: 1499, more: true } });
  mocks.answers[DUE] = due(100, false);
  show();
  expect(screen.getByText(/1,499\+ to store/)).toBeVisible();
  expect(screen.getByText(/100\+ with jobs due/)).toBeVisible();
});

it("marks the jobs that may be more, and never a late count that is whole", () => {
  mocks.answers[FLOOR] = floor({ jobs: { today: 40, late: 460, more: true } });
  const view = show();
  expect(lines()[1]![1]).toBe("Pallet jobs40+ leave today 460 late");
  mocks.answers[FLOOR] = floor({ jobs: { today: 0, late: 500, more: true } });
  view.rerender(ui());
  expect(lines()[1]![1]).toBe("Pallet jobs 500+ late");
});

it("says that the trucks on the road could not be counted", () => {
  mocks.answers = { [FLOOR]: NOTHING, [DUE]: due(0), [NAMES]: names(0) };
  mocks.answers[ROAD] = { status: "error", error: new Error("offline") };
  const view = show();
  const unknown = [["/storage-map/arrive", "On the roadCould not be counted"]];
  expect(lines()).toEqual(unknown);
  // Nobody is asked about those that were read, and the next one is late.
  mocks.answers[ROAD] = road([], `2026-12-28T09:00`);
  view.rerender(ui());
  expect(lines()).toEqual(unknown);
});

it.each([DUE, NAMES])(
  "says that the customers could not be counted when %s fails",
  (failed) => {
    mocks.answers = {
      [FLOOR]: NOTHING,
      [ROAD]: road(),
      [DUE]: due(0),
      [NAMES]: names(0),
    };
    mocks.answers[failed] = { status: "error", error: new Error("offline") };
    show();
    expect(lines()).toEqual([
      ["/master-data/customers", "CustomersCould not be counted"],
    ]);
  },
);

it("reads and shows only what the reader may open", () => {
  mocks.granted = [];
  const view = show([]);
  expect(mocks.calls).toEqual({
    [FLOOR]: "skip",
    [ROAD]: "skip",
    [DUE]: "skip",
    [NAMES]: "skip",
    [CHATS]: "skip",
    [PROBLEMS]: "skip",
    [QUOTATIONS]: "skip",
    [ORDERS]: "skip",
  });
  expect(screen.queryByRole("region")).toBeNull();
  // Somebody named on a flow has no permission of their own.
  view.rerender(ui([], { approvals: 2 }));
  expect(lines()).toEqual([["/hr/approvals", "Approvals2 wait for you"]]);
  // Customers without the warehouse: both counts come from its records.
  mocks.granted = CUSTOMERS;
  view.rerender(ui(["planner.customers"]));
  expect(screen.queryByRole("region")).toBeNull();
  // Whoever may not link names is not told about them.
  mocks.granted = [...PLANNER, CUSTOMERS[0]!];
  view.rerender(ui());
  expect(mocks.calls[NAMES]).toBe("skip");
  expect(screen.getByText("6 with jobs due")).toBeVisible();
});

it("keeps room for a line until its count is known", () => {
  mocks.readiness = "LOADING";
  mocks.hr = "LOADING";
  const view = show(EVERY, { ready: false });
  expect(rooms()).toHaveLength(5);
  expect(lines()).toEqual([]);
  mocks.readiness = "READY_TO_QUERY";
  mocks.hr = "READY";
  mocks.answers[DUE] = { status: "pending" };
  view.rerender(ui(EVERY, { asked: false }));
  expect(lines()).toHaveLength(2);
  expect(rooms()).toHaveLength(2);
  mocks.answers[DUE] = due(6);
  view.rerender(ui());
  expect(lines()).toHaveLength(3);
  expect(rooms()).toHaveLength(0);
});

it("says that the pallets could not be counted, and keeps the other lines", () => {
  mocks.answers[FLOOR] = { status: "error", error: new Error("offline") };
  show();
  expect(lines()[0]).toEqual([
    "/storage-map/floor",
    "PalletsCould not be counted",
  ]);
  expect(lines()).toHaveLength(2);
});

it("shows nothing of the warehouse without a chosen one", () => {
  mocks.warehouse = undefined;
  mocks.granted = PLANNER;
  show(["planner.palletFloor", "planner.palletJobs"]);
  expect(mocks.calls[FLOOR]).toBe("skip");
  expect(screen.queryByRole("region")).toBeNull();
});

it("counts the problems the reader looks after, and opens those", () => {
  mocks.answers[PROBLEMS] = ok({ count: 2, more: false });
  // Nobody needs the warehouse for them.
  mocks.granted = [CUSTOMERS[0]!];
  const view = show(["planner.customerProblems"]);
  expect(lines()).toEqual([
    [
      "/master-data/customers/problems?mine=1",
      "Customer problems2 wait for you",
    ],
  ]);
  mocks.answers[PROBLEMS] = { status: "error", error: new Error("offline") };
  view.rerender(ui(["planner.customerProblems"]));
  expect(lines()[0]![1]).toBe("Customer problemsCould not be counted");
  mocks.answers[PROBLEMS] = ok({ count: 0, more: false });
  view.rerender(ui(["planner.customerProblems"]));
  expect(screen.queryByRole("region")).toBeNull();
});

it("counts orders for the Planner, and no quotations", () => {
  mocks.answers[ORDERS] = ok({ count: 100, more: true });
  mocks.granted = [ORDER_PERMISSION.plan];
  show(["sales.orders"]);
  expect(lines()).toEqual([["/sales/orders", "Orders100+ wait for you"]]);
  expect(mocks.calls[QUOTATIONS]).toBe("skip");
});

it("counts quotations only for somebody with a step in them", () => {
  mocks.answers[QUOTATIONS] = ok({ count: 2, more: false });
  mocks.granted = [];
  const view = show([]);
  expect(mocks.calls[QUOTATIONS]).toBe("skip");
  expect(mocks.calls[ORDERS]).toBe("skip");
  mocks.granted = [SALES_PERMISSION.cost];
  view.rerender(ui(["sales.quotations"]));
  expect(lines()).toEqual([["/sales/quotations", "Quotations2 wait for you"]]);
  mocks.answers[QUOTATIONS] = ok({ count: 0, more: false });
  view.rerender(ui(["sales.quotations"]));
  expect(screen.queryByRole("region")).toBeNull();
});

it("counts the customers who wait for an answer, only for who may give one", () => {
  mocks.answers[CHATS] = ok({
    needsYou: { count: 50, more: true },
    followUp: { count: 7, more: false },
  });
  mocks.granted = [CUSTOMERS[0]!, CUSTOMER_LINE_PERMISSION.read];
  const view = show([]);
  expect(mocks.calls[CHATS]).toBe("skip");
  expect(screen.queryByRole("region")).toBeNull();
  mocks.granted = [...mocks.granted, CUSTOMER_LINE_PERMISSION.send];
  view.rerender(ui([]));
  expect(lines()).toEqual([
    ["/master-data/customers/line", "Customer chats50+ wait for you"],
  ]);
  mocks.answers[CHATS] = { status: "error", error: new Error("offline") };
  view.rerender(ui([]));
  expect(lines()).toEqual([
    ["/master-data/customers/line", "Customer chatsCould not be counted"],
  ]);
  mocks.answers[CHATS] = ok({
    needsYou: { count: 0, more: false },
    followUp: { count: 7, more: false },
  });
  view.rerender(ui([]));
  expect(screen.queryByRole("region")).toBeNull();
});

it("waits for sign-in before asking the sales counts, and counts without warehouse access", () => {
  mocks.authenticated = false;
  mocks.readiness = "LOADING";
  mocks.granted = [SALES_PERMISSION.contact, ORDER_PERMISSION.plan];
  mocks.answers[QUOTATIONS] = ok({ count: 3, more: false });
  mocks.answers[ORDERS] = ok({ count: 1, more: false });
  const both: readonly QuickMenuKey[] = ["sales.quotations", "sales.orders"];
  const view = show(both, { ready: false });
  expect(mocks.calls[QUOTATIONS]).toBe("skip");
  expect(mocks.calls[ORDERS]).toBe("skip");
  expect(rooms()).toHaveLength(2);
  expect(lines()).toEqual([]);

  mocks.readiness = "SIGN_IN_REQUIRED";
  view.rerender(ui(both, { ready: true }));
  expect(mocks.calls[QUOTATIONS]).toBe("skip");
  expect(mocks.calls[ORDERS]).toBe("skip");
  expect(screen.queryByRole("region")).toBeNull();

  // A sales-only member has no warehouse access, so workspace readiness is DENIED.
  mocks.authenticated = true;
  mocks.readiness = "DENIED";
  view.rerender(ui(both, { ready: true }));
  expect(mocks.calls[QUOTATIONS]).toEqual({});
  expect(mocks.calls[ORDERS]).toEqual({});
  expect(lines()).toEqual([
    ["/sales/quotations", "Quotations3 wait for you"],
    ["/sales/orders", "Orders1 waits for you"],
  ]);
});

it("only shows recent destinations still available to the current member", () => {
  mocks.recent.mockReturnValue([
    "hr.settings",
    "hr.today",
    "planner.finishedGoods",
  ]);
  const intl = { locale: "en" as const, preserveProviders: true };
  const view = renderWithIntl(
    <DashboardRecent availableKeys={["planner.finishedGoods"]} />,
    intl,
  );
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/finished-goods");
  view.rerender(<DashboardRecent availableKeys={[]} />);
  expect(screen.queryByRole("heading")).toBeNull();
});
