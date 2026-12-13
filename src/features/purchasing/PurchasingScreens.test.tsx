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
    const data = mocks.queries.get(name);
    if (data instanceof Error) return { status: "error", error: data };
    return data === undefined
      ? { status: "pending" }
      : { status: "success", data };
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    mocks.active.add(name);
    return mocks.queries.get(name);
  },
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  // Purchasing needs sign-in only: no warehouse is selected or readable.
  useWorkspace: () => ({
    readiness: { kind: "DENIED", requestId: "r" },
    authenticated: true,
    denied: true,
    failed: false,
    permissionsReady: false,
    navigationPermissions: [],
    warehouses: [],
  }),
}));
// The member's grants are those the Purchasing access read returns.
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => {
      const access = mocks.queries.get(ACCESS) as
        { ok: true; value: { permissions: string[] } } | undefined;
      const held = access?.ok ? access.value.permissions : [];
      return held.includes("procurement.request.own")
        ? [...held, "procurement.request.create", "procurement.request.update"]
        : held;
    },
  ),
);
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
  useAuth: () => ({ userId: "user-a", orgId: "org-a", sessionId: "session-a" }),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) => key,
}));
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
import RequestPage from "@/app/[locale]/(desktop)/purchasing/requests/[requestId]/page";
import PurchasingPage from "@/app/[locale]/(desktop)/purchasing/page";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { GUARD_HISTORY_KEY, trackAppHistory } from "@/lib/browser/appHistory";
import { browserQueryEvent } from "@/lib/browser/history";
import { PurchaseRequestDetail } from "./PurchaseRequestDetail";
import { NewPurchaseRequest } from "./PurchaseRequestForm";
import { PurchasingHub } from "./PurchasingHub";

const ACCESS = getFunctionName(api.procurement.requests.access);
const LIST_MINE = getFunctionName(api.procurement.requests.listMine);
const LIST_ASSIGNED = getFunctionName(api.procurement.approvals.listAssigned);
const GET_MINE = getFunctionName(api.procurement.requests.getMine);
const GET_ASSIGNED = getFunctionName(api.procurement.approvals.getAssigned);
const LIST_ORDERS = getFunctionName(api.procurement.orders.listQueue);
const REQUEST_SOURCING = getFunctionName(
  api.procurement.orders.requestSourcing,
);
const DESTINATIONS = getFunctionName(api.procurement.requests.destinations);
const alpha = {
  warehouseId: "wh-alpha",
  code: "ALPHA",
  name: "Warehouse ALPHA",
};
const CREATE = api.procurement.requests.createDraft;
const UPDATE = api.procurement.requests.updateDraft;
const SUBMIT = api.procurement.requests.submit;
const DECIDE = api.procurement.approvals.decide;

const HUB_ORIGIN = "/en/purchasing?view=approvals#queue";
const NEW_URL = "/en/purchasing/requests/new";
const DETAIL_URL = "/en/purchasing/requests/pr-1?tab=lines#top";
const REQUEST_STORE = "fg-requests:org-a:user-a:purchase-request";
const COPY_URL = "/en/purchasing/requests/new?copyFrom=pr-1";
const denied = { ok: false, requestId: "r", denial: {} };
const accepted = (id = "pr-1") => ({
  ok: true,
  value: { ok: true, id, replayed: false },
});
const summary = {
  purchaseRequestId: "pr-1",
  number: "PR-000001",
  title: "Safety stock",
  status: "SUBMITTED" as const,
  department: "Production",
  currency: "THB",
  totalMinor: 4998,
  requesterName: "Somchai",
  updatedAt: 1,
};
const request = {
  purchaseRequestId: "pr-1",
  number: "PR-000001",
  title: "Safety stock",
  status: "SUBMITTED" as string,
  revision: 2,
  version: 5,
  department: "Production",
  category: "PPE",
  currency: "THB",
  destinationWarehouseId: "wh-alpha",
  destination: "Warehouse ALPHA",
  lines: [
    {
      lineKey: "L1",
      description: "Nitrile gloves",
      quantityUnits: 2500,
      quantityScale: 3,
      unit: "box",
      unitPriceMinor: 1999,
      amountMinor: 4998,
    },
  ],
  totalMinor: 4998,
  requester: { userId: "u-1", name: "Somchai" },
  route: {
    matchedBy: "RULE" as const,
    ruleName: "Production",
    policyVersion: 1,
    approvers: [{ userId: "u-2", name: "Approver" }],
  },
  decisions: [] as object[],
  updatedAt: 1,
};

let stopHistory: (() => void) | undefined;
beforeEach(() => {
  window.history.replaceState({}, "", "/");
  window.sessionStorage.clear();
  window.localStorage.clear();
  mocks.queries.clear();
  mocks.active.clear();
  // These members are not buyers.
  mocks.queries.set(LIST_ORDERS, denied);
  mocks.queries.set(REQUEST_SOURCING, denied);
  // The requester's scope reaches one warehouse, so it is preselected.
  mocks.queries.set(DESTINATIONS, {
    ok: true,
    value: { items: [alpha], isDone: true },
  });
  mocks.queries.set(ACCESS, {
    ok: true,
    value: {
      permissions: ["procurement.request.own", "procurement.approval.decide"],
    },
  });
  mocks.replace.mockReset();
  mocks.push.mockReset();
});
afterEach(() => {
  cleanup();
  stopHistory?.();
  stopHistory = undefined;
});

const render = (ui: ReactNode) =>
  renderWithIntl(<NavigationGuardProvider>{ui}</NavigationGuardProvider>, {
    locale: "en",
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
const type = (name: RegExp | string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name }), {
    target: { value },
  });
function fillNewRequest() {
  type(/What is it for/, " Safety stock ");
  type(/Department/, "Production");
  type(/Category/, "PPE");
  type(/^Item/, "Nitrile gloves");
  type(/Quantity/, "2.5");
  type(/^Unit/, "box");
  type(/Estimated unit price/, "19.99");
}
const sentDraft = {
  title: " Safety stock ",
  department: "Production",
  category: "PPE",
  currency: "THB",
  destinationWarehouseId: "wh-alpha",
  lines: [
    {
      description: "Nitrile gloves",
      quantityUnits: 25,
      quantityScale: 1,
      unit: "box",
      unitPriceMinor: 1999,
    },
  ],
};

