import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import {
  cloneElement,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";

const mocks = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  active: new Set<string>(),
  workspaceAuthenticated: true,
  identity: {
    isLoaded: true,
    userId: "user-a" as string | undefined,
    orgId: "org-a" as string | null | undefined,
    sessionId: "session-a" as string | undefined,
  },
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    if (args === "skip") return { status: "pending" };
    const name = getFunctionName(query);
    mocks.active.add(name);
    const result = mocks.queries.get(name);
    const data = typeof result === "function" ? result(args) : result;
    if (data instanceof Error) return { status: "error", error: data };
    return data === undefined
      ? { status: "pending" }
      : { status: "success", data };
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    mocks.active.add(name);
    const result = mocks.queries.get(name);
    return typeof result === "function" ? result(args) : result;
  },
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  // Purchasing needs sign-in only: no warehouse is selected or readable.
  useWorkspace: () => ({
    readiness: mocks.workspaceAuthenticated
      ? { kind: "DENIED", requestId: "r" }
      : { kind: "LOADING" },
    authenticated: mocks.workspaceAuthenticated,
    loading: !mocks.workspaceAuthenticated,
    denied: true,
    failed: false,
    permissionsReady: false,
    navigationPermissions: [],
    warehouses: [],
  }),
}));
function subscribeToTestUrl(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener("test-url-navigation", listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("test-url-navigation", listener);
  };
}
// Unanswered command IDs are kept per organization and member.
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => mocks.identity,
}));
vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        subscribeToTestUrl,
        () => window.location.search,
        () => "",
      ),
    ),
  usePathname: () => window.location.pathname,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    children,
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
    back: () => window.history.back(),
  }),
}));

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";
import { api } from "../../../convex/_generated/api";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { WorkspaceAccessBoundary } from "@/components/providers/WorkspaceAccessBoundary";
import { trackAppHistory } from "@/lib/browser/appHistory";
import OrderPage from "@/app/[locale]/(desktop)/purchasing/orders/[orderId]/page";
import { PurchaseOrderDetail } from "./PurchaseOrderDetail";
import { PurchaseRequestDetail } from "./PurchaseRequestDetail";
import { PurchasingHub } from "./PurchasingHub";

const ACCESS = getFunctionName(api.procurement.requests.access);
const LIST_MINE = getFunctionName(api.procurement.requests.listMine);
const LIST_ASSIGNED = getFunctionName(api.procurement.approvals.listAssigned);
const LIST_ORDERS = getFunctionName(api.procurement.orders.listQueue);
const ELIGIBLE_SUPPLIERS = getFunctionName(
  api.procurement.orders.listEligibleSuppliers,
);
const GET_RELEASE = getFunctionName(api.procurement.orders.getForRelease);
const GET_ORDER = getFunctionName(api.procurement.orders.get);
const GET_MINE = getFunctionName(api.procurement.requests.getMine);
const GET_ASSIGNED = getFunctionName(api.procurement.approvals.getAssigned);
const REQUEST_SOURCING = getFunctionName(
  api.procurement.orders.requestSourcing,
);
const CREATE_ORDER = api.procurement.orders.createDraft;
const SAVE_REVISION = api.procurement.orders.saveRevision;
const AUTHORIZE = api.procurement.orders.authorize;
const SEND = api.procurement.orders.recordManualSend;
const CANCEL = api.procurement.orders.cancelDraft;
const LIST_RECEIVING = getFunctionName(api.procurement.receipts.listReceiving);
const LIST_EXCEPTIONS = getFunctionName(
  api.procurement.receipts.listExceptions,
);
const FINANCE = getFunctionName(api.procurement.finance.list);
const GET_FINANCE = getFunctionName(api.procurement.finance.get);
const GET_RECEIPTS = getFunctionName(api.procurement.receipts.get);
const RECORD = api.procurement.receipts.record;
const CORRECT = api.procurement.receipts.correct;
const CANCEL_OUTSTANDING = api.procurement.receipts.cancelOutstanding;
const RESOLVE = api.procurement.receipts.resolveException;
const LIST_SENDS = getFunctionName(api.procurement.dispatch.listExceptions);
const RELEASE = api.procurement.dispatch.release;
const RETRY = api.procurement.dispatch.retry;
const RECONCILE = api.procurement.dispatch.reconcile;
const ACKNOWLEDGE = api.procurement.dispatch.acknowledge;

const ORIGIN = "/th/master-data/customers?q=kept#origin";
const HUB_ORIGIN = "/en/purchasing?view=orders#queue";
const ORDER_URL = "/en/purchasing/orders/po-1?tab=lines#copy";
const denied = { ok: false, requestId: "r", denial: {} };
const accepted = (id = "po-1") => ({
  ok: true,
  value: { ok: true, id, replayed: false },
});
const buyer = { userId: "u-3", name: "Buyer" };
const summary = {
  orderId: "po-1",
  number: "PO-000001",
  status: "ACTIVE",
  supplierName: "Siam Safety",
  currency: "THB",
  totalMinor: 60000,
  revision: 1,
  revisionStatus: "DRAFT",
  dispatchStatus: "NOT_SENT",
  nextAction: "AUTHORIZE",
  owner: buyer,
  updatedAt: 1,
};
const siamSafety = { supplierId: "s-1", name: "Siam Safety", currency: "THB" };
const queue = {
  demand: [
    {
      demandId: "d-1",
      purchaseRequestId: "pr-1",
      requestNumber: "PR-000001",
      lineKey: "L1",
      description: "Nitrile gloves",
      unit: "box",
      quantityScale: 0,
      approvedUnits: 100,
      openUnits: 100,
      unitPriceMinor: 1000,
      currency: "THB",
      department: "Production",
      destinationWarehouseId: "wh-alpha",
      destination: "Warehouse ALPHA",
    },
  ],
  orders: [summary],
  suppliers: [],
  isDone: true,
};
const line = (quantityUnits: number, unitPriceMinor: number) => ({
  lineKey: "L1",
  description: "Nitrile gloves",
  unit: "box",
  quantityScale: 0,
  quantityUnits,
  unitPriceMinor,
  discountBasisPoints: 0,
  taxRateBasisPoints: 0,
  netMinor: quantityUnits * unitPriceMinor,
  taxMinor: 0,
  amountMinor: quantityUnits * unitPriceMinor,
  sources: [
    {
      allocationId: "a-1",
      purchaseRequestId: "pr-1",
      requestNumber: "PR-000001",
      requestLineKey: "L1",
      quantityUnits,
    },
  ],
});
const revision = (
  number: number,
  extra: object = {},
  quantityUnits = 60,
  unitPriceMinor = 1000,
) => ({
  revision: number,
  supplier: { name: "Siam Safety", contactEmail: "sales@siam.example" },
  currency: "THB",
  destination: "Main warehouse",
  terms: {},
  lines: [line(quantityUnits, unitPriceMinor)],
  subtotalMinor: quantityUnits * unitPriceMinor,
  taxMinor: 0,
  totalMinor: quantityUnits * unitPriceMinor,
  preparedBy: buyer,
  preparedAt: 1,
  ...extra,
});
const detail = (order: object = {}, revisions = [revision(1)]) => ({
  ok: true,
  value: {
    order: { ...summary, ...order },
    destination: "Main warehouse",
    revisions,
    envelopes: [
      {
        purchaseRequestId: "pr-1",
        requestNumber: "PR-000001",
        approvedMinor: 100000,
        committedMinor: 60000,
        exceeded: false,
      },
    ],
  },
});

let stopHistory: (() => void) | undefined;
beforeEach(() => {
  window.history.replaceState({}, "", "/");
  window.sessionStorage.clear();
  window.localStorage.clear();
  mocks.workspaceAuthenticated = true;
  mocks.identity = {
    isLoaded: true,
    userId: "user-a",
    orgId: "org-a",
    sessionId: "session-a",
  };
  mocks.queries.clear();
  mocks.active.clear();
  mocks.queries.set(ACCESS, {
    ok: true,
    value: {
      permissions: ["procurement.sourcing.manage", "procurement.order.release"],
    },
  });
  mocks.queries.set(LIST_MINE, denied);
  mocks.queries.set(LIST_ASSIGNED, denied);
  mocks.queries.set(LIST_ORDERS, { ok: true, value: queue });
  mocks.queries.set(ELIGIBLE_SUPPLIERS, {
    ok: true,
    value: { items: [siamSafety], isDone: true },
  });
  mocks.queries.set(LIST_EXCEPTIONS, {
    ok: true,
    value: { items: [], isDone: true },
  });
  mocks.queries.set(LIST_SENDS, {
    ok: true,
    value: { items: [], isDone: true },
  });
  mocks.queries.set(GET_ORDER, detail());
  mocks.replace.mockReset();
  mocks.push.mockReset();
});
afterEach(() => {
  cleanup();
  stopHistory?.();
  stopHistory = undefined;
});

const render = (ui: ReactNode, locale: "en" | "th" = "en") =>
  renderWithIntl(<NavigationGuardProvider>{ui}</NavigationGuardProvider>, {
    locale,
    workspace: false,
    preserveProviders: true,
  });
const href = () =>
  window.location.pathname + window.location.search + window.location.hash;