describe("Purchasing hub", () => {
  it.each([
    [
      "/en/purchasing",
      LIST_MINE,
      "My requests (PR)",
      LIST_ASSIGNED,
      "Awaiting my approval",
    ],
    [
      "/en/purchasing?view=approvals",
      LIST_ASSIGNED,
      "Awaiting my approval",
      LIST_MINE,
      "My requests (PR)",
    ],
  ])(
    "subscribes only to the selected queue at %s and after switching",
    async (url, selected, label, next, nextLabel) => {
      openDirectly(url);
      mocks.queries.set(selected, {
        ok: true,
        value: { items: [summary], isDone: true },
      });
      mocks.queries.delete(LIST_ORDERS);
      mocks.replace.mockImplementation((destination: string) => {
        window.history.replaceState(
          window.history.state,
          "",
          `/en${destination}`,
        );
        window.dispatchEvent(new Event("test-url-navigation"));
      });
      render(
        await PurchasingPage({ params: Promise.resolve({ locale: "en" }) }),
      );
      expect([...mocks.active].filter((name) => name !== ACCESS)).toEqual([
        selected,
      ]);
      expect(screen.getByRole("tabpanel", { name: label })).toHaveTextContent(
        "Safety stock",
      );
      const nextTab = screen.getByRole("tab", { name: nextLabel });
      nextTab.focus();
      mocks.active.clear();
      fireEvent.click(nextTab);
      await waitFor(() =>
        expect(nextTab).toHaveAttribute("aria-selected", "true"),
      );
      expect([...mocks.active].filter((name) => name !== ACCESS)).toEqual([
        next,
      ]);
      expect(nextTab).toHaveFocus();
      const panel = screen.getByRole("tabpanel", { name: nextLabel });
      expect(within(panel).getByTestId("panel-LOADING")).toBeVisible();
      expect(panel).not.toHaveTextContent("Safety stock");
      fireEvent.click(screen.getByRole("tab", { name: label }));
      await waitFor(() =>
        expect(screen.getByRole("tabpanel", { name: label })).toHaveTextContent(
          "Safety stock",
        ),
      );
      expect(window.history.state.appNavigationIndex).toBe(0);
    },
  );

  it("shows only authorized queues and replaces the hub entry when switching to Approvals", async () => {
    const origin = "/th/home?from=warehouse#quick-menus";
    openFrom(origin, "/en/purchasing");
    mocks.queries.set(LIST_MINE, {
      ok: true,
      value: { items: [{ ...summary, status: "DRAFT" }], isDone: true },
    });
    mocks.queries.set(LIST_ASSIGNED, {
      ok: true,
      value: { items: [summary], isDone: true },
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
    expect(
      screen.getByRole("tab", { name: "My requests (PR)" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Draft")).toBeVisible();
    expect(screen.getByTestId("new-purchase-request")).toHaveAttribute(
      "href",
      "/purchasing/requests/new",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Awaiting my approval" }));
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
      "/purchasing?view=approvals",
      { scroll: false },
    );
    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: "Awaiting my approval" }),
      ).toHaveAttribute("aria-selected", "true"),
    );
    const item = screen.getByRole("link", { name: /Safety stock/ });
    expect(item).toHaveAttribute("href", "/purchasing/requests/pr-1");
    expect(within(item).getByText(/Somchai/)).toBeVisible();
    expect(window.history.state.appNavigationIndex).toBe(1);
    await nativeBack();
    expect(href()).toBe(origin);
  });

  it("supports standard arrow keys and exposes a panel for its Purchasing queue tabs", async () => {
    openDirectly("/en/purchasing");
    mocks.queries.set(LIST_MINE, {
      ok: true,
      value: { items: [], isDone: true },
    });
    mocks.queries.set(LIST_ASSIGNED, {
      ok: true,
      value: { items: [summary], isDone: true },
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
    const mine = screen.getByRole("tab", { name: "My requests (PR)" });
    const approvals = screen.getByRole("tab", { name: "Awaiting my approval" });
    // Only the selected tab is in the page's tab order.
    expect(mine).toHaveAttribute("tabindex", "0");
    expect(approvals).toHaveAttribute("tabindex", "-1");
    const panel = screen.getByRole("tabpanel", { name: "My requests (PR)" });
    expect(mine).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveTextContent("You have no purchase requests yet.");
    mine.focus();
    fireEvent.keyDown(mine, { key: "ArrowRight" });
    expect(approvals).toHaveFocus();
    // Moving focus does not switch the queue; it wraps both ways.
    expect(mocks.replace).not.toHaveBeenCalled();
    fireEvent.keyDown(approvals, { key: "ArrowRight" });
    expect(mine).toHaveFocus();
    fireEvent.keyDown(mine, { key: "ArrowLeft" });
    expect(approvals).toHaveFocus();
    fireEvent.keyDown(approvals, { key: "Home" });
    expect(mine).toHaveFocus();
    fireEvent.keyDown(mine, { key: "End" });
    expect(approvals).toHaveFocus();
    fireEvent.click(approvals);
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
      "/purchasing?view=approvals",
      { scroll: false },
    );
    await waitFor(() =>
      expect(
        screen.getByRole("tabpanel", { name: "Awaiting my approval" }),
      ).toHaveTextContent("Safety stock"),
    );
    expect(approvals).toHaveAttribute("tabindex", "0");
    expect(window.history.state.appNavigationIndex).toBe(0);
  });

  it("reselects the first permitted queue on grant changes without rewriting the deep link", () => {
    openDirectly("/en/purchasing?view=approvals#queue");
    mocks.queries.set(LIST_MINE, {
      ok: true,
      value: { items: [], isDone: true },
    });
    mocks.queries.set(LIST_ASSIGNED, {
      ok: true,
      value: { items: [summary], isDone: true },
    });
    const hub = render(<PurchasingHub />);
    const mine = screen.getByRole("tab", { name: "My requests (PR)" });
    expect(
      screen.getByRole("tabpanel", { name: "Awaiting my approval" }),
    ).toHaveTextContent("Safety stock");

    mocks.queries.set(ACCESS, {
      ok: true,
      value: {
        permissions: ["procurement.request.own", "procurement.sourcing.manage"],
      },
    });
    mocks.active.clear();
    hub.rerender(
      <NavigationGuardProvider>
        <PurchasingHub />
      </NavigationGuardProvider>,
    );
    expect(screen.getByRole("tab", { name: "My requests (PR)" })).toBe(mine);
    expect(
      screen.getByRole("tabpanel", { name: "My requests (PR)" }),
    ).toHaveTextContent("You have no purchase requests yet.");
    expect(screen.queryByText("Safety stock")).toBeNull();
    expect([...mocks.active].filter((name) => name !== ACCESS)).toEqual([
      LIST_MINE,
    ]);
    expect(href()).toBe("/en/purchasing?view=approvals#queue");
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("keeps tabs available after a selected queue denial or error", () => {
    openDirectly("/en/purchasing?view=approvals");
    mocks.queries.set(LIST_ASSIGNED, denied);
    const hub = render(<PurchasingHub />);
    const tab = screen.getByRole("tab", { name: "Awaiting my approval" });
    const panel = screen.getByRole("tabpanel", {
      name: "Awaiting my approval",
    });
    expect(within(panel).getByTestId("panel-DENIED")).toBeVisible();
    mocks.queries.set(LIST_ASSIGNED, new Error("queue failed"));
    hub.rerender(
      <NavigationGuardProvider>
        <PurchasingHub />
      </NavigationGuardProvider>,
    );
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(within(panel).getByTestId("panel-ERROR")).toBeVisible();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("shows settings-only access without subscribing to a queue", () => {
    openDirectly("/en/purchasing?view=orders");
    mocks.queries.set(ACCESS, {
      ok: true,
      value: { permissions: ["procurement.policy.manage"] },
    });
    render(<PurchasingHub />);
    expect(screen.getByTestId("purchasing-settings-link")).toBeVisible();
    expect(screen.queryByRole("tab")).toBeNull();
    expect([...mocks.active]).toEqual([ACCESS]);
  });

  it("explains missing access when neither queue is authorized", () => {
    mocks.queries.set(ACCESS, denied);
    render(<PurchasingHub />);
    expect(screen.getByTestId("purchasing-no-access")).toHaveTextContent(
      "Purchasing is not available to you",
    );
    expect(screen.queryByTestId("new-purchase-request")).toBeNull();
  });
});

describe("new purchase request", () => {
  it.each([
    {
      step: "create",
      denial: { reason: "NO_PERMISSION" },
      text: "You don't have New request on Purchase requests · R-PR-7",
    },
    {
      step: "submit",
      denial: { reason: "NO_PERMISSION" },
      text: "You don't have Submit for approval on Purchase requests · R-PR-7",
    },
    {
      step: "create",
      denial: {},
      text: "New request on Purchase requests was refused · R-PR-7",
    },
  ])(
    "names the refused $step with its request ID (E3.4)",
    async ({ step, denial, text }) => {
      openFrom(HUB_ORIGIN, NEW_URL);
      const refused = {
        ok: false,
        requestId: "R-PR-7",
        denial: {
          kind: "AUTHORIZATION_DENIED",
          code: "AUTHORIZATION_DENIED",
          requestId: "R-PR-7",
          ...denial,
        },
      };
      registerTestMutation(
        CREATE,
        vi.fn().mockResolvedValue(step === "create" ? refused : accepted()),
      );
      registerTestMutation(SUBMIT, vi.fn().mockResolvedValue(refused));
      render(<NewPurchaseRequest />);
      fillNewRequest();
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Submit for approval" }),
        );
      });
      expect(
        await screen.findByTestId("purchase-request-error"),
      ).toHaveTextContent(text);
    },
  );

  it("hides the direct new-request form when the organization is disabled or the member can only approve", () => {
    for (const permissions of [[], ["procurement.approval.decide"]]) {
      mocks.queries.set(ACCESS, { ok: true, value: { permissions } });
      const view = render(<NewPurchaseRequest />);
      expect(screen.getByTestId("purchasing-no-access")).toBeVisible();
      expect(screen.queryByTestId("purchase-request-form")).toBeNull();
      view.unmount();
    }
  });

  it("Cancel returns to the real Purchasing origin with its query and hash, consuming the task entry", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    render(<NewPurchaseRequest />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
    expect(window.history.state.appNavigationIndex).toBe(0);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("Cancel on a directly opened new request replaces it with the Purchasing hub", async () => {
    openDirectly(NEW_URL);
    render(<NewPurchaseRequest />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/purchasing"),
    );
  });

  it("a dirty new request asks before native Back leaves it", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    render(<NewPurchaseRequest />);
    type(/What is it for/, "Unsaved");
    await nativeBack();
    expect(
      await screen.findByRole("dialog", { name: "Discard changes?" }),
    ).toBeVisible();
    expect(href()).toBe(NEW_URL);
    expect(screen.getByDisplayValue("Unsaved")).toBeInTheDocument();
  });

  it("saves a draft and completes by replacing the form entry with the new request", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    const create = vi.fn().mockResolvedValue(accepted());
    registerTestMutation(CREATE, create);
    render(<NewPurchaseRequest />);
    fillNewRequest();
    expect(screen.getByText("THB 49.98")).toBeVisible();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(create).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      ...sentDraft,
    });
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
        "/purchasing/requests/pr-1",
      ),
    );
    // The request replaces the form's own entry, right after the hub.
    expect(window.history.state.appNavigationIndex).toBe(1);
  });

  it("submits a new request once and completes to it", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    const create = vi.fn().mockResolvedValue(accepted());
    const submit = vi.fn().mockResolvedValue(accepted());
    registerTestMutation(CREATE, create);
    registerTestMutation(SUBMIT, submit);
    render(<NewPurchaseRequest />);
    fillNewRequest();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Submit for approval" }),
      );
    });
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      purchaseRequestId: "pr-1",
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
        "/purchasing/requests/pr-1",
      ),
    );
  });

  it("resumes the request it created when its unconfirmed submission is resent after a reload", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    // The server answers a create it already committed with its request.
    const created = new Map<string, string>();
    const create = vi.fn(async ({ requestId }: { requestId: string }) => {
      const id = created.get(requestId) ?? `pr-${created.size + 1}`;
      created.set(requestId, id);
      return accepted(id);
    });
    let submits = 0;
    const submit = vi.fn(
      ({ purchaseRequestId }: { purchaseRequestId: string }) =>
        // The tab reloads before the first submission is answered.
        ++submits === 1
          ? new Promise<never>(() => {})
          : Promise.resolve(accepted(purchaseRequestId)),
    );
    registerTestMutation(CREATE, create);
    registerTestMutation(SUBMIT, submit);
    render(<NewPurchaseRequest />);
    fillNewRequest();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Submit for approval" }),
      );
    });
    cleanup();
    render(<NewPurchaseRequest />);
    const notice = screen.getByTestId("purchase-request-unconfirmed");
    expect(notice).toHaveTextContent(
      "An earlier change may not have been confirmed.",
    );
    // No second request can be saved until the first is answered.
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Submit for approval" }),
    ).toBeDisabled();
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(created.size).toBe(1);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]![0]).toEqual(create.mock.calls[0]![0]);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![0]).toEqual(submit.mock.calls[0]![0]);
    expect(submit.mock.calls[1]![0]).toMatchObject({
      purchaseRequestId: "pr-1",
    });
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
        "/purchasing/requests/pr-1",
      ),
    );
  });

  /** Save a new draft whose create commits without an answer, then reload. */
  async function reloadAfterLostCreate() {
    openFrom(HUB_ORIGIN, NEW_URL);
    const created = new Map<string, string>();
    const create = vi.fn(({ requestId }: { requestId: string }) => {
      const id = created.get(requestId) ?? `pr-${created.size + 1}`;
      created.set(requestId, id);
      return create.mock.calls.length === 1
        ? new Promise<never>(() => {})
        : Promise.resolve(accepted(id));
    });
    registerTestMutation(CREATE, create);
    render(<NewPurchaseRequest />);
    fillNewRequest();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    cleanup();
    render(<NewPurchaseRequest />);
    const resend = within(
      screen.getByTestId("purchase-request-unconfirmed"),
    ).getByRole("button", { name: "Send again" });
    return { create, created, resend };
  }

  it("never mints a second create ID when storage cannot be read at resend, and resends the stored one once it can", async () => {
    const { create, created, resend } = await reloadAfterLostCreate();
    const blocked = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new DOMException("Storage blocked", "SecurityError");
      });
    try {
      await act(async () => {
        fireEvent.click(resend);
      });
    } finally {
      blocked.mockRestore();
    }
    expect(create).toHaveBeenCalledOnce();
    const notice = screen.getByTestId("purchase-request-unconfirmed");
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]![0]).toEqual(create.mock.calls[0]![0]);
    expect(created.size).toBe(1);
  });

  it.each([
    [
      "en",
      [
        /What is it for/,
        /Department/,
        /Category/,
        /^Item/,
        /Quantity/,
        /^Unit/,
        /Estimated unit price/,
      ],
      "This browser couldn’t keep a copy to send again.",
    ],
    [
      "th",
      [
        /ซื้อเพื่ออะไร/,
        /แผนก/,
        /หมวดหมู่/,
        /^รายการ/,
        /จำนวน/,
        /^หน่วย/,
        /ราคาต่อหน่วยโดยประมาณ/,
      ],
      "เบราว์เซอร์นี้เก็บสำเนาไว้ส่งอีกครั้งไม่ได้",
    ],
  ] as const)(
    "warns in %s when storage rejects a create's ID and still sends it once",
    async (locale, labels, warning) => {
      openFrom(HUB_ORIGIN, NEW_URL.replace("/en/", `/${locale}/`));
      const create = vi.fn((_args: object) => new Promise<never>(() => {}));
      registerTestMutation(CREATE, create);
      const blocked = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(() => {
          throw new DOMException("Storage is full", "QuotaExceededError");
        });
      try {
        renderWithIntl(
          <NavigationGuardProvider>
            <NewPurchaseRequest />
          </NavigationGuardProvider>,
          { locale, workspace: false, preserveProviders: true },
        );
        const values = [
          " Safety stock ",
          "Production",
          "PPE",
          "Nitrile gloves",
          "2.5",
          "box",
          "19.99",
        ];
        labels.forEach((name, index) => type(name, values[index]!));
        await act(async () => {
          fireEvent.submit(screen.getByTestId("purchase-request-form"));
        });
      } finally {
        blocked.mockRestore();
      }
      // Writes are never blocked: the create goes out once, unstored.
      expect(create).toHaveBeenCalledExactlyOnceWith({
        ...sentDraft,
        requestId: expect.any(String),
      });
      expect(window.sessionStorage.getItem(REQUEST_STORE)).toBeNull();
      expect(screen.getByTestId("purchase-request-unsaved")).toHaveTextContent(
        warning,
      );
    },
  );

  it("retires a create the server rejected by throwing and shows why, so New request is not blocked", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    const create = vi.fn(async () => {
      throw new Error("ArgumentValidationError: Object is missing a field");
    });
    registerTestMutation(CREATE, create);
    render(<NewPurchaseRequest />);
    fillNewRequest();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(screen.getByTestId("purchase-request-error")).toHaveTextContent(
      "Could not save. Check your connection and try again.",
    );
    expect(window.sessionStorage.getItem(REQUEST_STORE)).toBeNull();
    expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  });

  it("retires a resent create the server rejects, with neutral copy, and never restarts its retention", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    const key = JSON.stringify(["create", sentDraft]);
    const minted = Date.now() - 86_400_000;
    const id = "00000000-0000-0000-0000-000000000001";
    window.sessionStorage.setItem(
      REQUEST_STORE,
      JSON.stringify({ [key]: id, "@minted": { [key]: minted } }),
    );
    const create = vi
      .fn()
      // The first resend gets no answer before another reload.
      .mockReturnValueOnce(new Promise<never>(() => {}))
      .mockRejectedValueOnce(
        new Error("ArgumentValidationError: Object is missing a field"),
      );
    registerTestMutation(CREATE, create);
    const resend = async () => {
      render(<NewPurchaseRequest />);
      const notice = screen.getByTestId("purchase-request-unconfirmed");
      await act(async () => {
        fireEvent.click(
          within(notice).getByRole("button", { name: "Send again" }),
        );
      });
    };
    await resend();
    cleanup();
    expect(JSON.parse(window.sessionStorage.getItem(REQUEST_STORE)!)).toEqual({
      [key]: id,
      "@minted": { [key]: minted },
    });
    await resend();
    for (const [args] of create.mock.calls)
      expect(args).toEqual({ ...sentDraft, requestId: id });
    expect(window.sessionStorage.getItem(REQUEST_STORE)).toBeNull();
    expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull();
    const error = screen.getByTestId("purchase-request-error");
    expect(error).toHaveTextContent("The earlier change wasn’t sent again.");
    expect(error).toHaveTextContent(
      "Could not save. Check your connection and try again. Check whether it was recorded before you make the change again.",
    );
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  });

  it("opens the saved draft with the submission refusal and preserves the Back origin", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    registerTestMutation(CREATE, async () => accepted());
    registerTestMutation(SUBMIT, async () => ({
      ok: true,
      value: { ok: false, code: "NO_ELIGIBLE_APPROVER" },
    }));
    mocks.replace.mockImplementation((url: string) => {
      window.history.replaceState({}, "", `/en${url}`);
    });
    render(<NewPurchaseRequest />);
    fillNewRequest();
    fireEvent.click(
      screen.getByRole("button", { name: "Submit for approval" }),
    );
    await waitFor(() =>
      expect(href()).toBe(
        "/en/purchasing/requests/pr-1?submitError=NO_ELIGIBLE_APPROVER",
      ),
    );
    cleanup();
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: true, request: { ...request, status: "DRAFT" } },
    });
    mocks.queries.set(GET_ASSIGNED, denied);
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No one can approve this request yet.",
    );
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("shows the saved-draft submission refusal in Thai", () => {
    openDirectly(
      "/th/purchasing/requests/pr-1?submitError=NO_ELIGIBLE_APPROVER",
    );
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: true, request: { ...request, status: "DRAFT" } },
    });
    mocks.queries.set(GET_ASSIGNED, denied);
    renderWithIntl(
      <NavigationGuardProvider>
        <PurchaseRequestDetail purchaseRequestId="pr-1" />
      </NavigationGuardProvider>,
      {
        locale: "th",
        workspace: false,
      },
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "ยังไม่มีผู้อนุมัติคำขอนี้ได้",
    );
  });

  it("refuses an unreadable quantity locally and protects a pending save from native Back", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    let finish!: (value: unknown) => void;
    registerTestMutation(
      CREATE,
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<NewPurchaseRequest />);
    fillNewRequest();
    type(/Quantity/, "2.5555");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Check this field.")).toBeVisible();
    type(/Quantity/, "2.5");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(
      screen.getByRole("textbox", { name: /What is it for/ }),
    ).toBeDisabled();
    await nativeBack();
    expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
    expect(href()).toBe(NEW_URL);
    await act(async () => {
      finish({ ok: true, value: { ok: false, code: "MODULE_NOT_CONFIGURED" } });
    });
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("requires a receiving warehouse from the requester's scope when several are available", async () => {
    openFrom(HUB_ORIGIN, NEW_URL);
    mocks.queries.set(DESTINATIONS, {
      ok: true,
      value: {
        items: [
          alpha,
          { warehouseId: "wh-bravo", code: "BRAVO", name: "Warehouse BRAVO" },
        ],
        isDone: true,
      },
    });
    const create = vi.fn(async () => accepted());
    registerTestMutation(CREATE, create);
    render(<NewPurchaseRequest />);
    fillNewRequest();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Check this field.")).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    chooseOption("Deliver to warehouse", "BRAVO · Warehouse BRAVO");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(create).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      ...sentDraft,
      destinationWarehouseId: "wh-bravo",
    });
  });
  it("copies a request into a new draft that saves as a new request", async () => {
    openFrom(DETAIL_URL, COPY_URL);
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: {
        canEdit: false,
        request: {
          ...request,
          status: "APPROVED",
          neededBy: "2026-11-01",
          notes: "Dock 2",
        },
      },
    });
    const create = vi.fn().mockResolvedValue(accepted("pr-2"));
    registerTestMutation(CREATE, create);
    render(<NewPurchaseRequest />);
    expect(
      screen.getByTestId("purchase-request-copy-source"),
    ).toHaveTextContent("Copied from PR-000001");
    expect(screen.getByRole("textbox", { name: /What is it for/ })).toHaveValue(
      "Safety stock",
    );
    expect(screen.getByRole("textbox", { name: /^Item/ })).toHaveValue(
      "Nitrile gloves",
    );
    // The earlier needed-by date is not carried over.
    expect(screen.getByLabelText("Needed by")).toHaveValue("");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(create).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      title: "Safety stock",
      department: "Production",
      category: "PPE",
      currency: "THB",
      destinationWarehouseId: "wh-alpha",
      notes: "Dock 2",
      lines: [
        {
          description: "Nitrile gloves",
          quantityUnits: expect.any(Number),
          quantityScale: expect.any(Number),
          unit: "box",
          unitPriceMinor: 1999,
        },
      ],
    });
    // New lines: no line key of the source request is reused.
    expect(create.mock.calls[0]![0].lines[0]).not.toHaveProperty("lineKey");
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
        "/purchasing/requests/pr-2",
      ),
    );
  });

  it("Cancel on a copied request returns to the request it was copied from", async () => {
    openFrom(DETAIL_URL, COPY_URL);
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: false, request: { ...request, status: "APPROVED" } },
    });
    render(<NewPurchaseRequest />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
    expect(window.history.state.appNavigationIndex).toBe(0);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("starts an empty draft when the request to copy is no longer available", () => {
    openDirectly(COPY_URL);
    mocks.queries.set(GET_MINE, { ok: true, value: null });
    render(<NewPurchaseRequest />);
    expect(
      screen.getByTestId("purchase-request-copy-source"),
    ).toHaveTextContent("The request to copy is no longer available.");
    expect(screen.getByRole("textbox", { name: /What is it for/ })).toHaveValue(
      "",
    );
  });
});

describe("purchase request detail", () => {
  it.each([
    ["requester", ["procurement.request.own"], [GET_MINE]],
    ["approver", ["procurement.approval.decide"], [GET_ASSIGNED]],
    ["buyer", ["procurement.sourcing.manage"], [REQUEST_SOURCING]],
    [
      "mixed",
      [
        "procurement.request.own",
        "procurement.approval.decide",
        "procurement.sourcing.manage",
      ],
      [GET_MINE, GET_ASSIGNED, REQUEST_SOURCING],
    ],
    ["settings only", ["procurement.policy.manage"], []],
    ["no grants", [], []],
  ])(
    "opens only eligible detail reads for %s",
    async (_role, permissions, queries) => {
      openDirectly(DETAIL_URL);
      mocks.queries.delete(ACCESS);
      mocks.queries.delete(REQUEST_SOURCING);
      const page = await RequestPage({
        params: Promise.resolve({ locale: "en", requestId: "pr-1" }),
      });
      const view = render(page);
      expect([...mocks.active].filter((name) => name !== ACCESS)).toEqual([]);

      mocks.queries.set(ACCESS, { ok: true, value: { permissions } });
      const redraw = () =>
        view.rerender(
          <NavigationGuardProvider>
            {cloneElement(page)}
          </NavigationGuardProvider>,
        );
      redraw();
      const initial = [...mocks.active].filter((name) => name !== ACCESS);
      for (const name of [GET_MINE, GET_ASSIGNED, REQUEST_SOURCING]) {
        mocks.queries.set(name, { ok: true, value: null });
      }
      redraw();
      expect(
        screen.getByTestId(
          permissions.length
            ? "purchase-request-missing"
            : "purchasing-no-access",
        ),
      ).toBeVisible();
      const settled = [...mocks.active].filter((name) => name !== ACCESS);
      expect({ initial, settled }).toEqual({
        initial: queries,
        settled: queries,
      });
    },
  );

  it("keeps request view precedence and removes sections when their grants are revoked", () => {
    openDirectly(DETAIL_URL);
    const own = { ...request, title: "Requester view", status: "APPROVED" };
    const assigned = { ...own, title: "Approver view" };
    const sourcing = { ...own, title: "Sourcing view" };
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { request: own, canEdit: false },
    });
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: { request: assigned, canDecide: false },
    });
    mocks.queries.set(REQUEST_SOURCING, {
      ok: true,
      value: { request: sourcing, lines: [] },
    });
    const grants = (permissions: string[]) =>
      mocks.queries.set(ACCESS, { ok: true, value: { permissions } });
    const requestGrant = "procurement.request.own";
    const approveGrant = "procurement.approval.decide";
    const buyGrant = "procurement.sourcing.manage";
    grants([requestGrant, approveGrant, buyGrant]);
    const view = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    const redraw = () =>
      view.rerender(
        <NavigationGuardProvider>
          <PurchaseRequestDetail purchaseRequestId="pr-1" />
        </NavigationGuardProvider>,
      );

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Requester view",
    );
    expect(screen.getByTestId("copy-purchase-request")).toBeVisible();
    expect(screen.getByTestId("purchase-request-sourcing")).toBeVisible();

    mocks.active.clear();
    grants([approveGrant, buyGrant]);
    redraw();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Approver view",
    );
    expect(screen.queryByTestId("copy-purchase-request")).toBeNull();
    expect(mocks.active.has(GET_MINE)).toBe(false);

    grants([buyGrant]);
    redraw();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Sourcing view",
    );

    grants([requestGrant, approveGrant]);
    redraw();
    expect(screen.queryByTestId("purchase-request-sourcing")).toBeNull();
    expect(screen.getByTestId("copy-purchase-request")).toBeVisible();
  });

  it("a missing or foreign request keeps a page frame with Back to Purchasing", () => {
    openDirectly("/en/purchasing/requests/nope");
    mocks.queries.set(GET_MINE, { ok: true, value: null });
    mocks.queries.set(GET_ASSIGNED, denied);
    render(<PurchaseRequestDetail purchaseRequestId="nope" />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Purchase request not found",
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.replace).toHaveBeenCalledWith("/purchasing");
  });

  it("native Back closes the decision dialog before leaving the request, and a return needs a reason", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: { request, canDecide: true },
    });
    const decide = vi.fn().mockResolvedValue(accepted());
    registerTestMutation(DECIDE, decide);
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Return for changes" }));
    expect(
      await screen.findByRole("dialog", {
        name: "Return PR-000001 for changes?",
      }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(DETAIL_URL);

    fireEvent.click(screen.getByRole("button", { name: "Return for changes" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Return for changes" }),
      );
    });
    expect(within(dialog).getByText("Enter a reason.")).toBeVisible();
    expect(decide).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
      target: { value: " Quote a second supplier " },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Return for changes" }),
      );
    });
    expect(decide).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      purchaseRequestId: "pr-1",
      outcome: "RETURNED",
      expectedRevision: 2,
      expectedVersion: 5,
      reason: "Quote a second supplier",
    });
    // Success consumes the confirmation's entry.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("keeps a pending decision protected and consumes its dialog when the record updates first", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: { request, canDecide: true },
    });
    let finish: (() => void) | undefined;
    const pending = new Promise<ReturnType<typeof accepted>>((resolve) => {
      finish = () => resolve(accepted());
    });
    registerTestMutation(DECIDE, () => pending);
    const view = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await nativeBack();
    expect(dialog).toBeVisible();
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: {
        request: { ...request, status: "APPROVED", version: 6 },
        canDecide: false,
      },
    });
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseRequestDetail purchaseRequestId="pr-1" />
      </NavigationGuardProvider>,
    );
    expect(dialog).toBeVisible();
    await act(async () => finish?.());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
    await act(async () => {
      const forwarded = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      window.history.forward();
      await forwarded;
    });
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("restores a live decision on Forward and clears its orphaned entry after remount", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: { request, canDecide: true },
    });
    const view = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(
      await screen.findByRole("dialog", { name: "Approve PR-000001?" }),
    ).toBeVisible();
    await nativeBack();
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      const forwarded = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      window.history.forward();
      await forwarded;
    });
    expect(
      await screen.findByRole("dialog", { name: "Approve PR-000001?" }),
    ).toBeVisible();
    view.unmount();
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("guards a dirty decision comment when Cancel closes the confirmation", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: { request, canDecide: true },
    });
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
      target: { value: "Budget unavailable" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByDisplayValue("Budget unavailable")).toBeVisible();
    await nativeBack();
    const nextGuard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(nextGuard).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
  });

  it("Cancel on the decision dialog, then the next Back leaves for the actual origin", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: { request, canDecide: true },
    });
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Approve PR-000001?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
  });

  it("offers copying an existing approved request into a fresh draft", () => {
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: false, request: { ...request, status: "APPROVED" } },
    });
    mocks.queries.set(GET_ASSIGNED, denied);
    const view = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(screen.getByText("Approved")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Copy to new request" }),
    ).toHaveAttribute("href", "/purchasing/requests/new?copyFrom=pr-1");
    view.unmount();
    // A draft the requester still edits, or an approver's view, has none.
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: true, request: { ...request, status: "DRAFT" } },
    });
    const editing = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(
      screen.queryByRole("link", { name: "Copy to new request" }),
    ).toBeNull();
    editing.unmount();
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: { request: { ...request, status: "APPROVED" }, canDecide: false },
    });
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(
      screen.queryByRole("link", { name: "Copy to new request" }),
    ).toBeNull();
  });

  it("an approver who may not decide sees the request without decision actions", () => {
    mocks.queries.set(GET_MINE, denied);
    mocks.queries.set(GET_ASSIGNED, {
      ok: true,
      value: {
        request: { ...request, status: "APPROVED" },
        canDecide: false,
        blockedBy: "NOT_PENDING",
      },
    });
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(screen.getByText("Approved")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText("Rule: Production")).toBeVisible();
  });

  it("the requester continues a returned request with its reason and a guarded dirty draft", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: {
        canEdit: true,
        request: {
          ...request,
          status: "RETURNED",
          version: 6,
          decisions: [
            {
              revision: 2,
              outcome: "RETURNED",
              reason: "Quote a second supplier",
              actorName: "Approver",
              channel: "LINE",
              decidedAt: 1_763_380_800_000,
            },
          ],
        },
      },
    });
    mocks.queries.set(GET_ASSIGNED, denied);
    const update = vi.fn().mockResolvedValue(accepted());
    registerTestMutation(UPDATE, update);
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(screen.getByTestId("purchase-request-decisions")).toHaveTextContent(
      "Approver via LINE · revision 2",
    );
    expect(screen.getByTestId("purchase-request-returned")).toHaveTextContent(
      "Quote a second supplier",
    );
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    type(/Notes/, "Second quote attached");
    await nativeBack();
    expect(
      await screen.findByRole("dialog", { name: "Discard changes?" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(href()).toBe(DETAIL_URL));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(update).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      purchaseRequestId: "pr-1",
      expectedVersion: 6,
      title: "Safety stock",
      department: "Production",
      category: "PPE",
      currency: "THB",
      destinationWarehouseId: "wh-alpha",
      notes: "Second quote attached",
      lines: [
        {
          lineKey: "L1",
          description: "Nitrile gloves",
          quantityUnits: 2500,
          quantityScale: 3,
          unit: "box",
          unitPriceMinor: 1999,
        },
      ],
    });
    // Saving keeps the requester on the request.
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(href()).toBe(DETAIL_URL);
  });
  it("saves dirty edits against the version they were based on after a live refresh", async () => {
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: true, request: { ...request, status: "DRAFT" } },
    });
    mocks.queries.set(GET_ASSIGNED, denied);
    const update = vi.fn().mockResolvedValue({
      ok: true,
      value: { ok: false, code: "VERSION_CONFLICT" },
    });
    registerTestMutation(UPDATE, update);
    const view = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    type(/Notes/, "My edits");
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: {
        canEdit: true,
        request: {
          ...request,
          status: "DRAFT",
          version: 6,
          notes: "Other edits",
        },
      },
    });
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseRequestDetail purchaseRequestId="pr-1" />
      </NavigationGuardProvider>,
    );
    fireEvent.click(
      within(view.container).getByRole("button", { name: "Save draft" }),
    );
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ expectedVersion: 5, notes: "My edits" }),
      ),
    );
    expect(
      await screen.findByTestId("purchase-request-error"),
    ).toHaveTextContent("This request changed while you had it open.");
    fireEvent.click(
      screen.getByRole("button", { name: "Discard my edits and reload" }),
    );
    expect(screen.getByDisplayValue("Other edits")).toBeVisible();
  });

  it("resends a committed edit after a reload with its original request ID and version, not as a second revision", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    const draft = {
      ...request,
      status: "DRAFT",
      notes: undefined as string | undefined,
    };
    const show = (current: typeof draft) =>
      mocks.queries.set(GET_MINE, {
        ok: true,
        value: { canEdit: true, request: current },
      });
    show(draft);
    mocks.queries.set(GET_ASSIGNED, denied);
    // The server: a known request ID replays, a new one writes a revision.
    const revisions = new Set<string>();
    const update = vi.fn(
      (args: {
        expectedVersion: number;
        requestId: string;
        notes?: string;
      }) => {
        if (revisions.has(args.requestId))
          return Promise.resolve({
            ok: true,
            value: { ok: true, id: "pr-1", replayed: true },
          });
        revisions.add(args.requestId);
        show({
          ...draft,
          version: args.expectedVersion + 1,
          notes: args.notes,
        });
        // The first commits, but the tab never gets its answer.
        return revisions.size === 1
          ? new Promise<never>(() => {})
          : Promise.resolve(accepted());
      },
    );
    registerTestMutation(UPDATE, update);
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    type(/Notes/, "New notes");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(update.mock.calls[0]![0]).toMatchObject({ expectedVersion: 5 });
    // The tab reloads before the server answers; the record is on version 6.
    cleanup();
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(screen.getByRole("textbox", { name: /Notes/ })).toHaveValue(
      "New notes",
    );
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    const notice = screen.getByTestId("purchase-request-unconfirmed");
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1]![0]).toEqual(update.mock.calls[0]![0]);
    expect(revisions.size).toBe(1);
    await waitFor(() =>
      expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  });

  it("keeps a submission whose answer was lost to a reload and resends it with the same request ID", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: true, request: { ...request, status: "DRAFT" } },
    });
    mocks.queries.set(GET_ASSIGNED, denied);
    const submit = vi
      .fn()
      .mockReturnValueOnce(new Promise<never>(() => {}))
      .mockResolvedValueOnce(accepted());
    registerTestMutation(SUBMIT, submit);
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Submit for approval" }),
      );
    });
    // The tab reloads before the server answers.
    cleanup();
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(
      screen.getByRole("button", { name: "Submit for approval" }),
    ).toBeDisabled();
    const notice = screen.getByTestId("purchase-request-unconfirmed");
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![0]).toEqual(submit.mock.calls[0]![0]);
    expect(submit.mock.calls[1]![0]).toMatchObject({
      purchaseRequestId: "pr-1",
      expectedVersion: 5,
    });
    await waitFor(() =>
      expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull(),
    );
    expect(window.sessionStorage.getItem(REQUEST_STORE)).toBeNull();
  });

  it("keeps a committed submission whose answer was lost recoverable on the read-only request, without blocking New request", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_ASSIGNED, denied);
    const show = (committed: boolean) =>
      mocks.queries.set(GET_MINE, {
        ok: true,
        value: {
          canEdit: !committed,
          request: {
            ...request,
            status: committed ? "SUBMITTED" : "DRAFT",
            version: committed ? 6 : 5,
          },
        },
      });
    show(false);
    const submit = vi
      .fn()
      .mockImplementationOnce(() => {
        // The submission commits, but the tab never gets its answer.
        show(true);
        return new Promise<never>(() => {});
      })
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: true, id: "pr-1", replayed: true },
      });
    registerTestMutation(SUBMIT, submit);
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Submit for approval" }),
      );
    });
    expect(submit).toHaveBeenCalledOnce();
    cleanup();
    // The lingering submission belongs to its request: a new one is free.
    render(<NewPurchaseRequest />);
    expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    cleanup();
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    expect(
      screen.queryByRole("button", { name: "Submit for approval" }),
    ).toBeNull();
    const notice = screen.getByTestId("purchase-request-unconfirmed");
    await act(async () => {
      fireEvent.click(
        within(notice).getByRole("button", { name: "Send again" }),
      );
    });
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![0]).toEqual(submit.mock.calls[0]![0]);
    await waitFor(() =>
      expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull(),
    );
    expect(window.sessionStorage.getItem(REQUEST_STORE)).toBeNull();
  });

  it("removes the unconfirmed notice when a live read-only request gets its late answer", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_ASSIGNED, denied);
    const show = (committed: boolean) =>
      mocks.queries.set(GET_MINE, {
        ok: true,
        value: {
          canEdit: !committed,
          request: { ...request, status: committed ? "SUBMITTED" : "DRAFT" },
        },
      });
    show(false);
    let answer!: (value: unknown) => void;
    registerTestMutation(SUBMIT, () => {
      show(true);
      return new Promise((resolve) => (answer = resolve));
    });
    const view = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Submit for approval" }),
      );
    });
    // The live record replaces the editor before the answer arrives.
    view.rerender(
      <NavigationGuardProvider>
        <PurchaseRequestDetail purchaseRequestId="pr-1" />
      </NavigationGuardProvider>,
    );
    expect(
      screen.queryByRole("button", { name: "Submit for approval" }),
    ).toBeNull();
    // Still pending, not unconfirmed: nothing offers to send it again.
    expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull();
    expect(window.sessionStorage.getItem(REQUEST_STORE)).not.toBeNull();
    await act(async () => answer(accepted()));
    // The answer retires it at once, without another render.
    expect(window.sessionStorage.getItem(REQUEST_STORE)).toBeNull();
    expect(screen.queryByTestId("purchase-request-unconfirmed")).toBeNull();
  });

  it("keeps Back protected while a committed submit still awaits its response", async () => {
    openFrom(HUB_ORIGIN, DETAIL_URL);
    mocks.queries.set(GET_ASSIGNED, denied);
    const show = (committed: boolean) =>
      mocks.queries.set(GET_MINE, {
        ok: true,
        value: {
          canEdit: !committed,
          request: { ...request, status: committed ? "SUBMITTED" : "DRAFT" },
        },
      });
    show(false);
    let answer!: (value: unknown) => void;
    const submit = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    registerTestMutation(UPDATE, vi.fn().mockResolvedValue(accepted()));
    registerTestMutation(SUBMIT, submit);
    const view = render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    const redraw = () =>
      view.rerender(
        <NavigationGuardProvider>
          <PurchaseRequestDetail purchaseRequestId="pr-1" />
        </NavigationGuardProvider>,
      );
    const expectBlockedBack = async () => {
      // The guard's buffer and its base have the same URL. Wait for the
      // restored entry before the next Back or mutation response.
      await act(async () => {
        const restored = new Promise<Event>((resolve) =>
          window.addEventListener(browserQueryEvent, resolve, { once: true }),
        );
        window.history.back();
        await restored;
      });
      expect(window.history.state?.[GUARD_HISTORY_KEY]).toBeDefined();
      expect(href()).toBe(DETAIL_URL);
    };
    type(/Notes/, "Pending request notes");
    const granted = mocks.queries.get(ACCESS);
    mocks.queries.delete(ACCESS);
    redraw();
    expect(screen.getByTestId("panel-LOADING")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: /Notes/ })).toBeNull();
    mocks.queries.set(ACCESS, granted);
    redraw();
    expect(screen.getByDisplayValue("Pending request notes")).toBeVisible();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Submit for approval" }),
      );
    });
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await expectBlockedBack();
    mocks.queries.delete(ACCESS);
    redraw();
    expect(screen.getByTestId("panel-LOADING")).toBeVisible();
    await expectBlockedBack();
    mocks.queries.set(ACCESS, granted);
    redraw();
    // The committed subscription arrives before the mutation's answer.
    show(true);
    redraw();
    expect(
      screen.queryByRole("button", { name: "Submit for approval" }),
    ).toBeNull();
    await expectBlockedBack();
    await act(async () => answer(accepted()));
    await waitFor(() =>
      expect(window.history.state?.[GUARD_HISTORY_KEY]).toBeUndefined(),
    );
    expect(href()).toBe(DETAIL_URL);
    act(() => window.history.back());
    await waitFor(() => expect(href()).toBe(HUB_ORIGIN));
    expect(submit).toHaveBeenCalledOnce();
  });

  it("a version conflict on a draft keeps the edits until an explicit reload", async () => {
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: true, request: { ...request, status: "DRAFT" } },
    });
    mocks.queries.set(GET_ASSIGNED, denied);
    registerTestMutation(UPDATE, async () => ({
      ok: true,
      value: { ok: false, code: "VERSION_CONFLICT" },
    }));
    render(<PurchaseRequestDetail purchaseRequestId="pr-1" />);
    type(/Notes/, "Mine");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    });
    expect(screen.getByTestId("purchase-request-error")).toHaveTextContent(
      "This request changed while you had it open.",
    );
    expect(screen.getByDisplayValue("Mine")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Discard my edits and reload" }),
    );
    expect(screen.queryByDisplayValue("Mine")).toBeNull();
    expect(screen.queryByTestId("purchase-request-error")).toBeNull();
  });
});