function openFrom(origin: string, current: string) {
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", current);
}
function openDirectly(current: string) {
  window.history.replaceState({ appNavigationIndex: 0 }, "", current);
  stopHistory = trackAppHistory();
}
async function nativeBack() {
  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
async function nativeForward() {
  await act(async () => {
    const forwarded = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.forward();
    await forwarded;
  });
}
const renderOrder = () => render(<PurchaseOrderDetail orderId="po-1" />);

it.each([
  {
    role: "buyer",
    permissions: ["procurement.sourcing.manage"],
    initial: [GET_ORDER],
  },
  {
    role: "releaser",
    permissions: ["procurement.order.release"],
    initial: [GET_RELEASE],
  },
  {
    role: "finance",
    permissions: ["procurement.finance.read"],
    initial: [GET_FINANCE],
  },
  {
    role: "receiver",
    permissions: ["procurement.receipt.record"],
    initial: [GET_RECEIPTS],
  },
  {
    role: "finance and receiver",
    permissions: ["procurement.finance.read", "procurement.receipt.record"],
    initial: [GET_FINANCE],
  },
  {
    role: "buyer and release before finance",
    permissions: [
      "procurement.sourcing.manage",
      "procurement.order.release",
      "procurement.finance.read",
    ],
    initial: [GET_ORDER],
    fallback: GET_FINANCE,
  },
  {
    role: "release before finance",
    permissions: ["procurement.order.release", "procurement.finance.read"],
    initial: [GET_RELEASE],
    fallback: GET_FINANCE,
  },
  {
    role: "release before receiving",
    permissions: ["procurement.order.release", "procurement.receipt.record"],
    initial: [GET_RELEASE],
    fallback: GET_RECEIPTS,
  },
  {
    role: "requester only",
    permissions: ["procurement.request.own"],
    initial: [],
  },
  { role: "no grants", permissions: [], initial: [] },
])(
  "opens only eligible order detail reads for $role",
  async ({ permissions, initial, fallback }) => {
    openDirectly(ORDER_URL);
    mocks.queries.delete(ACCESS);
    mocks.queries.delete(GET_ORDER);
    const page = await OrderPage({
      params: Promise.resolve({ locale: "en", orderId: "po-1" }),
    });
    const view = render(page);
    expect([...mocks.active].filter((name) => name !== ACCESS)).toEqual([]);

    mocks.queries.set(ACCESS, { ok: true, value: { permissions } });
    const redraw = () =>
      view.rerender(
        <NavigationGuardProvider>{cloneElement(page)}</NavigationGuardProvider>,
      );
    redraw();
    const activated = [...mocks.active].filter((name) => name !== ACCESS);
    mocks.queries.set(GET_ORDER, denied);
    mocks.queries.set(GET_RELEASE, { ok: true, value: null });
    redraw();
    mocks.queries.set(GET_FINANCE, { ok: true, value: null });
    mocks.queries.set(GET_RECEIPTS, { ok: true, value: null });
    redraw();
    expect(
      screen.getByTestId(
        permissions.length ? "purchase-order-missing" : "purchasing-no-access",
      ),
    ).toBeVisible();
    const settled = [...mocks.active].filter((name) => name !== ACCESS);
    expect({ initial: activated, settled }).toEqual({
      initial,
      settled: fallback ? [...initial, fallback] : initial,
    });
  },
);

describe("Purchasing Orders queue", () => {
  it("shows loading until the initial identity resolves without opening a queue", () => {
    openDirectly(HUB_ORIGIN);
    mocks.workspaceAuthenticated = false;
    mocks.identity = {
      isLoaded: false,
      userId: undefined,
      orgId: undefined,
      sessionId: undefined,
    };
    const hub = render(<PurchasingHub />);
    expect(screen.getByTestId("panel-LOADING")).toBeVisible();
    expect([...mocks.active]).toEqual([]);

    mocks.workspaceAuthenticated = true;
    mocks.identity = {
      isLoaded: true,
      userId: "user-a",
      orgId: "org-a",
      sessionId: "session-a",
    };
    hub.rerender(
      <NavigationGuardProvider>
        <PurchasingHub />
      </NavigationGuardProvider>,
    );
    expect(
      screen.getByRole("checkbox", { name: /Order Nitrile/ }),
    ).toBeVisible();
    expect([...mocks.active]).toEqual([ACCESS, LIST_ORDERS]);
  });

  it("shows the buyer's Orders queue with owner and next action and replaces the hub entry when switching to it", async () => {
    openDirectly("/en/purchasing");
    mocks.queries.set(ACCESS, {
      ok: true,
      value: {
        permissions: [
          "procurement.request.own",
          "procurement.sourcing.manage",
          "procurement.order.release",
        ],
      },
    });
    mocks.queries.set(LIST_MINE, {
      ok: true,
      value: { items: [], isDone: true },
    });
    mocks.replace.mockImplementation((destination: string) => {
      window.history.replaceState(
        window.history.state,
        "",
        `/en${destination}`,
      );
      window.dispatchEvent(new Event("test-url-navigation"));
    });
    render(<PurchasingHub />);
    fireEvent.click(screen.getByRole("tab", { name: "Purchase orders (PO)" }));
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
      "/purchasing?view=orders",
      { scroll: false },
    );
    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: "Purchase orders (PO)" }),
      ).toHaveAttribute("aria-selected", "true"),
    );
    const order = screen.getByRole("link", { name: /PO-000001/ });
    expect(order).toHaveAttribute(
      "href",
      "/purchasing/orders/po-1?view=orders",
    );
    expect(within(order).getByText(/Next: authorize/)).toBeVisible();
    expect(within(order).getByText(/Owner: Buyer/)).toBeVisible();
    expect(within(order).getByText("Not sent")).toBeVisible();
    expect(screen.getByRole("link", { name: "PR-000001" })).toHaveAttribute(
      "href",
      "/purchasing/requests/pr-1",
    );
    expect(window.history.state.appNavigationIndex).toBe(0);
  });

  it("creates an order draft from selected approved lines and consumes its dialog entry", async () => {
    openFrom(ORIGIN, HUB_ORIGIN);
    const create = vi.fn().mockResolvedValue(accepted("po-2"));
    registerTestMutation(CREATE_ORDER, create);
    render(<PurchasingHub />);
    const open = screen.getByRole("button", { name: "Create order draft" });
    expect(open).toBeDisabled();
    const pick = screen.getByRole("checkbox", {
      name: "Order Nitrile gloves from PR-000001",
    });
    fireEvent.click(pick);
    fireEvent.click(open);
    const dialog = await screen.findByRole("dialog", {
      name: "Create an order draft",
    });
    // The order delivers to its request's warehouse; nothing is typed.
    expect(
      within(dialog).getByTestId("purchase-order-destination"),
    ).toHaveTextContent("Deliver to Warehouse ALPHA");
    expect(
      within(dialog).queryByRole("textbox", { name: /Deliver to/ }),
    ).toBeNull();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Quantity of Nitrile/ }),
      { target: { value: "60" } },
    );
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Create draft" }),
      );
    });
    expect(create).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      supplierId: "s-1",
      sources: [{ demandId: "d-1", quantityUnits: 60 }],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
    expect(pick).not.toBeChecked();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("keeps a dirty draft guarded through queue revalidation and grants added to the default Orders view", async () => {
    const hubUrl = "/en/purchasing#queue";
    openFrom(ORIGIN, hubUrl);
    const hub = render(<PurchasingHub />);
    const refresh = () =>
      hub.rerender(
        <NavigationGuardProvider>
          <PurchasingHub />
        </NavigationGuardProvider>,
      );
    fireEvent.click(screen.getByRole("checkbox", { name: /Order Nitrile/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create order draft" }));
    fireEvent.change(
      await screen.findByRole("textbox", { name: /Quantity of Nitrile/ }),
      {
        target: { value: "42" },
      },
    );

    mocks.queries.delete(LIST_ORDERS);
    refresh();
    expect(screen.queryByText(/Warehouse ALPHA/)).toBeNull();
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Keep editing" }),
    );

    mocks.queries.set(LIST_ORDERS, new Error("offline"));
    refresh();
    expect(screen.queryByDisplayValue("42")).toBeNull();
    mocks.active.clear();
    mocks.queries.set(ACCESS, {
      ok: true,
      value: {
        permissions: ["procurement.sourcing.manage", "procurement.request.own"],
      },
    });
    mocks.queries.set(LIST_ORDERS, { ok: true, value: queue });
    refresh();
    expect(screen.getByDisplayValue("42")).toBeVisible();
    expect(mocks.active).not.toContain(LIST_MINE);
    expect(mocks.replace).not.toHaveBeenCalled();

    await nativeBack();
    fireEvent.click(
      within(
        await screen.findByRole("dialog", { name: "Discard changes?" }),
      ).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(href()).toBe(hubUrl));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it.each(["an access error", "a session token refresh"])(
    "blocks native Back and consumes the draft entry when a write completes during %s",
    async (outage) => {
      openFrom(ORIGIN, HUB_ORIGIN);
      let finish: (() => void) | undefined;
      const create = vi.fn(
        () =>
          new Promise<ReturnType<typeof accepted>>((resolve) => {
            finish = () => resolve(accepted("po-2"));
          }),
      );
      registerTestMutation(CREATE_ORDER, create);
      const screenWithBoundary = () => (
        <WorkspaceAccessBoundary>
          <PurchasingHub />
        </WorkspaceAccessBoundary>
      );
      const hub = render(screenWithBoundary());
      const refresh = () =>
        hub.rerender(
          <NavigationGuardProvider>
            {screenWithBoundary()}
          </NavigationGuardProvider>,
        );
      fireEvent.click(screen.getByRole("checkbox", { name: /Order Nitrile/ }));
      fireEvent.click(
        screen.getByRole("button", { name: "Create order draft" }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Create draft" }),
      );
      const overlayHref = href();

      mocks.active.clear();
      mocks.queries.delete(ACCESS);
      refresh();
      expect(mocks.active).not.toContain(LIST_ORDERS);
      expect(screen.queryByText(/Warehouse ALPHA/)).toBeNull();
      await nativeBack();
      expect(href()).toBe(overlayHref);
      mocks.workspaceAuthenticated = false;
      mocks.active.clear();
      refresh();
      expect(mocks.active).not.toContain(ACCESS);
      await nativeBack();
      expect(href()).toBe(overlayHref);
      if (outage === "an access error") {
        mocks.workspaceAuthenticated = true;
        mocks.queries.set(ACCESS, new Error("offline"));
        refresh();
      }
      await act(async () => finish?.());
      await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(create).toHaveBeenCalledTimes(1);

      mocks.workspaceAuthenticated = true;
      mocks.queries.set(ACCESS, {
        ok: true,
        value: { permissions: ["procurement.sourcing.manage"] },
      });
      refresh();
      expect(
        screen.getByRole("checkbox", { name: /Order Nitrile/ }),
      ).not.toBeChecked();
      await nativeBack();
      await waitFor(() => expect(href()).toBe(ORIGIN));
    },
  );

  it.each([
    [
      "an Orders grant is removed",
      () =>
        mocks.queries.set(ACCESS, {
          ok: true,
          value: { permissions: ["procurement.request.own"] },
        }),
    ],
    ["the queue denies access", () => mocks.queries.set(LIST_ORDERS, denied)],
    [
      "access rejects the session",
      () =>
        mocks.queries.set(
          ACCESS,
          Object.assign(new Error("Denied"), { data: { code: "ANONYMOUS" } }),
        ),
    ],
    [
      "the organization is lost",
      () => {
        mocks.identity.orgId = null;
      },
    ],
    [
      "the session changes",
      () => {
        mocks.identity.sessionId = "session-b";
      },
    ],
  ] as const)(
    "clears the dirty draft and consumes its entry when %s",
    async (_, revoke) => {
      openFrom(ORIGIN, HUB_ORIGIN);
      const hub = render(<PurchasingHub />);
      const refresh = () =>
        hub.rerender(
          <NavigationGuardProvider>
            <PurchasingHub />
          </NavigationGuardProvider>,
        );
      fireEvent.click(screen.getByRole("checkbox", { name: /Order Nitrile/ }));
      fireEvent.click(
        screen.getByRole("button", { name: "Create order draft" }),
      );
      fireEvent.change(
        await screen.findByRole("textbox", { name: /Quantity of Nitrile/ }),
        {
          target: { value: "42" },
        },
      );

      revoke();
      refresh();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByDisplayValue("42")).toBeNull();
      await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
      await nativeBack();
      await waitFor(() => expect(href()).toBe(ORIGIN));
    },
  );

  it("loads only the draft currency on open and retries a failed picker without losing quantities", async () => {
    openFrom(ORIGIN, HUB_ORIGIN);
    const readQueue = vi.fn(() => ({ ok: true, value: queue }));
    const readSuppliers = vi.fn<(args: unknown) => unknown>(() => undefined);
    mocks.queries.set(LIST_ORDERS, readQueue);
    mocks.queries.set(ELIGIBLE_SUPPLIERS, readSuppliers);
    const hub = render(<PurchasingHub />);
    const refresh = () =>
      hub.rerender(
        <NavigationGuardProvider>
          <PurchasingHub />
        </NavigationGuardProvider>,
      );
    const supplierArgs = { currency: "THB", namePrefix: "", retryKey: 0 };
    expect(readQueue).toHaveBeenLastCalledWith({
      includeSuppliers: false,
      ordersFilter: "ACTIONABLE",
      demandFilter: "ORDERABLE",
    });
    expect(readSuppliers).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox", { name: /Order Nitrile/ }));
    expect(readSuppliers).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Create order draft" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Create draft",
    });
    expect(readSuppliers).toHaveBeenLastCalledWith(supplierArgs);
    expect(confirm).toBeDisabled();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Quantity of Nitrile/ }),
      { target: { value: "42" } },
    );

    readSuppliers.mockImplementation((args) =>
      (args as { retryKey?: number }).retryKey
        ? { ok: true, value: { items: [siamSafety], isDone: true } }
        : new Error("offline"),
    );
    refresh();
    expect(within(dialog).getByRole("alert")).toBeVisible();
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(readSuppliers).toHaveBeenLastCalledWith({
      ...supplierArgs,
      retryKey: 1,
    });
    expect(confirm).toBeEnabled();
    expect(within(dialog).getByDisplayValue("42")).toBeVisible();

    readSuppliers.mockReturnValue({
      ok: true,
      value: { items: [], isDone: true },
    });
    refresh();
    expect(
      within(dialog).getByText(/No active supplier uses THB/),
    ).toBeVisible();
    expect(confirm).toBeDisabled();
    expect(within(dialog).getByDisplayValue("42")).toBeVisible();
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    readSuppliers.mockClear();
    refresh();
    expect(readSuppliers).not.toHaveBeenCalled();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("skips supplier lookup for mixed currency demand and requires a choice among several eligible suppliers", async () => {
    openFrom(ORIGIN, HUB_ORIGIN);
    mocks.queries.set(LIST_ORDERS, {
      ok: true,
      value: {
        ...queue,
        demand: [
          ...queue.demand,
          {
            ...queue.demand[0]!,
            demandId: "d-2",
            requestNumber: "PR-000002",
            currency: "USD",
          },
        ],
      },
    });
    const readSuppliers = vi.fn(() => ({
      ok: true,
      value: {
        items: [
          siamSafety,
          { supplierId: "s-2", name: "Other supplier", currency: "THB" },
        ],
        isDone: true,
      },
    }));
    mocks.queries.set(ELIGIBLE_SUPPLIERS, readSuppliers);
    render(<PurchasingHub />);
    const [thb, usd] = screen.getAllByRole("checkbox", {
      name: /Order Nitrile/,
    });
    fireEvent.click(thb!);
    fireEvent.click(usd!);
    const open = screen.getByRole("button", { name: "Create order draft" });
    fireEvent.click(open);
    const mixed = await screen.findByRole("dialog");
    expect(within(mixed).getByText(/different currencies/)).toBeVisible();
    expect(
      within(mixed).getByRole("button", { name: "Create draft" }),
    ).toBeDisabled();
    expect(readSuppliers).not.toHaveBeenCalled();
    fireEvent.click(within(mixed).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(usd!);
    fireEvent.click(open);
    const single = await screen.findByRole("dialog");
    expect(readSuppliers).toHaveBeenLastCalledWith({
      currency: "THB",
      namePrefix: "",
      retryKey: 0,
    });
    const confirm = within(single).getByRole("button", {
      name: "Create draft",
    });
    expect(confirm).toBeDisabled();
    chooseOption("Supplier", "Other supplier");
    expect(confirm).toBeEnabled();
  });

  it("keeps the selected currency-matched supplier across pages and a name search", async () => {
    openFrom(ORIGIN, HUB_ORIGIN);
    const first = {
      supplierId: "first",
      name: "First local supplier",
      currency: "THB",
    };
    const second = {
      supplierId: "second",
      name: "Second local supplier",
      currency: "THB",
    };
    const search = vi.fn(
      ({
        cursor,
        namePrefix,
        selectedId,
      }: {
        cursor?: string;
        namePrefix?: string;
        selectedId?: string;
      }) => ({
        ok: true,
        value: {
          items: namePrefix ? [] : cursor ? [second] : [first],
          isDone: Boolean(cursor || namePrefix),
          continueCursor: cursor || namePrefix ? undefined : "page2",
          selected: [first, second].find(
            (row) => row.supplierId === selectedId,
          ),
        },
      }),
    );
    mocks.queries.set(ELIGIBLE_SUPPLIERS, search);
    const create = vi.fn().mockResolvedValue(accepted("po-3"));
    registerTestMutation(CREATE_ORDER, create);
    render(<PurchasingHub />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Order Nitrile/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create order draft" }));
    const dialog = await screen.findByRole("dialog");
    chooseOption("Supplier", first.name);
    fireEvent.click(within(dialog).getByRole("button", { name: "Next page" }));
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({
        currency: "THB",
        selectedId: "first",
        cursor: "page2",
      }),
    );
    const picker = within(dialog).getByRole("combobox", { name: /Supplier/ });
    expect(picker).toHaveTextContent(first.name);
    chooseOption("Supplier", second.name);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Previous page" }),
    );
    const pinnedFirstPage = {
      currency: "THB",
      namePrefix: "",
      selectedId: "second",
      retryKey: 0,
    };
    expect(search).toHaveBeenLastCalledWith(pinnedFirstPage);
    expect(picker).toHaveTextContent(second.name);
    fireEvent.change(within(dialog).getByRole("searchbox"), {
      target: { value: "other" },
    });
    expect(picker).toHaveTextContent(second.name);
    fireEvent.change(within(dialog).getByRole("searchbox"), {
      target: { value: "" },
    });
    expect(search).toHaveBeenLastCalledWith(pinnedFirstPage);
    expect(picker).toHaveTextContent(second.name);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create draft" }),
    );
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ supplierId: "second" }),
      ),
    );
  });

  it("opens completed order history and pages past an empty blocked-demand window", async () => {
    openDirectly(HUB_ORIGIN);
    mocks.queries.set(
      LIST_ORDERS,
      ({
        ordersFilter,
        demandFilter,
        demandCursor,
      }: {
        ordersFilter: string;
        demandFilter: string;
        demandCursor?: string;
      }) => ({
        ok: true,
        value: {
          ...queue,
          orders:
            ordersFilter === "COMPLETED"
              ? [{ ...summary, number: "PO-ARCHIVE" }]
              : [],
          demand:
            demandFilter === "BLOCKED" && demandCursor
              ? [{ ...queue.demand[0], orderability: "DESTINATION_CLOSED" }]
              : [],
          demandIsDone: demandFilter !== "BLOCKED" || Boolean(demandCursor),
          demandContinueCursor:
            demandFilter === "BLOCKED" && !demandCursor ? "more" : undefined,
        },
      }),
    );
    render(<PurchasingHub />);
    chooseOption("Order status", "Completed");
    expect(screen.getByRole("link", { name: /PO-ARCHIVE/ })).toBeVisible();
    chooseOption("Demand status", "Blocked");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Destination closed")).toBeVisible();
    expect(
      screen.getByRole("checkbox", { name: /Order Nitrile/ }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.queryByText("Destination closed")).toBeNull();
  });

  it("keeps the queue and its filters on screen, dimmed and inert, while another filter loads", () => {
    openDirectly(HUB_ORIGIN);
    mocks.queries.set(
      LIST_ORDERS,
      ({ demandFilter }: { demandFilter: string }) =>
        demandFilter === "BLOCKED" ? undefined : { ok: true, value: queue },
    );
    render(<PurchasingHub />);
    const pick = () => screen.getByRole("checkbox", { name: /Order Nitrile/ });
    fireEvent.click(pick());
    expect(screen.getByTestId("orders-demand-rows")).not.toHaveAttribute(
      "inert",
    );

    chooseOption("Demand status", "Blocked");
    const rows = screen.getByTestId("orders-demand-rows");
    expect(rows).toHaveAttribute("aria-busy", "true");
    expect(rows).toHaveAttribute("inert");
    expect(screen.getByTestId("orders-list-rows")).toHaveAttribute("inert");
    expect(pick()).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Create order draft" }),
    ).toBeDisabled();
    // The filters stay usable: the person can change their mind at once.
    chooseOption("Demand status", "Orderable");
    expect(screen.getByTestId("orders-demand-rows")).not.toHaveAttribute(
      "inert",
    );
  });

  it("excludes selected demand that becomes blocked while viewing all demand", () => {
    openDirectly(HUB_ORIGIN);
    const hub = render(<PurchasingHub />);
    chooseOption("Demand status", "All");
    const pick = screen.getByRole("checkbox", { name: /Order Nitrile/ });
    const create = screen.getByRole("button", { name: "Create order draft" });
    fireEvent.click(pick);
    expect(create).toBeEnabled();

    mocks.queries.set(LIST_ORDERS, {
      ok: true,
      value: {
        ...queue,
        demand: [{ ...queue.demand[0]!, orderability: "DESTINATION_CLOSED" }],
      },
    });
    hub.rerender(
      <NavigationGuardProvider>
        <PurchasingHub />
      </NavigationGuardProvider>,
    );

    expect(screen.getByText("Destination closed")).toBeVisible();
    expect(pick).toBeDisabled();
    expect(pick).not.toBeChecked();
    expect(create).toBeDisabled();
  });

  it("holds items for different warehouses apart instead of ordering them together", async () => {
    openFrom(ORIGIN, HUB_ORIGIN);
    mocks.queries.set(LIST_ORDERS, {
      ok: true,
      value: {
        ...queue,
        demand: [
          ...queue.demand,
          {
            ...queue.demand[0]!,
            demandId: "d-2",
            purchaseRequestId: "pr-2",
            requestNumber: "PR-000002",
            destinationWarehouseId: "wh-bravo",
            destination: "Warehouse BRAVO",
          },
        ],
      },
    });
    const create = vi.fn();
    registerTestMutation(CREATE_ORDER, create);
    render(<PurchasingHub />);
    for (const number of ["PR-000001", "PR-000002"])
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: `Order Nitrile gloves from ${number}`,
        }),
      );
    fireEvent.click(screen.getByRole("button", { name: "Create order draft" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Create an order draft",
    });
    expect(
      within(dialog).getByText(
        "The selected items go to different warehouses. Order each warehouse separately.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Create draft" }),
    ).toBeDisabled();
    expect(create).not.toHaveBeenCalled();
  });

  it("guards a dirty order draft on native Back and Cancel, then the next Back leaves the hub", async () => {
    openFrom(ORIGIN, HUB_ORIGIN);
    render(<PurchasingHub />);
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Order Nitrile gloves from PR-000001",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create order draft" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Create an order draft",
    });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Quantity of Nitrile/ }),
      { target: { value: "42" } },
    );
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByDisplayValue("42")).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const next = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(next).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });
});