it("clears an untouched copy when its source becomes unreachable", () => {
  openDirectly(COPY_URL);
  mocks.queries.set(GET_MINE, {
    ok: true,
    value: { canEdit: false, request: { ...request, status: "APPROVED" } },
  });
  const view = render(<NewPurchaseRequest />);
  const title = () => screen.getByRole("textbox", { name: /What is it for/ });
  expect(title()).toHaveValue("Safety stock");

  mocks.queries.set(GET_MINE, { ok: true, value: null });
  view.rerender(
    <NavigationGuardProvider>
      <NewPurchaseRequest />
    </NavigationGuardProvider>,
  );
  expect(screen.getByTestId("purchase-request-copy-source")).toHaveTextContent(
    "The request to copy is no longer available.",
  );
  expect(title()).toHaveValue("");
});

it("keeps an edited copy when its source becomes unreachable", () => {
  openDirectly(COPY_URL);
  mocks.queries.set(GET_MINE, {
    ok: true,
    value: { canEdit: false, request: { ...request, status: "APPROVED" } },
  });
  const view = render(<NewPurchaseRequest />);
  const title = () => screen.getByRole("textbox", { name: /What is it for/ });
  fireEvent.change(title(), { target: { value: "Safety stock, edited" } });

  mocks.queries.set(GET_MINE, { ok: true, value: null });
  view.rerender(
    <NavigationGuardProvider>
      <NewPurchaseRequest />
    </NavigationGuardProvider>,
  );
  expect(screen.getByTestId("purchase-request-copy-source")).toHaveTextContent(
    "The request to copy is no longer available.",
  );
  expect(title()).toHaveValue("Safety stock, edited");
});

describe("round 9 audit regressions", () => {
  it("drops a copied warehouse the requester can no longer choose and asks for a current one", async () => {
    openFrom(DETAIL_URL, COPY_URL);
    mocks.queries.set(GET_MINE, {
      ok: true,
      value: { canEdit: false, request: { ...request, status: "APPROVED" } },
    });
    mocks.queries.set(DESTINATIONS, {
      ok: true,
      value: {
        items: [
          { warehouseId: "wh-bravo", code: "BRAVO", name: "Warehouse BRAVO" },
          {
            warehouseId: "wh-charlie",
            code: "CHARLIE",
            name: "Warehouse CHARLIE",
          },
        ],
        isDone: true,
      },
    });
    const create = vi.fn().mockResolvedValue(accepted("pr-2"));
    const submit = vi.fn().mockResolvedValue(accepted("pr-2"));
    registerTestMutation(CREATE, create);
    registerTestMutation(SUBMIT, submit);
    render(<NewPurchaseRequest />);
    expect(
      screen.getByTestId("purchase-request-copy-source"),
    ).toHaveTextContent("Copied from PR-000001");
    const confirm = screen.getByRole("button", { name: "Submit for approval" });
    await act(async () => {
      fireEvent.click(confirm);
    });
    // The inactive warehouse the picker cannot show is never sent.
    expect(create).not.toHaveBeenCalled();
    chooseOption("Deliver to warehouse", "BRAVO · Warehouse BRAVO");
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ destinationWarehouseId: "wh-bravo" }),
    );
    expect(submit).toHaveBeenCalledOnce();
  });
});