describe("purchase order detail", () => {
  it("a missing or foreign order keeps a page frame with Back to Purchasing", () => {
    openDirectly("/en/purchasing/orders/nope");
    mocks.queries.set(GET_ORDER, { ok: true, value: null });
    render(<PurchaseOrderDetail orderId="nope" />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Purchase order not found",
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.replace).toHaveBeenCalledWith("/purchasing");
  });

  it("drops the buyer view on revocation and scopes the issued read to the current order", () => {
    openDirectly(ORDER_URL);
    const finance = vi.fn(({ orderId }: { orderId: string }) =>
      orderId === "po-1"
        ? {
            ok: true,
            value: { ...receivingDetail(), supplierName: "Issued supplier" },
          }
        : { ok: true, value: null },
    );
    mocks.queries.set(GET_FINANCE, finance);
    const view = renderOrder();
    const redraw = (orderId: string) =>
      view.rerender(
        <NavigationGuardProvider>
          <PurchaseOrderDetail orderId={orderId} />
        </NavigationGuardProvider>,
      );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Siam Safety",
    );
    expect(finance).not.toHaveBeenCalled();

    mocks.active.clear();
    mocks.queries.set(ACCESS, {
      ok: true,
      value: { permissions: ["procurement.finance.read"] },
    });
    redraw("po-1");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Issued supplier",
    );
    expect(screen.queryByRole("button", { name: "Change order" })).toBeNull();
    expect([...mocks.active]).toEqual([ACCESS, GET_FINANCE]);

    mocks.queries.delete(ACCESS);
    redraw("po-2");
    expect(screen.queryByText(/Issued supplier/)).toBeNull();
    expect(screen.getByTestId("panel-LOADING")).toBeVisible();
    mocks.queries.set(ACCESS, {
      ok: true,
      value: { permissions: ["procurement.finance.read"] },
    });
    redraw("po-2");
    expect(finance).toHaveBeenLastCalledWith({ orderId: "po-2" });
    expect(screen.getByTestId("purchase-order-missing")).toBeVisible();
  });

  it("keeps the issued revision active beside a pending change, compares them and links source requests", () => {
    mocks.queries.set(
      GET_ORDER,
      detail(
        {
          revision: 2,
          issuedRevision: 1,
          totalMinor: 75000,
          dispatchStatus: "NOT_SENT",
        },
        [
          revision(2, {}, 50, 1500),
          revision(1, {
            authorized: { by: buyer, at: 1, beyondEnvelope: false },
            issued: {
              channel: "EMAIL",
              recipient: "sales@siam.example",
              sentAt: 2,
              evidenceNote: "PDF",
              recordedBy: buyer,
              recordedAt: 2,
            },
          }),
        ],
      ),
    );
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    renderOrder();
    expect(
      screen.getByTestId("purchase-order-pending-change"),
    ).toHaveTextContent(
      "Revision 2 is a pending change. Revision 1 stays active",
    );
    const comparison = screen.getByTestId("purchase-order-comparison");
    expect(comparison).toHaveTextContent("Changes from revision 1");
    expect(comparison).toHaveTextContent("Was 60");
    expect(
      screen.getByTestId("purchase-order-supplier-copy"),
    ).toHaveTextContent("Purchase order PO-000001 · revision 1");
    // The printed copy names its lines table and has no scroll chrome.
    const copy = screen.getByTestId("purchase-order-supplier-copy");
    expect(
      within(copy).getByRole("table", { name: "Order lines" }),
    ).toHaveClass("table-fixed");
    expect(within(copy).queryByRole("region")).toBeNull();
    expect(copy.querySelector("[data-slot=table-container]")).toBeNull();
    expect(
      screen.getByRole("link", { name: "PR-000001 · L1: 50 box" }),
    ).toHaveAttribute("href", "/purchasing/requests/pr-1");
    expect(screen.getByTestId("purchase-order-envelopes")).toHaveTextContent(
      "PR-000001: THB 600.00 committed of THB 1,000.00 approved",
    );
    expect(screen.queryByRole("button", { name: "Cancel draft" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Print supplier copy" }),
    );
    expect(print).toHaveBeenCalledOnce();
    print.mockRestore();
  });

  it("native Back closes the authorize dialog before leaving the order, and Cancel then Back leaves for the actual origin", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    renderOrder();
    fireEvent.click(
      screen.getByRole("button", { name: "Authorize revision 1" }),
    );
    expect(
      await screen.findByRole("dialog", {
        name: "Authorize PO-000001 revision 1?",
      }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(ORDER_URL);
    fireEvent.click(
      screen.getByRole("button", { name: "Authorize revision 1" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("keeps a pending authorization protected and consumes its dialog when the record updates first", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    let finish: (() => void) | undefined;
    const authorize = vi.fn(
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted());
        }),
    );
    registerTestMutation(AUTHORIZE, authorize);
    const view = renderOrder();
    fireEvent.click(
      screen.getByRole("button", { name: "Authorize revision 1" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Authorize" }));
    expect(authorize).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedRevision: 1,
    });
    await nativeBack();
    expect(dialog).toBeVisible();
    mocks.queries.set(
      GET_ORDER,
      detail({ revisionStatus: "AUTHORIZED", nextAction: "SEND" }, [
        revision(1, {
          authorized: { by: buyer, at: 1, beyondEnvelope: false },
        }),
      ]),
    );
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    expect(dialog).toBeVisible();
    await act(async () => finish?.());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeForward();
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("restores a live authorization on Forward and clears its orphaned entry after remount", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    const view = renderOrder();
    fireEvent.click(
      screen.getByRole("button", { name: "Authorize revision 1" }),
    );
    await screen.findByRole("dialog");
    await nativeBack();
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeForward();
    expect(
      await screen.findByRole("dialog", {
        name: "Authorize PO-000001 revision 1?",
      }),
    ).toBeVisible();
    view.unmount();
    renderOrder();
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("records a manual send with its evidence and keeps a stale-revision refusal in the dialog", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    mocks.queries.set(
      GET_ORDER,
      detail({ revisionStatus: "AUTHORIZED", nextAction: "SEND" }, [
        revision(1, {
          authorized: { by: buyer, at: 1, beyondEnvelope: false },
        }),
      ]),
    );
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: false, code: "STALE_REVISION" },
      })
      .mockResolvedValueOnce(accepted());
    registerTestMutation(SEND, send);
    renderOrder();
    expect(
      screen.queryByRole("button", { name: /Authorize revision/ }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Record manual send" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Record sending PO-000001 revision 1",
    });
    expect(
      within(dialog).getByDisplayValue("sales@siam.example"),
    ).toBeVisible();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Evidence/ }),
      { target: { value: "Emailed the printed PDF" } },
    );
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record send" }),
      );
    });
    expect(dialog).toHaveTextContent(
      "This order changed while you had it open.",
    );
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record send" }),
      );
    });
    expect(send).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedRevision: 1,
      channel: "EMAIL",
      recipient: "sales@siam.example",
      sentAt: expect.any(Number),
      evidenceNote: "Emailed the printed PDF",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("protects edits to manual-send time even when the other fields are unchanged", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    mocks.queries.set(
      GET_ORDER,
      detail({ revisionStatus: "AUTHORIZED" }, [
        revision(1, {
          authorized: { by: buyer, at: 1, beyondEnvelope: false },
        }),
      ]),
    );
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record manual send" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Sent at/), {
      target: { value: "2026-11-27T14:00" },
    });
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("discards a pending change in Thai and keeps the issued copy and Back origin", async () => {
    const thaiUrl = "/th/purchasing/orders/po-1?tab=lines#copy";
    openFrom(ORIGIN, thaiUrl);
    const issued = revision(1, {
      authorized: { by: buyer, at: 1, beyondEnvelope: false },
      issued: {
        channel: "EMAIL",
        recipient: "sales@siam.example",
        sentAt: 2,
        evidenceNote: "PDF",
        recordedBy: buyer,
        recordedAt: 2,
      },
    });
    const pending = revision(2, { terms: { paymentTerms: "30 days" } }, 75);
    mocks.queries.set(
      GET_ORDER,
      detail({ revision: 2, issuedRevision: 1 }, [pending, issued]),
    );
    let finish: (() => void) | undefined;
    const discard = vi.fn(
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted());
        }),
    );
    registerTestMutation(CANCEL, discard);
    const tree = (
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>
    );
    const view = render(<PurchaseOrderDetail orderId="po-1" />, "th");
    expect(screen.getByTestId("purchase-order-comparison")).toHaveTextContent(
      "30 days",
    );
    const label = "ยกเลิกการแก้ไขที่รอดำเนินการ";
    fireEvent.click(screen.getByRole("button", { name: label }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: label }));
    expect(discard).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedRevision: 2,
    });
    mocks.queries.set(
      GET_ORDER,
      detail(
        {
          revision: 2,
          commandVersion: 3,
          issuedRevision: 1,
          revisionStatus: "AUTHORIZED",
          dispatchStatus: "ISSUED",
        },
        [
          revision(
            2,
            { discardedAt: 3, terms: { paymentTerms: "30 days" } },
            75,
          ),
          issued,
        ],
      ),
    );
    view.rerender(tree);
    expect(dialog).toBeVisible();
    await act(async () => finish?.());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByTestId("purchase-order-pending-change")).toBeNull();
    expect(
      screen.getByTestId("purchase-order-supplier-copy"),
    ).toHaveTextContent("ใบสั่งซื้อ PO-000001 · ฉบับที่ 1");
    await waitFor(() => expect(href()).toBe(thaiUrl));
    fireEvent.click(screen.getByRole("button", { name: "แก้ไขใบสั่งซื้อ" }));
    expect(screen.getByTestId("purchase-order-editor")).toHaveTextContent(
      "การบันทึกจะสร้างฉบับที่ 3",
    );
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByTestId("purchase-order-editor")).toBeNull(),
    );
    expect(href()).toBe(thaiUrl);
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("changing the order is a Back step that asks before discarding a dirty change, and Cancel consumes it", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Change order" }));
    const editor = await screen.findByTestId("purchase-order-editor");
    fireEvent.change(
      within(editor).getByRole("textbox", { name: "Unit price for L1" }),
      { target: { value: "15" } },
    );
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByDisplayValue("15")).toBeVisible();
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    const next = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(next).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("purchase-order-editor")).toBeNull(),
    );
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("amends an issued order from its net quantity after outstanding units were canceled", async () => {
    const issued = revision(1, {
      authorized: { by: buyer, at: 1, beyondEnvelope: false },
      issued: {
        channel: "EMAIL",
        recipient: "sales@siam.example",
        sentAt: 2,
        evidenceNote: "PDF",
        recordedBy: buyer,
        recordedAt: 2,
      },
    });
    issued.lines[0]!.sources[0] = {
      ...issued.lines[0]!.sources[0]!,
      canceledUnits: 20,
    } as (typeof issued.lines)[number]["sources"][number];
    mocks.queries.set(
      GET_ORDER,
      detail(
        {
          issuedRevision: 1,
          commandVersion: 2,
          revisionStatus: "AUTHORIZED",
          dispatchStatus: "ISSUED",
          nextAction: "AWAIT_RECEIPT",
        },
        [issued],
      ),
    );
    const save = vi.fn(async () => accepted());
    registerTestMutation(SAVE_REVISION, save);
    openFrom(HUB_ORIGIN, ORDER_URL);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Change order" }));
    const editor = await screen.findByTestId("purchase-order-editor");
    // 60 issued less 20 canceled: the canceled units are not ordered again.
    expect(
      within(editor).getByRole("textbox", {
        name: "Quantity from PR-000001 for L1",
      }),
    ).toHaveValue("40");
    fireEvent.change(
      within(editor).getByRole("textbox", { name: "Unit price for L1" }),
      { target: { value: "9" } },
    );
    fireEvent.click(
      within(editor).getByRole("button", { name: "Save revision" }),
    );
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        expectedRevision: 2,
        lines: [
          expect.objectContaining({
            unitPriceMinor: 900,
            sources: [{ allocationId: "a-1", quantityUnits: 40 }],
          }),
        ],
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("purchase-order-editor")).toBeNull(),
    );
  });

  it("saving a revision is protected while pending and consumes the editor step", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    let finish: (() => void) | undefined;
    const save = vi.fn(
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted());
        }),
    );
    registerTestMutation(SAVE_REVISION, save);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Change order" }));
    const editor = await screen.findByTestId("purchase-order-editor");
    fireEvent.change(
      within(editor).getByRole("textbox", { name: "Unit price for L1" }),
      { target: { value: "15" } },
    );
    fireEvent.change(
      within(editor).getByRole("textbox", {
        name: "Quantity from PR-000001 for L1",
      }),
      { target: { value: "50" } },
    );
    fireEvent.click(
      within(editor).getByRole("button", { name: "Save revision" }),
    );
    expect(save).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedRevision: 1,
      terms: {},
      lines: [
        {
          lineKey: "L1",
          unitPriceMinor: 1500,
          discountBasisPoints: 0,
          taxRateBasisPoints: 0,
          sources: [{ allocationId: "a-1", quantityUnits: 50 }],
        },
      ],
    });
    await nativeBack();
    expect(screen.getByTestId("purchase-order-editor")).toBeVisible();
    await act(async () => finish?.());
    await waitFor(() =>
      expect(screen.queryByTestId("purchase-order-editor")).toBeNull(),
    );
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("a buyer opens an approved request with its orders on each line", async () => {
    openFrom(ORIGIN, "/en/purchasing/requests/pr-1");
    const withdraw = vi.fn().mockResolvedValue(accepted("d-1"));
    registerTestMutation(api.procurement.orders.withdrawDemand, withdraw);
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, denied);
    mocks.queries.set(REQUEST_SOURCING, {
      ok: true,
      value: {
        request: {
          purchaseRequestId: "pr-1",
          number: "PR-000001",
          title: "Safety stock",
          status: "APPROVED",
          revision: 1,
          version: 3,
          department: "Production",
          category: "PPE",
          currency: "THB",
          lines: [
            {
              lineKey: "L1",
              description: "Nitrile gloves",
              quantityUnits: 100,
              quantityScale: 0,
              unit: "box",
              unitPriceMinor: 1000,
              amountMinor: 100000,
            },
          ],
          totalMinor: 100000,
          requester: { userId: "u-1", name: "Somchai" },
          decisions: [],
          updatedAt: 1,
        },
        lines: [
          {
            lineKey: "L1",
            demandId: "d-1",
            approvedUnits: 100,
            openUnits: 40,
            orderedUnits: 0,
            canceledUnits: 0,
            quantityScale: 0,
            unit: "box",
            orders: [
              {
                orderId: "po-1",
                number: "PO-000001",
                holdingUnits: 60,
                orderedUnits: 0,
              },
            ],
          },
        ],
      },
    });
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(screen.getByTestId("purchase-request-sourcing")).toHaveTextContent(
      "L1: 0 box ordered, 40 box open",
    );
    expect(
      screen.getByRole("link", { name: "PO-000001 (60 box)" }),
    ).toHaveAttribute("href", "/purchasing/orders/po-1");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    const open = screen.getByRole("button", { name: "Withdraw demand" });
    fireEvent.click(open);
    expect(await screen.findByRole("dialog")).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(open);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Quantity to withdraw"), {
      target: { value: "5" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason for withdrawal"), {
      target: { value: "Plan changed" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm withdrawal" }),
    );
    await waitFor(() =>
      expect(withdraw).toHaveBeenCalledExactlyOnceWith({
        requestId: expect.any(String),
        demandId: "d-1",
        expectedOpenUnits: 40,
        quantityUnits: 5,
        reason: "Plan changed",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });
});

const receiver = { userId: "u-4", name: "Receiver" };
const receiptEvent = {
  eventId: "e-1",
  kind: "RECEIPT",
  issuedRevision: 1,
  receivedOn: "2026-11-20",
  deliveryReference: "DN-1",
  note: "Unloaded at dock 2",
  lines: [{ lineKey: "L1", units: 30 }],
  remaining: [{ lineKey: "L1", units: 30 }],
  recordedBy: receiver,
  recordedAt: 1,
};
const heldException = {
  exceptionId: "x-1",
  eventId: "e-1",
  lineKey: "L1",
  reason: "DAMAGED",
  units: 2,
  state: "OPEN",
  owner: buyer,
  ownedByViewer: true,
  nextAction: "RESOLVE",
  createdAt: 1,
};
const receivingDetail = (accepted = 0, extra: object = {}) => ({
  orderId: "po-1",
  number: "PO-000001",
  supplierName: "Siam Safety",
  currency: "THB",
  destination: "Main warehouse",
  issuedRevision: 1,
  version: 4,
  receivingStatus: accepted === 0 ? "AWAITING" : "PARTIAL",
  amendmentPending: false,
  issue: { channel: "EMAIL", recipient: "sales@siam.example", sentAt: 1 },
  totalMinor: 60000,
  lines: [
    {
      lineKey: "L1",
      description: "Nitrile gloves",
      unit: "box",
      quantityScale: 0,
      unitPriceMinor: 1000,
      amountMinor: 60000,
      issuedUnits: 60,
      acceptedUnits: accepted,
      canceledUnits: 0,
      outstandingUnits: 60 - accepted,
      reductionPending: false,
    },
  ],
  events: accepted === 0 ? [] : [receiptEvent],
  exceptions: [],
  ...extra,
});
const issuedDetail = (receiving: object) => {
  const value = detail(
    {
      revisionStatus: "AUTHORIZED",
      dispatchStatus: "ISSUED",
      issuedRevision: 1,
      receivingStatus: "PARTIAL",
      nextAction: "AWAIT_RECEIPT",
    },
    [
      revision(1, {
        authorized: { by: buyer, at: 1, beyondEnvelope: false },
        issued: {
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: 1,
          evidenceNote: "Sent",
          recordedBy: buyer,
          recordedAt: 1,
        },
      }),
    ],
  );
  return { ...value, value: { ...value.value, receiving } };
};
function asReceiver() {
  mocks.queries.set(ACCESS, {
    ok: true,
    value: { permissions: ["procurement.receipt.record"] },
  });
  mocks.queries.set(GET_ORDER, denied);
  mocks.queries.set(GET_RECEIPTS, { ok: true, value: receivingDetail() });
}
function asReceivingBuyer() {
  mocks.queries.set(ACCESS, {
    ok: true,
    value: {
      permissions: [
        "procurement.sourcing.manage",
        "procurement.order.release",
        "procurement.receipt.record",
      ],
    },
  });
  mocks.queries.set(LIST_RECEIVING, {
    ok: true,
    value: { items: [], isDone: true },
  });
  mocks.queries.set(
    GET_ORDER,
    issuedDetail(receivingDetail(30, { exceptions: [heldException] })),
  );
}

describe("purchase order receiving", () => {
  it("shows the receiver's Receiving queue, the buyer's Exceptions and Finance's evidence as their own hub views", async () => {
    openDirectly("/en/purchasing?view=receiving");
    mocks.queries.set(ACCESS, {
      ok: true,
      value: {
        permissions: [
          "procurement.sourcing.manage",
          "procurement.receipt.record",
          "procurement.finance.read",
        ],
      },
    });
    mocks.queries.set(LIST_RECEIVING, {
      ok: true,
      value: {
        items: [
          {
            orderId: "po-1",
            number: "PO-000001",
            supplierName: "Siam Safety",
            destination: "Main warehouse",
            issuedRevision: 1,
            receivingStatus: "PARTIAL",
            amendmentPending: false,
            updatedAt: 1,
          },
        ],
        isDone: true,
      },
    });
    mocks.queries.set(LIST_EXCEPTIONS, {
      ok: true,
      value: {
        items: [
          {
            ...heldException,
            orderId: "po-1",
            orderNumber: "PO-000001",
            description: "Nitrile gloves",
            unit: "box",
            quantityScale: 0,
          },
        ],
        isDone: true,
      },
    });
    mocks.queries.set(FINANCE, {
      ok: true,
      value: {
        items: [
          {
            orderId: "po-1",
            number: "PO-000001",
            supplierName: "Siam Safety",
            receivingStatus: "PARTIAL",
            issuedRevision: 1,
            currency: "THB",
            totalMinor: 60000,
          },
        ],
        isDone: true,
      },
    });
    mocks.replace.mockImplementation((destination: string) => {
      window.history.replaceState(
        window.history.state,
        "",
        `/en${destination}`,
      );
      window.dispatchEvent(new Event("test-url-navigation"));
    });
    render(<PurchasingHub />);
    expect(screen.getByRole("tab", { name: "Receiving" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const awaiting = screen.getByRole("link", { name: /PO-000001/ });
    expect(awaiting).toHaveAttribute(
      "href",
      "/purchasing/orders/po-1?view=receiving",
    );
    expect(within(awaiting).getByText("Partly received")).toBeVisible();
    expect([...mocks.active]).toEqual([ACCESS, LIST_RECEIVING]);
    mocks.active.clear();
    fireEvent.click(screen.getByRole("tab", { name: "Items to review" }));
    expect(mocks.replace).toHaveBeenLastCalledWith(
      "/purchasing?view=exceptions",
      { scroll: false },
    );
    const exception = await screen.findByRole("link", {
      name: "PO-000001 L1 exception",
    });
    expect(exception).toHaveTextContent("2 box · Damaged");
    expect(exception).toHaveTextContent("Owner: Buyer");
    expect(exception).toHaveTextContent("Next: accept or return");
    expect([...mocks.active]).toEqual([ACCESS, LIST_EXCEPTIONS]);
    mocks.active.clear();
    fireEvent.click(screen.getByRole("tab", { name: "Purchase summary" }));
    const book = await screen.findByTestId("purchasing-finance");
    expect([...mocks.active]).toEqual([ACCESS, FINANCE]);
    expect(book).toHaveTextContent("Issued revision 1");
    expect(
      within(book).getByRole("link", { name: /PO-000001/ }),
    ).toHaveAttribute("href", "/purchasing/orders/po-1?view=finance");
    expect(screen.queryByRole("button", { name: /Record receipt/ })).toBeNull();
    expect(window.history.state.appNavigationIndex).toBe(0);
  });

  it("opens corrected evidence for Finance only and returns to its localized queue", async () => {
    openFrom(
      "/th/purchasing?view=finance#orders",
      "/th/purchasing/orders/po-1",
    );
    mocks.queries.set(ACCESS, {
      ok: true,
      value: { permissions: ["procurement.finance.read"] },
    });
    mocks.queries.set(GET_ORDER, denied);
    const data = receivingDetail(30);
    mocks.queries.set(GET_FINANCE, {
      ok: true,
      value: {
        ...data,
        lines: [{ ...data.lines[0], quantityScale: 2 }],
        events: [
          receiptEvent,
          {
            eventId: "e-2",
            kind: "CORRECTION",
            issuedRevision: 1,
            receivedOn: "2026-11-20",
            note: "Counted twice",
            correctsEventId: "e-1",
            lines: [{ lineKey: "L1", units: -5 }],
            recordedBy: receiver,
            recordedAt: 2,
          },
        ],
      },
    });
    render(<PurchaseOrderDetail orderId="po-1" />, "th");
    expect(screen.getByTestId("purchase-order-receipts")).toHaveTextContent(
      "-0.05 box",
    );
    expect(screen.getByText("Counted twice")).toBeVisible();
    expect(screen.queryByRole("button", { name: /บันทึกการรับ/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ย้อนกลับ" }));
    await waitFor(() =>
      expect(window.location.href).toContain(
        "/th/purchasing?view=finance#orders",
      ),
    );
  });

  it.each([
    {
      grants: ["procurement.finance.read", "procurement.order.release"],
      opens: "finance",
      record: false,
    },
    {
      grants: ["procurement.receipt.record", "procurement.order.release"],
      opens: "receiving",
      record: true,
    },
    {
      grants: [
        "procurement.finance.read",
        "procurement.receipt.record",
        "procurement.order.release",
      ],
      opens: "finance",
      record: true,
    },
    { grants: ["procurement.order.release"], opens: "nothing", record: false },
  ])(
    "an unrelated release grant with nothing to release never hides the $opens view ($grants)",
    ({ grants, opens, record }) => {
      openFrom("/en/purchasing?view=finance", "/en/purchasing/orders/po-1");
      mocks.queries.set(ACCESS, { ok: true, value: { permissions: grants } });
      mocks.queries.set(GET_ORDER, denied);
      mocks.queries.set(getFunctionName(api.procurement.orders.getForRelease), {
        ok: true,
        value: null,
      });
      if (opens === "finance")
        mocks.queries.set(GET_FINANCE, {
          ok: true,
          value: receivingDetail(30),
        });
      if (opens === "receiving")
        mocks.queries.set(GET_RECEIPTS, {
          ok: true,
          value: receivingDetail(30),
        });
      render(<PurchaseOrderDetail orderId="po-1" />);
      if (opens === "nothing") {
        expect(screen.getByTestId("purchase-order-missing")).toBeVisible();
        return;
      }
      expect(screen.queryByTestId("purchase-order-missing")).toBeNull();
      expect(screen.getByTestId("purchase-order-receiving")).toBeVisible();
      // The release grant still offers cancelling the outstanding balance.
      expect(
        screen.getByRole("button", { name: "Cancel outstanding" }),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Record receipt" }) !== null,
      ).toBe(record);
    },
  );

  it("a receiver records a partial receipt against the issued revision and the dialog entry is consumed", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    const record = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: false, code: "OVER_RECEIPT", field: "lines.0" },
      })
      .mockResolvedValueOnce(accepted("e-1"));
    registerTestMutation(RECORD, record);
    renderOrder();
    expect(
      within(screen.getByTestId("purchase-order-receiving")).getByText(
        "Awaiting receipt",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Authorize/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Cancel outstanding" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Record a receipt for PO-000001",
    });
    fireEvent.change(within(dialog).getByLabelText(/Received on/), {
      target: { value: "2026-11-20" },
    });
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "DN-1" } },
    );
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "61" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    expect(dialog).toHaveTextContent("More than the outstanding quantity.");
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "30" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    expect(record).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedIssuedRevision: 1,
      receivedOn: "2026-11-20",
      deliveryReference: "DN-1",
      lines: [{ lineKey: "L1", acceptedUnits: 30 }],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("native Back asks before discarding a typed receipt and Cancel then the next Back leaves for the actual origin", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "5" },
    });
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(ORDER_URL);
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Accepted for L1")).toHaveValue("");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("refuses a repeated delivery reference until the receiver confirms a separate delivery", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    mocks.queries.set(GET_RECEIPTS, {
      ok: true,
      value: receivingDetail(30, { events: [receiptEvent] }),
    });
    const record = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: {
          ok: false,
          code: "DUPLICATE_DELIVERY",
          field: "deliveryReference",
        },
      })
      .mockResolvedValueOnce(accepted("e-2"));
    registerTestMutation(RECORD, record);
    renderOrder();
    expect(
      within(screen.getByTestId("purchase-order-receipts")).getByText(
        "Reference: DN-1",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "DN-1" } },
    );
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "30" },
    });
    expect(within(dialog).queryByLabelText(/separate delivery/)).toBeNull();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    expect(dialog).toHaveTextContent(
      "This delivery reference is already recorded on this order.",
    );
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![0]).not.toHaveProperty("separateDelivery");
    // An ordinary receipt omits the version, so a reload replays it.
    expect(record.mock.calls[0]![0]).not.toHaveProperty("expectedVersion");
    fireEvent.click(within(dialog).getByLabelText(/separate delivery/));
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    // The confirmation names the receipt history the receiver reviewed.
    expect(record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        deliveryReference: "DN-1",
        separateDelivery: true,
        expectedVersion: 4,
      }),
    );
    expect(record.mock.calls[1]![0].requestId).not.toBe(
      record.mock.calls[0]![0].requestId,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps a checked separate-delivery confirmation in view after a later refusal, so it is never sent hidden", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    mocks.queries.set(GET_RECEIPTS, {
      ok: true,
      value: receivingDetail(30, { events: [receiptEvent] }),
    });
    const record = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: {
          ok: false,
          code: "DUPLICATE_DELIVERY",
          field: "deliveryReference",
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: false, code: "OVER_RECEIPT", field: "lines.0" },
      })
      .mockResolvedValue(accepted("e-2"));
    registerTestMutation(RECORD, record);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "DN-1" } },
    );
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "31" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    fireEvent.click(within(dialog).getByLabelText(/separate delivery/));
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    expect(dialog).toHaveTextContent("More than the outstanding quantity.");
    // The refusal no longer hides the confirmation the next send carries.
    const confirmation = within(dialog).getByLabelText(/separate delivery/);
    expect(confirmation).toBeVisible();
    expect(confirmation).toBeChecked();
    fireEvent.click(confirmation);
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "10" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    expect(record).toHaveBeenCalledTimes(3);
    expect(record.mock.calls[2]![0]).not.toHaveProperty("separateDelivery");
    expect(record.mock.calls[2]![0]).not.toHaveProperty("expectedVersion");
  });

  it("does not send a different tab's quantities through the normal receipt confirmation", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    const record = vi.fn().mockResolvedValue(accepted("e-1"));
    registerTestMutation(RECORD, record);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Received on/), {
      target: { value: "2026-11-20" },
    });
    const reference = within(dialog).getByLabelText(
      /Delivery note or reference/,
    );
    const units = within(dialog).getByLabelText("Accepted for L1");
    fireEvent.change(reference, { target: { value: "DN-TAB-A" } });
    fireEvent.change(units, { target: { value: "12" } });
    const commandFromTabB = {
      orderId: "po-1",
      expectedIssuedRevision: 1,
      receivedOn: "2026-11-20",
      deliveryReference: "DN-TAB-B",
      lines: [{ lineKey: "L1", acceptedUnits: 30 }],
    };
    const key = JSON.stringify(commandFromTabB);
    const store = "fg-requests:org-a:user-a:purchase-order-receipt-dialog:po-1";
    const newValue = JSON.stringify({
      [key]: "00000000-0000-0000-0000-000000000001",
      "@minted": { [key]: Date.now() },
    });
    // Another tab's unanswered receipt: shared storage and its event.
    await act(async () => {
      window.localStorage.setItem(store, newValue);
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: store,
          newValue,
          storageArea: window.localStorage,
        }),
      );
    });
    expect(reference).toHaveValue("DN-TAB-A");
    expect(units).toHaveValue("12");
    expect(
      within(dialog).queryByRole("button", { name: "Send again" }),
    ).toBeNull();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    // The confirmation sends what it shows, under a new ID.
    expect(record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        deliveryReference: "DN-TAB-A",
        lines: [expect.objectContaining({ lineKey: "L1", acceptedUnits: 12 })],
      }),
    );
    expect(record.mock.calls[0]![0].requestId).not.toBe(
      "00000000-0000-0000-0000-000000000001",
    );
  });

  it("keeps the receipt confirm disabled beside this tab's unconfirmed receipt, and only Send again resends it", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    const record = vi.fn().mockResolvedValue(accepted("e-1"));
    registerTestMutation(RECORD, record);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    const units = within(dialog).getByLabelText("Accepted for L1");
    const stored = {
      orderId: "po-1",
      expectedIssuedRevision: 1,
      receivedOn: "2026-11-20",
      deliveryReference: "DN-STORED",
      lines: [{ lineKey: "L1", acceptedUnits: 30 }],
    };
    const key = JSON.stringify(stored);
    const requestId = "00000000-0000-0000-0000-000000000001";
    window.sessionStorage.setItem(
      "fg-requests:org-a:user-a:purchase-order-receipt-dialog:po-1",
      JSON.stringify({ [key]: requestId, "@minted": { [key]: Date.now() } }),
    );
    fireEvent.change(units, { target: { value: "12" } });
    const confirm = within(dialog).getByRole("button", {
      name: "Record receipt",
    });
    expect(confirm).toBeDisabled();
    await act(async () => fireEvent.click(confirm));
    expect(record).not.toHaveBeenCalled();
    const notice = within(dialog).getByTestId(
      "purchase-order-receipt-dialog-unconfirmed",
    );
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    // Exactly the stored receipt; the dialog keeps its own 12 units.
    expect(record).toHaveBeenCalledExactlyOnceWith({ ...stored, requestId });
    expect(units).toHaveValue("12");
    expect(
      within(dialog).queryByTestId("purchase-order-receipt-dialog-unconfirmed"),
    ).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Record receipt" }),
    ).toBeEnabled();
  });

  it("offers to resend an unanswered receipt after a remount with its request ID, never a new receipt", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    const record = vi.fn((_args: object) => new Promise<never>(() => {}));
    registerTestMutation(RECORD, record);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Received on/), {
      target: { value: "2026-11-20" },
    });
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "DN-9" } },
    );
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "30" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    // The tab reloads before the server answers.
    cleanup();
    renderOrder();
    const notice = screen.getByTestId(
      "purchase-order-receipt-dialog-unconfirmed",
    );
    expect(notice).toHaveTextContent(
      "An earlier change may not have been confirmed.",
    );
    // Nothing new of the kind is recorded until it is answered.
    expect(screen.queryByRole("button", { name: "Record receipt" })).toBeNull();
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[1]![0]).toEqual(record.mock.calls[0]![0]);
    expect(
      within(notice).getByRole("button", { name: "Recording…" }),
    ).toBeDisabled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("resends an unanswered separate-delivery confirmation after a reload with its request ID and version", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    const setReceiving = (acceptedUnits: number, version: number) =>
      mocks.queries.set(GET_RECEIPTS, {
        ok: true,
        value: receivingDetail(acceptedUnits, {
          version,
          events: [receiptEvent],
        }),
      });
    setReceiving(10, 4);
    let separate = 0;
    const record = vi.fn((args: { separateDelivery?: boolean }) => {
      if (!args.separateDelivery)
        return Promise.resolve({
          ok: true,
          value: {
            ok: false,
            code: "DUPLICATE_DELIVERY",
            field: "deliveryReference",
          },
        });
      if (++separate > 1) return Promise.resolve(accepted("e-2"));
      // The server commits, but the tab never gets its answer.
      setReceiving(20, 5);
      return new Promise<never>(() => {});
    });
    registerTestMutation(RECORD, record);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Received on/), {
      target: { value: "2026-11-20" },
    });
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "DN-1" } },
    );
    fireEvent.change(within(dialog).getByLabelText("Accepted for L1"), {
      target: { value: "10" },
    });
    const submit = within(dialog).getByRole("button", {
      name: "Record receipt",
    });
    await act(async () => fireEvent.click(submit));
    fireEvent.click(await within(dialog).findByLabelText(/separate delivery/));
    await act(async () => fireEvent.click(submit));
    // The tab reloads before the server answers.
    cleanup();
    renderOrder();
    const notice = screen.getByTestId(
      "purchase-order-receipt-dialog-unconfirmed",
    );
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(record).toHaveBeenCalledTimes(3);
    // The original confirmation again, not a new one on version 5.
    expect(record.mock.calls[2]![0]).toEqual(record.mock.calls[1]![0]);
    expect(record.mock.calls[2]![0]).toMatchObject({
      separateDelivery: true,
      expectedVersion: 4,
    });
    // The answer retires it: receipts can be recorded again.
    await waitFor(() =>
      expect(
        screen.queryByTestId("purchase-order-receipt-dialog-unconfirmed"),
      ).toBeNull(),
    );
    expect(
      screen.getByRole("button", { name: "Record receipt" }),
    ).toBeVisible();
  });

  it("resends an unanswered correction or cancellation after a reload instead of applying it twice", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceivingBuyer();
    // Each write commits, but the tab never gets its answer.
    const committed = () => {
      mocks.queries.set(
        GET_ORDER,
        issuedDetail(
          receivingDetail(30, { version: 5, exceptions: [heldException] }),
        ),
      );
      return new Promise<never>(() => {});
    };
    const correct = vi.fn((_args: object) => committed());
    const cancel = vi.fn((_args: object) => committed());
    registerTestMutation(CORRECT, correct);
    registerTestMutation(CANCEL_OUTSTANDING, cancel);
    const send = async (
      trigger: string,
      field: string | RegExp,
      value: string,
      confirmLabel: string,
    ) => {
      fireEvent.click(screen.getByRole("button", { name: trigger }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(field), {
        target: { value },
      });
      fireEvent.change(
        within(dialog).getByRole("textbox", { name: /Reason/ }),
        { target: { value: "Counted twice" } },
      );
      await act(async () => {
        fireEvent.click(
          within(dialog).getByRole("button", { name: confirmLabel }),
        );
      });
    };
    for (const [write, mutation, trigger, testId] of [
      [
        () =>
          send(
            "Correct the 2026-11-20 receipt",
            "Change for L1",
            "-5",
            "Record correction",
          ),
        correct,
        "Correct the 2026-11-20 receipt",
        "purchase-order-correct-dialog-unconfirmed",
      ],
      [
        () =>
          send("Cancel outstanding", /Cancel from L1/, "10", "Cancel quantity"),
        cancel,
        "Cancel outstanding",
        "purchase-order-cancel-outstanding-dialog-unconfirmed",
      ],
    ] as const) {
      mocks.queries.set(
        GET_ORDER,
        issuedDetail(receivingDetail(30, { exceptions: [heldException] })),
      );
      renderOrder();
      await write();
      // The tab reloads before the server answers.
      cleanup();
      renderOrder();
      expect(screen.queryByRole("button", { name: trigger })).toBeNull();
      const notice = screen.getByTestId(testId);
      await act(async () => {
        fireEvent.click(
          within(notice).getByRole("button", { name: "Send again" }),
        );
      });
      cleanup();
      expect(mutation).toHaveBeenCalledTimes(2);
      expect(mutation.mock.calls[1]![0]).toEqual(mutation.mock.calls[0]![0]);
      expect(mutation.mock.calls[1]![0]).toMatchObject({ expectedVersion: 4 });
    }
  });

  it("resends the original cancellation after a reload, so a line it fully canceled cannot turn the retry into extra units", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceivingBuyer();
    const source = receivingDetail(30).lines[0]!;
    const setBalance = (
      canceledL1: number,
      canceledL2: number,
      version: number,
    ) =>
      mocks.queries.set(
        GET_ORDER,
        issuedDetail(
          receivingDetail(30, {
            version,
            lines: [
              {
                ...source,
                canceledUnits: canceledL1,
                outstandingUnits: 30 - canceledL1,
              },
              {
                ...source,
                lineKey: "L2",
                canceledUnits: canceledL2,
                outstandingUnits: 30 - canceledL2,
              },
            ],
          }),
        ),
      );
    setBalance(0, 0, 4);
    // The server: a known request ID replays, a new one books its units.
    let canceledL2 = 0;
    const commands = new Set<string>();
    const cancel = vi.fn(
      (args: {
        requestId: string;
        lines: { lineKey: string; units: number }[];
      }) => {
        if (commands.has(args.requestId))
          return Promise.resolve({
            ok: true,
            value: { ok: true, id: "event-1", replayed: true },
          });
        commands.add(args.requestId);
        canceledL2 +=
          args.lines.find((line) => line.lineKey === "L2")?.units ?? 0;
        setBalance(30, canceledL2, 4 + commands.size);
        // The first commits, but the tab never gets its answer.
        return commands.size === 1
          ? new Promise<never>(() => {})
          : Promise.resolve(accepted("event-2"));
      },
    );
    registerTestMutation(CANCEL_OUTSTANDING, cancel);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Cancel outstanding" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Cancel from L2/), {
      target: { value: "5" },
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
      target: { value: "Supplier short shipped" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Cancel quantity" }),
      );
    });
    expect(cancel.mock.calls[0]![0]).toMatchObject({
      expectedVersion: 4,
      lines: [
        { lineKey: "L1", units: 30 },
        { lineKey: "L2", units: 5 },
      ],
    });
    // The tab reloads before the server answers. L1 now has nothing
    // outstanding, so a rebuilt form would send only L2 on version 5.
    cleanup();
    renderOrder();
    expect(
      screen.queryByRole("button", { name: "Cancel outstanding" }),
    ).toBeNull();
    const notice = screen.getByTestId(
      "purchase-order-cancel-outstanding-dialog-unconfirmed",
    );
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(cancel.mock.calls[1]![0]).toEqual(cancel.mock.calls[0]![0]);
    expect(canceledL2).toBe(5);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cancel outstanding" }),
      ).toBeVisible(),
    );
  });

  it("resends a separate mixed service and goods delivery exactly after its service line is complete", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    const source = receivingDetail(10).lines[0]!;
    const balances = (applied: boolean) =>
      mocks.queries.set(GET_RECEIPTS, {
        ok: true,
        value: receivingDetail(10, {
          version: applied ? 5 : 4,
          lines: [
            {
              ...source,
              description: "Installation service",
              acceptedUnits: applied ? 60 : 0,
              outstandingUnits: applied ? 0 : 60,
            },
            {
              ...source,
              lineKey: "L2",
              acceptedUnits: applied ? 20 : 10,
              outstandingUnits: applied ? 40 : 50,
            },
          ],
        }),
      });
    balances(false);
    let confirmations = 0;
    const record = vi.fn((args: { separateDelivery?: boolean }) => {
      if (!args.separateDelivery)
        return Promise.resolve({
          ok: true,
          value: {
            ok: false,
            code: "DUPLICATE_DELIVERY",
            field: "deliveryReference",
          },
        });
      if (++confirmations > 1) return Promise.resolve(accepted("e-2"));
      // The server commits, but the tab never gets its answer.
      balances(true);
      return new Promise<never>(() => {});
    });
    registerTestMutation(RECORD, record);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Received on/), {
      target: { value: "2026-11-20" },
    });
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "DN-1" } },
    );
    fireEvent.change(within(dialog).getByLabelText("Accepted for L2"), {
      target: { value: "10" },
    });
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: /service.*L1/i }),
    );
    const confirm = within(dialog).getByRole("button", {
      name: "Record receipt",
    });
    await act(async () => fireEvent.click(confirm));
    fireEvent.click(await within(dialog).findByLabelText(/separate delivery/));
    await act(async () => fireEvent.click(confirm));
    expect(record.mock.calls[1]![0]).toMatchObject({
      expectedVersion: 4,
      lines: [
        { lineKey: "L1", acceptedUnits: 60, service: true },
        { lineKey: "L2", acceptedUnits: 10 },
      ],
    });
    // The tab reloads before the server answers; the service line is now
    // complete, so a rebuilt form would send only the goods on version 5.
    cleanup();
    renderOrder();
    const notice = screen.getByTestId(
      "purchase-order-receipt-dialog-unconfirmed",
    );
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(record).toHaveBeenCalledTimes(3);
    expect(record.mock.calls[2]![0]).toEqual(record.mock.calls[1]![0]);
  });

  it.each([
    [
      "thrown",
      () => Promise.reject(new Error("ArgumentValidationError: extra field")),
      "Could not save. Check your connection and try again.",
    ],
    [
      "refused",
      () =>
        Promise.resolve({
          ok: true,
          value: { ok: false, code: "STALE_REVISION" },
        }),
      "This order changed while you had it open. Review the latest revision.",
    ],
  ] as const)(
    "retires a %s resend with neutral copy before receipts resume",
    async (_, answer, reason) => {
      openFrom(HUB_ORIGIN, ORDER_URL);
      asReceivingBuyer();
      const original = {
        orderId: "po-1",
        expectedIssuedRevision: 1,
        expectedVersion: 4,
        reason: "Supplier short shipped",
        stillNeeded: false,
        lines: [{ lineKey: "L1", units: 30 }],
      };
      const key = JSON.stringify(original);
      const requestId = "00000000-0000-0000-0000-000000000002";
      const store =
        "fg-requests:org-a:user-a:purchase-order-cancel-outstanding-dialog:po-1";
      window.sessionStorage.setItem(
        store,
        JSON.stringify({ [key]: requestId, "@minted": { [key]: Date.now() } }),
      );
      const cancel = vi.fn(answer);
      registerTestMutation(CANCEL_OUTSTANDING, cancel);
      renderOrder();
      expect(
        screen.queryByRole("button", { name: "Cancel outstanding" }),
      ).toBeNull();
      const notice = screen.getByTestId(
        "purchase-order-cancel-outstanding-dialog-unconfirmed",
      );
      await act(async () => {
        fireEvent.click(
          within(notice).getByRole("button", { name: "Send again" }),
        );
      });
      // A server error is definitive too: the mutation did not commit.
      expect(cancel).toHaveBeenCalledExactlyOnceWith({
        ...original,
        requestId,
      });
      expect(
        screen.queryByTestId(
          "purchase-order-cancel-outstanding-dialog-unconfirmed",
        ),
      ).toBeNull();
      expect(
        screen.getByTestId(
          "purchase-order-cancel-outstanding-dialog-resend-refused",
        ),
      ).toHaveTextContent(
        `The earlier change wasn’t sent again.${reason} Check whether it was recorded before you make the change again.`,
      );
      expect(
        screen.getByRole("button", { name: "Cancel outstanding" }),
      ).toBeVisible();
      expect(window.sessionStorage.getItem(store)).toBeNull();
    },
  );

  it("answers a denied resend beside its recorded correction without saying it was not recorded", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceivingBuyer();
    const original = {
      orderId: "po-1",
      expectedIssuedRevision: 1,
      expectedVersion: 4,
      eventId: "e-1",
      note: "Counted twice",
      lines: [{ lineKey: "L1", deltaUnits: -5 }],
    };
    const key = JSON.stringify(original);
    window.sessionStorage.setItem(
      "fg-requests:org-a:user-a:purchase-order-correct-dialog:po-1:e-1",
      JSON.stringify({ [key]: "00000000-0000-0000-0000-000000000001" }),
    );
    const state = receivingDetail(25, { version: 5 });
    const [receipt] = state.events!;
    const recorded = {
      ...receipt!,
      eventId: "e-2",
      kind: "CORRECTION",
      correctsEventId: "e-1",
      note: "Counted twice",
      lines: [{ lineKey: "L1", units: -5 }],
    };
    mocks.queries.set(
      GET_ORDER,
      issuedDetail({ ...state, events: [receipt!, recorded] }),
    );
    // The original committed; this resend lacks the receiving grant now.
    registerTestMutation(CORRECT, async () => denied);
    renderOrder();
    expect(screen.getByTestId("purchase-order-receipts")).toHaveTextContent(
      "Counted twice",
    );
    const notice = screen.getByTestId(
      "purchase-order-correct-dialog-unconfirmed",
    );
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(screen.queryByText(/not recorded/)).toBeNull();
    expect(
      screen.getByTestId("purchase-order-correct-dialog-resend-refused"),
    ).toHaveTextContent(
      "The earlier change wasn’t sent again.You do not have permission to do this. Check whether it was recorded before you make the change again.",
    );
  });

  /**
   * Reload onto a pending correction's guard entry, optionally open and
   * cancel another dialog, then resend: one Back reaches the origin.
   */
  async function resendOnGuardEntry(otherDialogFirst: boolean) {
    const origin = "/th/purchasing?view=orders#restore";
    openFrom(origin, ORDER_URL);
    asReceivingBuyer();
    // The previous document opened a correction dialog, confirmed it and
    // reloaded while the write was pending.
    const overlay = ORDER_URL.replace("#copy", "&overlayPrevious=1#copy");
    window.history.pushState(
      {
        ...window.history.state,
        overlayPreviousOrigin: "foreground:PreviousDocument",
        overlayPreviousOriginIndex: 1,
        overlayPreviousEntry: "old:1",
      },
      "",
      overlay,
    );
    window.history.pushState(
      { ...window.history.state, __storageWorkspaceGuard: "previous-guard" },
      "",
      overlay,
    );
    stopHistory?.();
    const original = {
      orderId: "po-1",
      expectedIssuedRevision: 1,
      expectedVersion: 4,
      eventId: "e-1",
      note: "Counted twice",
      lines: [{ lineKey: "L1", deltaUnits: -5 }],
    };
    const requestId = "00000000-0000-0000-0000-000000000001";
    const key = JSON.stringify(original);
    window.sessionStorage.setItem(
      "fg-requests:org-a:user-a:purchase-order-correct-dialog:po-1:e-1",
      JSON.stringify({ [key]: requestId, "@minted": { [key]: Date.now() } }),
    );
    mocks.queries.set(
      GET_ORDER,
      issuedDetail(receivingDetail(25, { version: 5 })),
    );
    const correct = vi.fn().mockResolvedValue({
      ok: true,
      value: { ok: true, id: "e-2", replayed: true },
    });
    registerTestMutation(CORRECT, correct);
    // A fresh shell.
    renderOrder();
    stopHistory = trackAppHistory();
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(href()).toBe(overlay);
    if (otherDialogFirst) {
      // Its entry sits above the guard entry until Cancel consumes it.
      fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
      const other = await screen.findByRole("dialog");
      fireEvent.click(within(other).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(href()).toBe(overlay));
    }
    const notice = screen.getByTestId(
      "purchase-order-correct-dialog-unconfirmed",
    );
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(correct).toHaveBeenCalledExactlyOnceWith({
      ...original,
      requestId,
    });
    // The settled write consumes the guard entry, then the dialog entry
    // it sat on, keeping the order's query and hash.
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(origin));
  }

  it("one Back after a resent correction reaches the localized origin, past the previous document's guard and dialog entries", () =>
    resendOnGuardEntry(false));

  it("one Back after a resent correction reaches the localized origin even after another dialog was opened and canceled first", () =>
    resendOnGuardEntry(true));

  it("offers another buyer the exception whose owner can no longer resolve it", () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceivingBuyer();
    const former = { userId: "u-9", name: "Former buyer" };
    const orphaned = { ...heldException, owner: former, ownedByViewer: false };
    mocks.queries.set(
      GET_ORDER,
      issuedDetail(receivingDetail(30, { exceptions: [orphaned] })),
    );
    const view = renderOrder();
    expect(
      screen.queryByRole("button", { name: "Resolve the exception on L1" }),
    ).toBeNull();
    mocks.queries.set(
      GET_ORDER,
      issuedDetail(
        receivingDetail(30, {
          exceptions: [{ ...orphaned, takeoverAvailable: true }],
        }),
      ),
    );
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    expect(
      screen.getByRole("button", { name: "Resolve the exception on L1" }),
    ).toBeVisible();
  });

  it("keeps a pending receipt protected from native Back and consumes its dialog when the write settles", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    let finish: (() => void) | undefined;
    registerTestMutation(
      RECORD,
      vi.fn(
        () =>
          new Promise<ReturnType<typeof accepted>>((resolve) => {
            finish = () => resolve(accepted("e-1"));
          }),
      ),
    );
    const view = renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "SR-7" } },
    );
    fireEvent.click(
      within(dialog).getByLabelText("Service for L1 performed in full"),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Record receipt" }),
    );
    await nativeBack();
    expect(dialog).toBeVisible();
    mocks.queries.set(GET_RECEIPTS, {
      ok: true,
      value: receivingDetail(60, { receivingStatus: "CLOSED" }),
    });
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    await act(async () => finish?.());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      within(screen.getByTestId("purchase-order-receiving")).getByText(
        "Received",
      ),
    ).toBeVisible();
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("corrects a receipt, cancels outstanding quantity as still needed and resolves an exception on the buyer's order", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceivingBuyer();
    const correct = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: false, code: "OVER_CORRECTION", field: "lines.0" },
      })
      .mockResolvedValueOnce(accepted("e-2"));
    const cancel = vi.fn().mockResolvedValue(accepted("e-3"));
    const resolve = vi.fn().mockResolvedValue(accepted("x-1"));
    registerTestMutation(CORRECT, correct);
    registerTestMutation(CANCEL_OUTSTANDING, cancel);
    registerTestMutation(RESOLVE, resolve);
    renderOrder();
    const panel = screen.getByTestId("purchase-order-receiving");
    expect(panel).toHaveTextContent(
      "Issued 60 box · accepted 30 box · canceled 0 box · outstanding 30 box",
    );
    expect(
      within(panel).getByText("Owner: Buyer", { exact: false }),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Correct the 2026-11-20 receipt" }),
    );
    let dialog = await screen.findByRole("dialog", {
      name: "Correct the 2026-11-20 receipt",
    });
    fireEvent.change(within(dialog).getByLabelText("Change for L1"), {
      target: { value: "-31" },
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
      target: { value: "Counted twice" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record correction" }),
      );
    });
    expect(dialog).toHaveTextContent(
      "The correction is larger than what this receipt accepted.",
    );
    fireEvent.change(within(dialog).getByLabelText("Change for L1"), {
      target: { value: "-5" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record correction" }),
      );
    });
    // Each command sends the receiving balance version it was opened on.
    expect(correct).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedIssuedRevision: 1,
      expectedVersion: 4,
      eventId: "e-1",
      note: "Counted twice",
      lines: [{ lineKey: "L1", deltaUnits: -5 }],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Cancel outstanding" }));
    dialog = await screen.findByRole("dialog", {
      name: "Cancel outstanding quantity on PO-000001?",
    });
    expect(within(dialog).getByLabelText(/Cancel from L1/)).toHaveValue("30");
    fireEvent.click(within(dialog).getByLabelText(/Still needed/));
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
      target: { value: "Supplier out of stock" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Cancel quantity" }),
      );
    });
    expect(cancel).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedIssuedRevision: 1,
      expectedVersion: 4,
      reason: "Supplier out of stock",
      stillNeeded: true,
      lines: [{ lineKey: "L1", units: 30 }],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(
      screen.getByRole("button", { name: "Resolve the exception on L1" }),
    );
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Note/ }), {
      target: { value: "Supplier collects it" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Resolve" }));
    });
    expect(resolve).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      exceptionId: "x-1",
      expectedIssuedRevision: 1,
      expectedVersion: 4,
      resolution: "RETURN",
      note: "Supplier collects it",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });
});

const send = (extra: object = {}) => ({
  dispatchId: "dsp-1",
  revision: 1,
  method: "PROVIDER",
  channel: "EMAIL",
  recipient: "po@siam.example",
  state: "QUEUED",
  nextAction: "WAIT",
  uncertain: false,
  version: 1,
  attempts: [],
  checking: false,
  owner: buyer,
  ownedByViewer: true,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});
const authorized = revision(1, {
  authorized: { by: buyer, at: 1, beyondEnvelope: false },
});
/** An authorized order whose current revision has `delivery` as its send. */
const sending = (delivery?: ReturnType<typeof send>, order: object = {}) => {
  const value = detail(
    {
      revisionStatus: "AUTHORIZED",
      nextAction: "SEND",
      ...(delivery
        ? {
            delivery: {
              state: delivery.state,
              nextAction: delivery.nextAction,
            },
          }
        : {}),
      ...order,
    },
    [authorized],
  );
  return delivery
    ? { ...value, value: { ...value.value, deliveries: [delivery] } }
    : value;
};

describe("supplier delivery from the order", () => {
  it("shows the automatic release decision with its reasons and rule versions, and leaves the buyer's release in place", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    const held = sending();
    mocks.queries.set(GET_ORDER, {
      ...held,
      value: {
        ...held.value,
        automaticRelease: {
          decisionId: "d-1",
          orderId: "po-1",
          orderNumber: "PO-000001",
          revision: 1,
          supplierName: "Siam Safety",
          mode: "ENABLED",
          outcome: "HELD",
          reasons: ["ORDER_LIMIT", "DAILY_LIMIT"],
          organizationRuleVersion: 4,
          supplierRuleVersion: 2,
          totalMinor: 60000,
          currency: "THB",
          day: "2026-11-30",
          basis: [
            {
              lineKey: "L1",
              orderId: "po-0",
              orderNumber: "PO-000000",
              revision: 1,
            },
          ],
          evaluatedAt: 1,
        },
      },
    });
    renderOrder();
    const panel = screen.getByTestId("purchase-order-automatic-release");
    expect(
      within(panel).getByRole("heading", { name: "Automatic release" }),
    ).toBeVisible();
    expect(panel).toHaveTextContent("Held for the buyer");
    expect(panel).toHaveTextContent(
      "Enabled · organization rule version 4 · supplier rule version 2",
    );
    expect(panel).toHaveTextContent(
      "The order total is above the per-order limit.",
    );
    expect(panel).toHaveTextContent("Releasing it would exceed today's limit.");
    expect(panel).toHaveTextContent("Repeats PO-000000");
    // A held order stays for the buyer to release.
    expect(
      screen.getByRole("button", { name: "Send to supplier" }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("queues the authorized revision, shows its dispatch state and consumes the dialog before the next Back", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    mocks.queries.set(GET_ORDER, sending());
    let finish: (() => void) | undefined;
    const release = vi.fn(
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted("dsp-1"));
        }),
    );
    registerTestMutation(RELEASE, release);
    const view = renderOrder();
    expect(screen.queryByTestId("purchase-order-delivery")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send to supplier" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Send PO-000001 revision 1 to the supplier?",
    });
    expect(dialog).toHaveTextContent(
      "issued only when the email provider accepts it",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Queue send" }));
    expect(release).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      orderId: "po-1",
      expectedRevision: 1,
    });
    // A pending release cannot be dismissed by native Back.
    await nativeBack();
    expect(dialog).toBeVisible();
    mocks.queries.set(GET_ORDER, sending(send()));
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    await act(async () => finish?.());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    const panel = screen.getByTestId("purchase-order-delivery");
    expect(panel).toHaveTextContent("Queued");
    expect(panel).toHaveTextContent("To po@siam.example");
    expect(panel).toHaveTextContent("Waiting for the email provider.");
    expect(
      screen.queryByRole("button", { name: "Send to supplier" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Record manual send" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Change order" })).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("native Back closes the release dialog before leaving the order, and Cancel then Back leaves for the actual origin", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    mocks.queries.set(GET_ORDER, sending());
    const release = vi.fn();
    registerTestMutation(RELEASE, release);
    renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Send to supplier" }));
    await screen.findByRole("dialog");
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(ORDER_URL);
    fireEvent.click(screen.getByRole("button", { name: "Send to supplier" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
    expect(release).not.toHaveBeenCalled();
  });

  it("retries a failed send and checks an uncertain one for its owner only, each consuming its dialog", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    const failed = send({
      state: "FAILED",
      nextAction: "RETRY",
      failureCode: "RECIPIENT_REJECTED",
      version: 4,
      attempts: [
        {
          number: 1,
          startedAt: 1,
          recipient: "po@siam.example",
          outcome: "FAILED",
        },
      ],
    });
    mocks.queries.set(GET_ORDER, sending(failed));
    const retry = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: false, code: "STALE_REVISION" },
      })
      .mockResolvedValueOnce(accepted("dsp-1"));
    const reconcile = vi.fn().mockResolvedValue(accepted("dsp-1"));
    registerTestMutation(RETRY, retry);
    registerTestMutation(RECONCILE, reconcile);
    const view = renderOrder();
    const panel = screen.getByTestId("purchase-order-delivery");
    expect(panel).toHaveTextContent("Not delivered");
    expect(panel).toHaveTextContent(
      "The email provider refused it (RECIPIENT_REJECTED).",
    );
    expect(panel).toHaveTextContent("Attempt 1");
    // A failed send may still be recorded as sent by hand.
    expect(
      screen.getByRole("button", { name: "Record manual send" }),
    ).toBeVisible();
    fireEvent.click(within(panel).getByRole("button", { name: "Retry send" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Retry sending revision 1?",
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    });
    expect(dialog).toHaveTextContent(
      "This order changed while you had it open.",
    );
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    });
    expect(retry).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      dispatchId: "dsp-1",
      expectedVersion: 4,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));

    const unknown = send({
      state: "UNKNOWN",
      nextAction: "RECONCILE",
      uncertain: true,
      failureCode: "LEASE_EXPIRED",
      version: 6,
    });
    mocks.queries.set(GET_ORDER, sending(unknown));
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    expect(panel).toHaveTextContent(
      "Next: check the delivery status before anything is sent again.",
    );
    expect(screen.queryByRole("button", { name: "Change order" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Record manual send" }),
    ).toBeNull();
    fireEvent.click(
      within(panel).getByRole("button", { name: "Check delivery status" }),
    );
    const check = await screen.findByRole("dialog", {
      name: "Check what happened to revision 1?",
    });
    expect(check).toHaveTextContent("Nothing is sent.");
    await act(async () => {
      fireEvent.click(
        within(check).getByRole("button", { name: "Check status" }),
      );
    });
    expect(reconcile).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      dispatchId: "dsp-1",
      expectedVersion: 6,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));

    // Another releaser sees the state but not the owner's recovery actions.
    mocks.queries.set(GET_ORDER, sending({ ...unknown, ownedByViewer: false }));
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    expect(
      within(panel).queryByRole("button", { name: "Check delivery status" }),
    ).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("acknowledges a late acceptance after cancellation in Thai, asking before a typed note is discarded", async () => {
    openFrom(
      "/th/purchasing?view=exceptions#sends",
      "/th/purchasing/orders/po-1?view=exceptions",
    );
    const conflict = send({
      state: "CANCELED",
      nextAction: "CONTACT_SUPPLIER",
      conflict: "ACCEPTED_AFTER_CANCEL",
      acceptedAt: 5,
      version: 9,
    });
    mocks.queries.set(
      GET_ORDER,
      sending(conflict, { status: "CANCELED", nextAction: "NONE" }),
    );
    const acknowledge = vi.fn().mockResolvedValue(accepted("dsp-1"));
    registerTestMutation(ACKNOWLEDGE, acknowledge);
    render(<PurchaseOrderDetail orderId="po-1" />, "th");
    const panel = screen.getByTestId("purchase-order-delivery");
    expect(panel).toHaveTextContent(
      "พบว่าผู้ให้บริการอีเมลรับการส่งแล้ว หลังจากยกเลิกใบสั่งซื้อ",
    );
    expect(screen.queryByRole("button", { name: "ส่งให้ผู้ขาย" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "รับทราบ" }));
    const dialog = await screen.findByRole("dialog", {
      name: "รับทราบการส่ง PO-000001",
    });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /สิ่งที่แจ้งผู้ขาย/ }),
      { target: { value: "แจ้งผู้ขายแล้วว่ายกเลิก" } },
    );
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "ละทิ้งการเปลี่ยนแปลง?",
    });
    fireEvent.click(within(guard).getByRole("button", { name: "แก้ไขต่อ" }));
    await waitFor(() =>
      expect(screen.getByDisplayValue("แจ้งผู้ขายแล้วว่ายกเลิก")).toBeVisible(),
    );
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "รับทราบ" }));
    });
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      dispatchId: "dsp-1",
      expectedVersion: 9,
      note: "แจ้งผู้ขายแล้วว่ายกเลิก",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(href()).toBe("/th/purchasing/orders/po-1?view=exceptions"),
    );
    await nativeBack();
    await waitFor(() =>
      expect(href()).toBe("/th/purchasing?view=exceptions#sends"),
    );
  });

  it("consumes acknowledgement when an old exception closes before its write resolves", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    const oldSend = send({
      dispatchId: "dsp-old",
      revision: 2,
      state: "CANCELED",
      nextAction: "CONTACT_SUPPLIER",
      conflict: "ACCEPTED_AFTER_CANCEL",
      acceptedAt: 5,
      version: 9,
      ownedByViewer: false,
      recoverableByViewer: true,
    });
    const issued = detail(
      { revision: 2, dispatchStatus: "ISSUED", issuedRevision: 1 },
      [authorized],
    );
    const project = (delivery: ReturnType<typeof send>) => ({
      ...issued,
      value: { ...issued.value, deliveries: [delivery] },
    });
    mocks.queries.set(GET_ORDER, project(oldSend));
    let finish: (() => void) | undefined;
    const acknowledge = vi.fn(
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted("dsp-old"));
        }),
    );
    registerTestMutation(ACKNOWLEDGE, acknowledge);
    const view = renderOrder();
    expect(screen.getByTestId("purchase-order-delivery")).toHaveTextContent(
      "Taking an action assigns this send to you",
    );
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Confirmed the cancellation with the supplier" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Acknowledge" }),
    );
    mocks.queries.set(
      GET_ORDER,
      project(
        send({
          ...oldSend,
          nextAction: "NONE",
          version: 10,
          recoverableByViewer: false,
          ownedByViewer: true,
        }),
      ),
    );
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    expect(dialog).toBeVisible();
    await nativeBack();
    expect(dialog).toBeVisible();
    await act(async () => finish?.());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(ORDER_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("announces loading once when both Exceptions feeds are pending", () => {
    openDirectly("/en/purchasing?view=exceptions");
    mocks.queries.delete(LIST_EXCEPTIONS);
    mocks.queries.delete(LIST_SENDS);
    render(<PurchasingHub />);
    const panel = screen.getByRole("tabpanel", { name: "Items to review" });
    expect(within(panel).getAllByTestId("panel-LOADING")).toHaveLength(1);
  });

  describe.each([
    { unavailable: LIST_EXCEPTIONS, emptyMessage: "No sends need attention." },
    {
      unavailable: LIST_SENDS,
      emptyMessage: "No receipt exceptions need attention.",
    },
  ])("with $unavailable unavailable", ({ unavailable, emptyMessage }) => {
    it.each([
      [undefined, "panel-LOADING"],
      [denied, "panel-DENIED"],
      [new Error("feed unavailable"), "panel-ERROR"],
    ] as const)(
      "describes only the confirmed empty feed beside %s",
      (result, status) => {
        openDirectly("/en/purchasing?view=exceptions");
        mocks.queries.set(unavailable, result);
        const hub = render(<PurchasingHub />);
        const panel = screen.getByRole("tabpanel", { name: "Items to review" });
        expect(within(panel).getByTestId(status)).toBeVisible();
        expect(within(panel).getByText(emptyMessage)).toBeVisible();
        expect(
          within(panel).queryByText("No sends or receipts need attention."),
        ).toBeNull();
        mocks.queries.set(unavailable, {
          ok: true,
          value: { items: [], isDone: true },
        });
        hub.rerender(
          <NavigationGuardProvider>
            <PurchasingHub />
          </NavigationGuardProvider>,
        );
        expect(
          within(panel).getByText("No sends or receipts need attention."),
        ).toBeVisible();
      },
    );
  });

  it("lists sends needing a decision beside receipt exceptions in the Exceptions queue", () => {
    openDirectly("/en/purchasing?view=exceptions");
    mocks.queries.set(ACCESS, {
      ok: true,
      value: { permissions: ["procurement.order.release"] },
    });
    mocks.queries.set(LIST_ORDERS, denied);
    mocks.queries.set(LIST_EXCEPTIONS, denied);
    mocks.queries.set(LIST_SENDS, {
      ok: true,
      value: {
        items: [
          {
            dispatchId: "dsp-1",
            orderId: "po-1",
            orderNumber: "PO-000001",
            revision: 2,
            state: "UNKNOWN",
            nextAction: "RECONCILE",
            failureCode: "LEASE_EXPIRED",
            owner: buyer,
            updatedAt: 1,
          },
        ],
        isDone: true,
      },
    });
    const hub = render(<PurchasingHub />);
    expect([...mocks.active]).toEqual([ACCESS, LIST_SENDS]);
    expect(
      screen.getByRole("heading", { name: "Items to review" }),
    ).toBeVisible();
    const row = screen.getByRole("link", {
      name: "PO-000001 revision 2 send",
    });
    expect(row).toHaveAttribute(
      "href",
      "/purchasing/orders/po-1?view=exceptions",
    );
    expect(row).toHaveTextContent("Revision 2 · Outcome unknown");
    expect(row).toHaveTextContent(
      "The send stopped before the provider answered.",
    );
    expect(row).toHaveTextContent("Next: check the delivery status");

    // A buyer-releaser can read both sections. A denied or failed receipt read
    // must leave the authorized send visible.
    mocks.queries.set(ACCESS, {
      ok: true,
      value: {
        permissions: [
          "procurement.sourcing.manage",
          "procurement.order.release",
        ],
      },
    });
    mocks.active.clear();
    hub.rerender(
      <NavigationGuardProvider>
        <PurchasingHub />
      </NavigationGuardProvider>,
    );
    expect([...mocks.active]).toEqual([ACCESS, LIST_EXCEPTIONS, LIST_SENDS]);
    const panel = screen.getByRole("tabpanel", { name: "Items to review" });
    expect(within(panel).getByTestId("panel-DENIED")).toBeVisible();
    expect(
      within(panel).getByRole("link", { name: "PO-000001 revision 2 send" }),
    ).toBeVisible();
    mocks.queries.set(LIST_EXCEPTIONS, new Error("receipts failed"));
    hub.rerender(
      <NavigationGuardProvider>
        <PurchasingHub />
      </NavigationGuardProvider>,
    );
    expect(within(panel).getByTestId("panel-ERROR")).toBeVisible();
    expect(
      within(panel).getByRole("link", { name: "PO-000001 revision 2 send" }),
    ).toBeVisible();
  });
});