it("retains the request while same-session purchasing access reloads and clears it on denial", () => {
  openFrom(HUB_ORIGIN, NEW_URL);
  const view = render(<NewPurchaseRequest />);
  const redraw = () =>
    view.rerender(
      <NavigationGuardProvider>
        <NewPurchaseRequest />
      </NavigationGuardProvider>,
    );
  fillNewRequest();
  const granted = mocks.queries.get(ACCESS);
  mocks.queries.delete(ACCESS);
  redraw();
  expect(screen.queryByRole("textbox", { name: /What is it for/ })).toBeNull();
  mocks.queries.set(ACCESS, granted);
  redraw();
  expect(screen.getByRole("textbox", { name: /^Item/ })).toHaveValue(
    "Nitrile gloves",
  );
  mocks.queries.set(ACCESS, { ok: false });
  redraw();
  expect(screen.getByTestId("purchasing-no-access")).toBeVisible();
  mocks.queries.set(ACCESS, granted);
  redraw();
  expect(screen.getByRole("textbox", { name: /^Item/ })).toHaveValue("");
});

it("keeps an unanswered save pending while access reloads and completes it once", async () => {
  openFrom(HUB_ORIGIN, NEW_URL);
  let finish!: (value: unknown) => void;
  const create = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  registerTestMutation(CREATE, create);
  const view = render(<NewPurchaseRequest />);
  const redraw = () =>
    view.rerender(
      <NavigationGuardProvider>
        <NewPurchaseRequest />
      </NavigationGuardProvider>,
    );
  fillNewRequest();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  const granted = mocks.queries.get(ACCESS);
  mocks.queries.delete(ACCESS);
  redraw();
  const departure = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(departure);
  expect(departure.defaultPrevented).toBe(true);
  mocks.queries.set(ACCESS, granted);
  redraw();
  expect(screen.getByRole("textbox", { name: /^Item/ })).toBeDisabled();
  await act(async () => {
    finish(accepted("pr-retained"));
  });
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
      "/purchasing/requests/pr-retained",
    ),
  );
  expect(create).toHaveBeenCalledOnce();
});