describe("round 9 audit regressions", () => {
  it("keeps a checked service flag clearable after another receipt clears the balance", async () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    asReceiver();
    mocks.queries.set(GET_RECEIPTS, { ok: true, value: receivingDetail(30) });
    const record = vi.fn().mockResolvedValue(accepted("e-2"));
    registerTestMutation(RECORD, record);
    const view = renderOrder();
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = await screen.findByRole("dialog");
    const service = within(dialog).getByLabelText(
      "Service for L1 performed in full",
    );
    fireEvent.click(service);
    fireEvent.change(
      within(dialog).getByLabelText(/Delivery note or reference/),
      { target: { value: "NEW-REF" } },
    );
    mocks.queries.set(GET_RECEIPTS, {
      ok: true,
      value: receivingDetail(60, { receivingStatus: "CLOSED", version: 5 }),
    });
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseOrderDetail orderId="po-1" />
      </NavigationGuardProvider>,
    );
    // The flag the next send would carry stays in reach.
    expect(service).toBeChecked();
    expect(service).toBeEnabled();
    fireEvent.click(service);
    expect(service).not.toBeChecked();
    expect(service).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Held for review for L1"), {
      target: { value: "2" },
    });
    chooseOption("Reason held for L1", "Damaged");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Record receipt" }),
      );
    });
    expect(record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        lines: [
          {
            lineKey: "L1",
            acceptedUnits: 0,
            exceptionUnits: 2,
            exceptionReason: "DAMAGED",
          },
        ],
      }),
    );
  });

  it("asks for a current supplier when the chosen one leaves the picker", async () => {
    openFrom(ORIGIN, HUB_ORIGIN);
    const create = vi.fn().mockResolvedValue(accepted("po-2"));
    registerTestMutation(CREATE_ORDER, create);
    const view = render(<PurchasingHub />);
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Order Nitrile gloves from PR-000001",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create order draft" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("combobox", { name: "Supplier" }),
    ).toHaveTextContent("Siam Safety");
    mocks.queries.set(ELIGIBLE_SUPPLIERS, {
      ok: true,
      value: {
        items: [{ supplierId: "s-2", name: "Other supplier", currency: "THB" }],
        isDone: true,
      },
    });
    view.rerender(
      <NavigationGuardProvider>
        <PurchasingHub />
      </NavigationGuardProvider>,
    );
    const confirm = within(dialog).getByRole("button", {
      name: "Create draft",
    });
    expect(confirm).toBeDisabled();
    chooseOption("Supplier", "Other supplier");
    expect(confirm).toBeEnabled();
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ supplierId: "s-2" }),
    );
  });

  it("allows wide issued line amounts to wrap in the supplier copy", () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    const amount = Number.MAX_SAFE_INTEGER - 14_600;
    const issued = revision(1, {
      lines: [line(1, amount), { ...line(2, 7_300), lineKey: "L2" }],
      subtotalMinor: Number.MAX_SAFE_INTEGER,
      totalMinor: Number.MAX_SAFE_INTEGER,
    });
    mocks.queries.set(
      GET_ORDER,
      detail(
        {
          issuedRevision: 1,
          dispatchStatus: "ISSUED",
          revisionStatus: "AUTHORIZED",
        },
        [issued],
      ),
    );
    renderOrder();
    const copy = within(screen.getByTestId("purchase-order-supplier-copy"));
    const cells = copy.getAllByRole("cell");
    expect(cells[3]).toHaveTextContent("90,071,992,547,263.91");
    expect(cells[3]).toHaveClass("wrap-anywhere");
    expect(cells[3]).not.toHaveClass("whitespace-nowrap");
    expect(cells[7]).toHaveTextContent("146.00");
    expect(copy.getAllByText(/90,071,992,547,409\.91/)).toHaveLength(2);
  });

  it("constrains supplier copy columns and wraps long unbroken identifiers, contacts, and supplier notes for print (PUR-13)", () => {
    openFrom(HUB_ORIGIN, ORDER_URL);
    const longIdentifier = "SKU-LONG-UNBROKEN-".padEnd(190, "X");
    const longNote = "TRACKING-REF-SINGLE-TOKEN-".padEnd(140, "9") + "-END";
    const base = sending();
    mocks.queries.set(GET_ORDER, {
      ...base,
      value: {
        ...base.value,
        revisions: [
          {
            ...base.value.revisions[0]!,
            lines: [
              {
                ...base.value.revisions[0]!.lines[0]!,
                description: longIdentifier,
              },
            ],
            terms: {
              ...base.value.revisions[0]!.terms,
              supplierNote: longNote,
            },
          },
        ],
      },
    });
    renderOrder();
    const copy = screen.getByTestId("purchase-order-supplier-copy");
    const table = within(copy).getByRole("table");
    expect(table).toHaveClass("table-fixed");
    expect(table.querySelectorAll("colgroup col")).toHaveLength(4);
    expect(within(copy).getByText(longIdentifier)).toHaveClass("wrap-anywhere");
    expect(within(copy).getByText(new RegExp(longNote))).toHaveClass(
      "wrap-anywhere",
    );
    // Control: line amount and grand total stay present and internal PR numbers stay excluded from supplier copy.
    expect(copy).not.toHaveTextContent("PR-000001");
  });
});
