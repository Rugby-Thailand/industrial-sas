import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type * as nextNavigation from "next/navigation";
import type { ComponentProps } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { CustomerLineGroup } from "./CustomerLineGroup";
import { CustomerLineInbox } from "./CustomerLineInbox";
import { CustomerLineSettings } from "./CustomerLineSettings";
import {
  customerLineRefs,
  type LineContact,
  type LineGroup,
  type LinePrimaryConnection,
  type LineQuestion,
  type LineViewer,
} from "./lineApi";

const mocks = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  queryArgs: new Map<string, unknown>(),
  queryResolvers: new Map<string, (args: Record<string, unknown>) => unknown>(),
  actions: new Map<string, Mock<(args: unknown) => Promise<unknown>>>(),
  permissions: ["masterData.customer.read"] as string[],
  authenticated: true,
  readiness: { kind: "READY_TO_QUERY" } as { kind: string },
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof nextNavigation>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useAction: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref);
    return (args: unknown) => {
      const handler = mocks.actions.get(name);
      if (!handler) {
        return Promise.reject(new Error(`Unexpected test action: ${name}`));
      }
      return handler(args);
    };
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    mocks.queryArgs.set(name, args);
    const resolver = mocks.queryResolvers.get(name);
    if (resolver) return resolver((args ?? {}) as Record<string, unknown>);
    return mocks.queries.get(name);
  },
}));

vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  useWorkspace: () => ({
    readiness: mocks.readiness,
    authenticated: mocks.authenticated,
    failed: false,
    permissionsReady: mocks.readiness.kind === "READY_TO_QUERY",
    navigationPermissions: mocks.permissions,
    warehouses: [],
    selectWarehouse: vi.fn(),
  }),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
    back: () => window.history.back(),
  }),
}));

const FULL_VIEWER: LineViewer = {
  canRead: true,
  canManageGroups: true,
  canSend: true,
  canManageConnection: true,
};

const ACTIVE_OA: LinePrimaryConnection = {
  _id: "conn-primary",
  name: "Yongkit Customer Care",
  basicId: "@yongkit-care",
  state: "active",
  webhookPath: "/webhooks/customer-line/00000000-0000-4000-8000-000000000001",
  identityVerifiedAt: Date.UTC(2026, 10, 20, 3, 0),
  webhookVerifiedAt: Date.UTC(2026, 10, 20, 3, 5),
  testSentAt: Date.UTC(2026, 10, 20, 3, 10),
};

const ACTIVE_GROUP: LineGroup = {
  _id: "grp-dispatch",
  name: "Thairungruang · Dispatch",
  state: "active",
  customerId: "cust-7",
  customerName: "C-0007 · Thairungruang Packaging",
  version: 3,
  lastActivityAt: Date.UTC(2026, 10, 27, 3, 30),
};

const PENDING_GROUP: LineGroup = {
  _id: "grp-receiving",
  name: "Thairungruang · Receiving",
  state: "pending",
  version: 1,
  lastActivityAt: Date.UTC(2026, 10, 27, 4, 0),
};

const TWO_SENDER_QUESTIONS: readonly LineQuestion[] = [
  {
    _id: "q-1",
    text: "@Yongkit What stage is JO-2511-0423 in?",
    senderLabel: "Wipa S.",
    createdAt: Date.UTC(2026, 10, 27, 3, 24),
    state: "open",
  },
  {
    _id: "q-2",
    text: "@Yongkit Can we schedule pickup tomorrow morning?",
    senderLabel: "Nattaphon C.",
    createdAt: Date.UTC(2026, 10, 27, 3, 31),
    state: "open",
  },
];

const GROUP_CONTACTS: readonly LineContact[] = [
  { _id: "contact-1", name: "Wipa Srisuk", state: "verified" },
  { _id: "contact-2", name: "Nattaphon (LINE)", state: "observed" },
];

function setQuery(
  ref: Parameters<typeof getFunctionName>[0],
  value: unknown,
): void {
  mocks.queries.set(getFunctionName(ref), value);
}

function setAction(
  ref: Parameters<typeof getFunctionName>[0],
  handler: Mock<(args: unknown) => Promise<unknown>>,
): Mock<(args: unknown) => Promise<unknown>> {
  mocks.actions.set(getFunctionName(ref), handler);
  return handler;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderScreen(ui: React.ReactElement) {
  return renderWithIntl(
    <NavigationGuardProvider>{ui}</NavigationGuardProvider>,
    {
      locale: "en",
      environment: configuredEnvironment,
      workspace: false,
      preserveProviders: true,
    },
  );
}

let stopHistory: (() => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.replace.mockReset();
  mocks.queries.clear();
  mocks.queryArgs.clear();
  mocks.queryResolvers.clear();
  mocks.actions.clear();
  mocks.permissions = ["masterData.customer.read"];
  mocks.authenticated = true;
  mocks.readiness = { kind: "READY_TO_QUERY" };

  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/master-data/customers/line",
  );
  stopHistory = trackAppHistory();

  setQuery(customerLineRefs.viewer, { ok: true, value: FULL_VIEWER });
  setQuery(customerLineRefs.getPrimaryConnectionSummary, {
    ok: true,
    value: {
      name: ACTIVE_OA.name,
      basicId: ACTIVE_OA.basicId,
      state: ACTIVE_OA.state,
    },
  });
  setQuery(customerLineRefs.getPrimaryConnection, {
    ok: true,
    value: ACTIVE_OA,
  });
  setQuery(customerLineRefs.listGroups, {
    ok: true,
    value: { page: [ACTIVE_GROUP, PENDING_GROUP], continueCursor: null },
  });
  setQuery(customerLineRefs.listPendingGroups, {
    ok: true,
    value: { page: [PENDING_GROUP], continueCursor: null },
  });
  mocks.queryResolvers.set(
    "customers/catalogue:getCustomer",
    ({ customerId }) => ({
      ok: true,
      value:
        customerId === "cust-7"
          ? { customerId, name: "Thairungruang Packaging", status: "ACTIVE" }
          : null,
    }),
  );
  setQuery(customerLineRefs.getGroup, { ok: true, value: ACTIVE_GROUP });
  setQuery(customerLineRefs.listQuestions, {
    ok: true,
    value: { page: TWO_SENDER_QUESTIONS, continueCursor: null },
  });
  setQuery(customerLineRefs.listContacts, {
    ok: true,
    value: { page: GROUP_CONTACTS, continueCursor: null },
  });
  mocks.queries.set("customers/linking:searchCustomerOptions", {
    ok: true,
    value: {
      items: [
        {
          customerId: "cust-7",
          code: "C-0007",
          name: "Thairungruang Packaging",
        },
      ],
      hasMore: false,
    },
  });
});

afterEach(() => {
  stopHistory?.();
  stopHistory = undefined;
});

describe("CustomerLineInbox", () => {
  it("direct entry on CustomerLineInbox falls back to /master-data/customers on header Back", async () => {
    renderScreen(<CustomerLineInbox />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    expect(mocks.replace).toHaveBeenCalledWith("/master-data/customers");
  });

  it("header Back on CustomerLineInbox restores the actual caller locale, query, and hash", async () => {
    stopHistory?.();
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/master-data/customers?status=ACTIVE#row-7",
    );
    stopHistory = trackAppHistory();
    window.history.pushState({}, "", "/en/master-data/customers/line");

    renderScreen(<CustomerLineInbox />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/th/master-data/customers?status=ACTIVE#row-7"),
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("denies CustomerLineInbox when viewer lacks canRead and hides settings link without canManageConnection", () => {
    setQuery(customerLineRefs.viewer, {
      ok: true,
      value: {
        canRead: false,
        canManageGroups: false,
        canSend: false,
        canManageConnection: false,
      },
    });
    const { unmount } = renderScreen(<CustomerLineInbox />);
    expect(screen.getByTestId("customer-line-denied")).toBeInTheDocument();
    expect(screen.queryByTestId("line-open-settings")).toBeNull();
    unmount();

    setQuery(customerLineRefs.viewer, {
      ok: true,
      value: {
        canRead: true,
        canManageGroups: false,
        canSend: true,
        canManageConnection: false,
      },
    });
    renderScreen(<CustomerLineInbox />);
    expect(screen.getByTestId("line-groups-list")).toBeInTheDocument();
    expect(screen.queryByTestId("line-open-settings")).toBeNull();
  });

  it("links directly to group detail and pages forward and backward in unfiltered inbox", () => {
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listGroups),
      (args) =>
        args.cursor === "cursor-2"
          ? { ok: true, value: { page: [PENDING_GROUP], continueCursor: null } }
          : {
              ok: true,
              value: { page: [ACTIVE_GROUP], continueCursor: "cursor-2" },
            },
    );

    renderScreen(<CustomerLineInbox />);
    expect(screen.getByTestId("line-primary-oa-summary")).toHaveTextContent(
      "@yongkit-care",
    );
    const groupLink = screen.getByTestId("line-group-link-grp-dispatch");
    expect(groupLink).toHaveAttribute(
      "href",
      "/master-data/customers/line/grp-dispatch",
    );
    expect(screen.getByTestId("line-open-settings")).toHaveAttribute(
      "href",
      "/master-data/customers/line/settings",
    );

    fireEvent.click(screen.getByTestId("line-groups-next"));
    expect(screen.getByTestId("line-group-link-grp-receiving")).toHaveAttribute(
      "href",
      "/master-data/customers/line/grp-receiving",
    );
    expect(
      mocks.queryArgs.get(getFunctionName(customerLineRefs.listGroups)),
    ).toEqual({ cursor: "cursor-2" });

    fireEvent.click(screen.getByTestId("line-groups-previous"));
    expect(
      screen.getByTestId("line-group-link-grp-dispatch"),
    ).toBeInTheDocument();
  });

  it("shows staff invite actions and pending joins on the customer LINE page", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderScreen(<CustomerLineInbox customerId="cust-7" />);
    expect(screen.getByTestId("line-inbox-customer-meta")).toHaveTextContent(
      "Thairungruang Packaging",
    );
    expect(
      mocks.queryArgs.get(getFunctionName(customerLineRefs.listGroups)),
    ).toEqual({ customerId: "cust-7" });
    expect(
      within(screen.getByTestId("line-pending-joins")).getByTestId(
        "line-group-link-grp-receiving",
      ),
    ).toHaveAttribute(
      "href",
      "/master-data/customers/line/grp-receiving?customerId=cust-7",
    );
    expect(screen.getByRole("link", { name: "Open in LINE" })).toHaveAttribute(
      "href",
      "https://line.me/R/ti/p/%40yongkit-care",
    );
    expect(screen.getByTestId("line-view-all-groups")).toHaveAttribute(
      "href",
      "/master-data/customers/line",
    );
    expect(screen.getByTestId("line-audience-notice")).toHaveTextContent(
      "Visible to everyone in the LINE group",
    );
    expect(screen.getByLabelText("LINE account ID")).toHaveValue(
      "@yongkit-care",
    );

    fireEvent.click(screen.getByTestId("copy-invite-button"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain("@yongkit-care");
  });
  it("pages pending joins without leaving the customer or changing the review links", () => {
    const older = { ...PENDING_GROUP, _id: "older-join", name: "Older join" };
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listPendingGroups),
      ({ cursor }) => ({
        ok: true,
        value: cursor
          ? { page: [older], continueCursor: null }
          : { page: [PENDING_GROUP], continueCursor: "pending-2" },
      }),
    );
    renderScreen(<CustomerLineInbox customerId="cust-7" />);
    const pending = within(screen.getByTestId("line-pending-joins"));
    fireEvent.click(pending.getByRole("button", { name: "Next page" }));
    expect(pending.getByRole("link", { name: /Older join/ })).toHaveAttribute(
      "href",
      "/master-data/customers/line/older-join?customerId=cust-7",
    );
    fireEvent.click(pending.getByRole("button", { name: "Previous page" }));
    expect(pending.getByTestId("line-group-link-grp-receiving")).toBeVisible();
  });

  it("blocks onboarding when the filtered customer is unavailable and resets pagination cursors when switching to all LINE groups", () => {
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listGroups),
      (args) =>
        args.cursor === "cust-cursor-2"
          ? { ok: true, value: { page: [PENDING_GROUP], continueCursor: null } }
          : {
              ok: true,
              value: { page: [ACTIVE_GROUP], continueCursor: "cust-cursor-2" },
            },
    );

    const view = renderScreen(<CustomerLineInbox customerId="cust-7" />);
    fireEvent.click(screen.getByTestId("line-groups-next"));
    expect(
      mocks.queryArgs.get(getFunctionName(customerLineRefs.listGroups)),
    ).toEqual({ customerId: "cust-7", cursor: "cust-cursor-2" });

    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineInbox />
      </NavigationGuardProvider>,
    );
    expect(
      mocks.queryArgs.get(getFunctionName(customerLineRefs.listGroups)),
    ).toEqual({});

    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineInbox customerId="archived-1" />
      </NavigationGuardProvider>,
    );
    expect(
      screen.getByTestId("line-customer-unavailable-notice"),
    ).toBeVisible();
    expect(screen.queryByTestId("line-invite-instructions")).toBeNull();
    expect(screen.queryByTestId("line-pending-joins")).toBeNull();
  });
});

describe("CustomerLineInbox attention", () => {
  it("customer-filtered inbox falls back to that customer and otherwise restores the caller", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line?customerId=cust-7",
    );
    const direct = renderScreen(<CustomerLineInbox customerId="cust-7" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    expect(mocks.replace).toHaveBeenCalledWith("/master-data/customers/cust-7");
    direct.unmount();
    mocks.replace.mockReset();

    stopHistory?.();
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/master-data/customers/cust-7?tab=line#contacts",
    );
    stopHistory = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/master-data/customers/line?customerId=cust-7",
    );
    renderScreen(<CustomerLineInbox customerId="cust-7" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/th/master-data/customers/cust-7?tab=line#contacts"),
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("shows open counts on rows and filters needs reply and pending groups from the first page", () => {
    const waiting: LineGroup = {
      ...ACTIVE_GROUP,
      openQuestions: { count: 9, more: true },
    };
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listGroups),
      ({ filter, cursor }) => ({
        ok: true,
        value:
          filter === "needsReply"
            ? { page: [], continueCursor: null }
            : filter === "pending"
              ? { page: [PENDING_GROUP], continueCursor: null }
              : cursor
                ? { page: [PENDING_GROUP], continueCursor: null }
                : { page: [waiting], continueCursor: "cursor-2" },
      }),
    );
    setQuery(customerLineRefs.countPendingGroups, {
      ok: true,
      value: { count: 1, more: false },
    });
    const listArgs = () =>
      mocks.queryArgs.get(getFunctionName(customerLineRefs.listGroups));

    renderScreen(<CustomerLineInbox />);
    expect(
      screen.getByTestId("line-group-link-grp-dispatch"),
    ).toHaveTextContent("Needs reply · 9+");
    expect(screen.getByRole("radio", { name: /1$/ })).toBeInTheDocument();
    // Invite steps are open without a click.
    expect(screen.getByTestId("line-invite-instructions")).toBeVisible();

    fireEvent.click(screen.getByTestId("line-groups-next"));
    expect(listArgs()).toEqual({ cursor: "cursor-2" });

    // A new filter starts from its own first page and updates `?filter=` without adding a Back step.
    fireEvent.click(screen.getByRole("radio", { name: "Needs reply" }));
    expect(listArgs()).toEqual({ filter: "needsReply" });
    expect(window.location.search).toBe("?filter=needsReply");
    expect(screen.getByTestId("line-groups-empty")).toHaveTextContent(
      "No questions waiting for a reply",
    );
    fireEvent.click(screen.getByTestId("line-groups-show-all"));
    expect(listArgs()).toEqual({});
    expect(window.location.search).toBe("");
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: /Pending review/ }));
    expect(listArgs()).toEqual({ filter: "pending" });
    expect(window.location.search).toBe("?filter=pending");
    expect(
      screen.getByTestId("line-group-link-grp-receiving"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("line-group-link-grp-dispatch")).toBeNull();
  });

  it("restores the inbox filter from `?filter=` and distinguishes an empty Needs reply page when older pages exist", () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line?filter=needsReply",
    );
    const olderWaiting: LineGroup = {
      ...ACTIVE_GROUP,
      openQuestions: { count: 2, more: false },
    };
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listGroups),
      ({ filter, cursor }) => ({
        ok: true,
        value:
          filter === "needsReply"
            ? cursor === "page-2"
              ? { page: [olderWaiting], continueCursor: null }
              : { page: [], continueCursor: "page-2" }
            : { page: [ACTIVE_GROUP], continueCursor: null },
      }),
    );

    renderScreen(<CustomerLineInbox />);
    expect(screen.getByRole("radio", { name: "Needs reply" })).toBeChecked();
    expect(screen.getByTestId("line-groups-empty")).toHaveTextContent(
      "No groups waiting for a reply on this page",
    );

    fireEvent.click(screen.getByTestId("line-groups-check-older"));
    expect(
      screen.getByTestId("line-group-link-grp-dispatch"),
    ).toHaveTextContent("Needs reply · 2");
  });

  it("shows the customer name on linked groups in the customer-filtered inbox while carrying customerId in group links", () => {
    setQuery(customerLineRefs.listGroups, {
      ok: true,
      value: { page: [ACTIVE_GROUP], continueCursor: null },
    });
    renderScreen(<CustomerLineInbox customerId="cust-7" />);
    const linked = within(screen.getByTestId("line-groups-list")).getByTestId(
      "line-group-link-grp-dispatch",
    );
    expect(linked).toHaveAttribute(
      "href",
      "/master-data/customers/line/grp-dispatch?customerId=cust-7",
    );
    expect(linked).toHaveTextContent("Thairungruang Packaging");
    expect(linked).not.toHaveTextContent("Review this join");

    const pending = within(
      screen.getByTestId("line-pending-group-list"),
    ).getByTestId("line-group-link-grp-receiving");
    expect(pending).toHaveTextContent("Review this join");
  });

  it("gives an empty inbox an invite or settings action", () => {
    setQuery(customerLineRefs.listGroups, {
      ok: true,
      value: { page: [], continueCursor: null },
    });
    const view = renderScreen(<CustomerLineInbox />);
    expect(
      within(screen.getByTestId("line-groups-empty")).getByTestId(
        "line-groups-empty-invite",
      ),
    ).toHaveAttribute("href", "https://line.me/R/ti/p/%40yongkit-care");
    view.unmount();

    setQuery(customerLineRefs.getPrimaryConnectionSummary, {
      ok: true,
      value: null,
    });
    renderScreen(<CustomerLineInbox />);
    expect(
      within(screen.getByTestId("line-groups-empty")).getByTestId(
        "line-groups-empty-settings",
      ),
    ).toHaveAttribute("href", "/master-data/customers/line/settings");
  });
});

describe("CustomerLineGroup", () => {
  it("direct entry on CustomerLineGroup falls back to /master-data/customers/line on header Back", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line/grp-dispatch",
    );
    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    expect(mocks.replace).toHaveBeenCalledWith("/master-data/customers/line");
  });

  it("direct entry from a customer's LINE inbox link falls back to that customer's inbox on header Back", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/master-data/customers/line/grp-dispatch?customerId=cust-7#questions",
    );
    renderScreen(
      <CustomerLineGroup groupId="grp-dispatch" suggestedCustomerId="cust-7" />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: ACTIVE_GROUP.name }),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    expect(mocks.replace).toHaveBeenCalledWith(
      "/master-data/customers/line?customerId=cust-7",
    );
  });

  it("keeps the header to the customer link and one state action and moves Change customer and Disconnect under Manage group", () => {
    const active = renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    const header = screen
      .getByRole("heading", { level: 1, name: ACTIVE_GROUP.name })
      .closest("header")!;
    expect(
      within(header).getByTestId("line-group-open-customer"),
    ).toBeVisible();
    expect(within(header).getByTestId("line-group-pause")).toBeVisible();
    expect(
      within(header).queryByTestId("line-group-change-customer"),
    ).toBeNull();
    expect(within(header).queryByTestId("line-group-disconnect")).toBeNull();
    const manage = screen.getByTestId("line-group-manage");
    expect(
      within(manage).getByRole("heading", { name: "Manage group" }),
    ).toBeVisible();
    expect(
      within(manage).getByRole("button", { name: "Change customer" }),
    ).toBeEnabled();
    expect(
      within(manage).getByRole("button", { name: "Disconnect group" }),
    ).toBeEnabled();
    // The section follows the conversation.
    expect(
      screen
        .getByTestId("line-questions-list")
        .compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    active.unmount();

    setQuery(customerLineRefs.getGroup, { ok: true, value: PENDING_GROUP });
    const pending = renderScreen(<CustomerLineGroup groupId="grp-receiving" />);
    const pendingManage = screen.getByTestId("line-group-manage");
    expect(
      within(pendingManage).getByRole("button", { name: "Ignore join" }),
    ).toBeVisible();
    expect(
      within(pendingManage).queryByRole("button", { name: "Change customer" }),
    ).toBeNull();
    pending.unmount();

    setQuery(customerLineRefs.getGroup, {
      ok: true,
      value: { ...ACTIVE_GROUP, state: "disconnected", version: 6 },
    });
    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    expect(screen.queryByTestId("line-group-manage")).toBeNull();
    expect(screen.getByTestId("line-group-reapprove")).toBeVisible();
  });

  it("pending group hides conversation content and approves verified company link with CustomerPicker", async () => {
    setQuery(customerLineRefs.getGroup, { ok: true, value: PENDING_GROUP });
    const approveSpy = vi.fn().mockResolvedValue({ ok: true, value: null });
    registerTestMutation(customerLineRefs.approveGroup, approveSpy);

    renderScreen(<CustomerLineGroup groupId="grp-receiving" />);
    expect(screen.getByTestId("line-group-pending-notice")).toBeVisible();
    expect(screen.queryByTestId("line-questions-list")).toBeNull();
    expect(screen.queryByTestId("line-contacts-list")).toBeNull();
    expect(
      mocks.queryArgs.has(getFunctionName(customerLineRefs.listQuestions)),
    ).toBe(false);

    chooseOption("Customer company", "Thairungruang Packaging (C-0007)");
    fireEvent.click(screen.getByTestId("line-approve-submit"));

    await waitFor(() =>
      expect(approveSpy).toHaveBeenCalledWith({
        groupId: "grp-receiving",
        customerId: "cust-7",
        expectedVersion: 1,
        confirmed: true,
      }),
    );
  });

  it("preselects the customer from the join link and preserves the selection after a rejected approval", async () => {
    setQuery(customerLineRefs.getGroup, { ok: true, value: PENDING_GROUP });
    const approveSpy = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: { code: "VERSION_CONFLICT" } })
      .mockResolvedValueOnce({ ok: true, value: null });
    registerTestMutation(customerLineRefs.approveGroup, approveSpy);
    renderScreen(
      <CustomerLineGroup
        groupId="grp-receiving"
        suggestedCustomerId="cust-7"
      />,
    );
    expect(
      screen.getByText(
        /Connects Thairungruang · Receiving to Thairungruang Packaging/,
      ),
    ).toBeVisible();
    expect(approveSpy).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and connect" }),
    );
    expect(await screen.findByText(/This group changed/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and connect" }),
    );
    await waitFor(() => expect(approveSpy).toHaveBeenCalledTimes(2));
    expect(approveSpy).toHaveBeenLastCalledWith({
      groupId: "grp-receiving",
      customerId: "cust-7",
      expectedVersion: 1,
      confirmed: true,
    });
  });

  it("can replace an unavailable proposed customer before linking", () => {
    setQuery(customerLineRefs.getGroup, { ok: true, value: PENDING_GROUP });
    renderScreen(
      <CustomerLineGroup
        groupId="grp-receiving"
        suggestedCustomerId="unavailable"
      />,
    );
    expect(
      screen.getByRole("button", { name: "Confirm and connect" }),
    ).toBeDisabled();
    expect(screen.getByText(/This customer is unavailable/)).toBeVisible();
    chooseOption("Customer company", "Thairungruang Packaging (C-0007)");
    expect(
      screen.getByRole("button", { name: "Confirm and connect" }),
    ).toBeEnabled();
  });

  it("can ignore a wrong LINE chat before it is linked", async () => {
    setQuery(customerLineRefs.getGroup, { ok: true, value: PENDING_GROUP });
    const stateSpy = vi.fn().mockResolvedValue({ ok: true, value: null });
    registerTestMutation(customerLineRefs.setGroupState, stateSpy);
    renderScreen(
      <CustomerLineGroup
        groupId="grp-receiving"
        suggestedCustomerId="cust-7"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ignore join" }));
    const dialog = within(screen.getByTestId("line-group-disconnect-dialog"));
    expect(
      dialog.getByText(/The LINE account stays in the chat/),
    ).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Ignore join" }));
    await waitFor(() =>
      expect(stateSpy).toHaveBeenCalledWith({
        groupId: "grp-receiving",
        expectedVersion: 1,
        state: "disconnected",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("line-group-disconnect-dialog")).toBeNull(),
    );
  });

  it("asks staff to pick a question, quotes it in the composer, keeps one draft per sender, and confirms the exact reply for the group at Send", async () => {
    const queueReplySpy = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: { code: "VERSION_CONFLICT" } })
      .mockResolvedValueOnce({ ok: true, value: null });
    registerTestMutation(customerLineRefs.queueReply, queueReplySpy);

    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);

    expect(screen.getByTestId("line-group-open-customer")).toHaveAttribute(
      "href",
      "/master-data/customers/cust-7",
    );
    // No question is picked silently.
    expect(screen.getByTestId("line-question-select-q-1")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("line-question-select-q-2")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.queryByTestId("line-reply-composer")).toBeNull();
    expect(screen.getByTestId("line-reply-choose-question")).toBeVisible();

    // The select button is named by its sender and the question itself.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Select question from Wipa S.: @Yongkit What stage is JO-2511-0423 in?",
      }),
    );
    expect(screen.getByTestId("line-question-select-q-1")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("line-replying-to")).toHaveTextContent("Wipa S.");
    expect(screen.getByTestId("line-replying-to-quote")).toHaveTextContent(
      "@Yongkit What stage is JO-2511-0423 in?",
    );
    expect(screen.getByTestId("line-reply-audience-warning")).toHaveTextContent(
      "Visible to everyone in this LINE group",
    );
    const textarea = screen.getByLabelText(/Reply message/i);
    expect(textarea).toHaveFocus();
    fireEvent.change(textarea, {
      target: { value: "JO-2511-0423 is in finishing today." },
    });

    // Switch to the second independent sender and draft separately.
    fireEvent.click(screen.getByTestId("line-question-select-q-2"));
    expect(screen.getByTestId("line-replying-to")).toHaveTextContent(
      "Nattaphon C.",
    );
    expect(screen.getByTestId("line-replying-to-quote")).toHaveTextContent(
      "Can we schedule pickup tomorrow morning?",
    );
    expect(textarea).toHaveFocus();
    expect(textarea).toHaveValue("");
    fireEvent.change(textarea, {
      target: { value: "Pickup tomorrow at 09:00 is confirmed." },
    });

    // Switch back to verify first sender's draft was preserved.
    fireEvent.click(screen.getByTestId("line-question-select-q-1"));
    expect(textarea).toHaveValue("JO-2511-0423 is in finishing today.");

    expect(screen.getByTestId("line-reply-bubble")).toHaveTextContent(
      "JO-2511-0423 is in finishing today.",
    );
    expect(queueReplySpy).not.toHaveBeenCalled();
    // Send reviews the exact reply for the whole group before anything is queued.
    fireEvent.click(screen.getByTestId("line-question-select-q-2"));
    fireEvent.click(screen.getByTestId("line-reply-submit"));
    expect(queueReplySpy).not.toHaveBeenCalled();
    const dialog = within(screen.getByTestId("line-reply-send-dialog"));
    expect(
      dialog.getByText(
        "Send this reply to everyone in Thairungruang · Dispatch?",
      ),
    ).toBeVisible();
    expect(dialog.getByTestId("line-reply-send-preview")).toHaveTextContent(
      "Pickup tomorrow at 09:00 is confirmed.",
    );

    // The first attempt returns { code: "VERSION_CONFLICT" }; the review stays open.
    fireEvent.click(dialog.getByRole("button", { name: "Approve and send" }));
    await waitFor(() => expect(queueReplySpy).toHaveBeenCalledTimes(1));
    expect(
      await dialog.findByText(
        /This group changed before your request completed/,
      ),
    ).toBeVisible();
    expect(textarea).toHaveValue("Pickup tomorrow at 09:00 is confirmed.");

    // Second attempt succeeds with null outcome.value.
    fireEvent.click(dialog.getByRole("button", { name: "Approve and send" }));
    await waitFor(() => expect(queueReplySpy).toHaveBeenCalledTimes(2));
    expect(queueReplySpy).toHaveBeenLastCalledWith({
      groupId: "grp-dispatch",
      questionId: "q-2",
      text: "Pickup tomorrow at 09:00 is confirmed.",
      confirmedAudience: true,
    });
    await waitFor(() =>
      expect(screen.queryByTestId("line-reply-send-dialog")).toBeNull(),
    );
    // Success consumed the review's own Back entry; the other draft stays.
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(textarea).toHaveValue("");
    fireEvent.click(screen.getByTestId("line-question-select-q-1"));
    expect(textarea).toHaveValue("JO-2511-0423 is in finishing today.");
  });

  it("keeps the reply sendable through text edits and confirms the final text once at Send while the draft guard stays active", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line/grp-dispatch",
    );
    const queueReplySpy = vi.fn().mockResolvedValue({ ok: true, value: null });
    registerTestMutation(customerLineRefs.queueReply, queueReplySpy);

    const view = renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-question-select-q-1"));
    const textarea = screen.getByLabelText(/Reply message/i);
    expect(screen.queryByTestId("line-reply-audience-checkbox")).toBeNull();
    // Only an outline, or it looks as if something was sent already.
    expect(screen.getByTestId("line-reply-bubble")).toHaveClass(
      "border-dashed",
    );

    // An empty reply asks for text instead of opening the review.
    fireEvent.click(screen.getByTestId("line-reply-submit"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a reply message before sending.",
    );
    expect(screen.queryByTestId("line-reply-send-dialog")).toBeNull();

    fireEvent.change(textarea, {
      target: { value: "Pickup tomorrow at 09:00 is confirmed." },
    });
    fireEvent.click(screen.getByTestId("line-reply-submit"));
    const review = screen.getByTestId("line-reply-send-dialog");
    fireEvent.click(within(review).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByTestId("line-reply-send-dialog")).toBeNull(),
    );
    await waitFor(() => expect(window.location.search).toBe(""));

    // Editing after a review needs no confirmation to be redone.
    fireEvent.change(textarea, {
      target: { value: "Pickup tomorrow at 10:00 is confirmed." },
    });
    fireEvent.change(textarea, {
      target: { value: "Pickup tomorrow at 10:30 is confirmed." },
    });
    expect(screen.queryByRole("alert")).toBeNull();

    // Draft guard remains active when attempting to leave with the edited draft.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const guardDialog = await screen.findByRole("dialog");
    expect(guardDialog).toBeVisible();
    fireEvent.click(
      within(guardDialog).getByRole("button", { name: "Keep editing" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(textarea).toHaveValue("Pickup tomorrow at 10:30 is confirmed.");

    fireEvent.click(screen.getByTestId("line-reply-submit"));
    const finalReview = screen.getByTestId("line-reply-send-dialog");
    expect(
      within(finalReview).getByTestId("line-reply-send-preview"),
    ).toHaveTextContent("Pickup tomorrow at 10:30 is confirmed.");
    fireEvent.click(
      within(finalReview).getByRole("button", { name: "Approve and send" }),
    );
    await waitFor(() =>
      expect(queueReplySpy).toHaveBeenCalledWith({
        groupId: "grp-dispatch",
        questionId: "q-1",
        text: "Pickup tomorrow at 10:30 is confirmed.",
        confirmedAudience: true,
      }),
    );
    expect(queueReplySpy).toHaveBeenCalledTimes(1);

    // The answer stands under its question, which comes into view for it.
    const into = vi.spyOn(Element.prototype, "scrollIntoView");
    const answered = (state: "queued" | "accepted") => {
      setQuery(customerLineRefs.listQuestions, {
        ok: true,
        value: {
          page: [
            {
              ...TWO_SENDER_QUESTIONS[0]!,
              state,
              replyText: "Pickup tomorrow at 10:30 is confirmed.",
            },
            {
              ...TWO_SENDER_QUESTIONS[1]!,
              state: "accepted",
              replyText: "Sent an hour ago.",
            },
          ],
          continueCursor: null,
        },
      });
      view.rerender(
        <NavigationGuardProvider>
          <CustomerLineGroup groupId="grp-dispatch" />
        </NavigationGuardProvider>,
      );
    };
    answered("queued");
    const list = screen.getByTestId("line-questions-list");
    await waitFor(() =>
      expect(list.querySelectorAll(".reply-lands")).toHaveLength(1),
    );
    expect(into.mock.contexts).toContain(list.firstElementChild);
    expect(into.mock.contexts).not.toContain(list.lastElementChild);
    expect(list.querySelector(".sent-tick")).toBeNull();
    answered("accepted");
    expect(list.querySelectorAll(".sent-tick")).toHaveLength(1);
    into.mockRestore();
  });

  it("returns to question choice when the picked question is answered elsewhere and keeps the other draft", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line/grp-dispatch",
    );
    const queueReplySpy = vi.fn().mockResolvedValue({ ok: true, value: null });
    registerTestMutation(customerLineRefs.queueReply, queueReplySpy);

    const view = renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-question-select-q-1"));
    const textarea = screen.getByLabelText(/Reply message/i);
    fireEvent.change(textarea, { target: { value: "Draft for Wipa." } });
    fireEvent.click(screen.getByTestId("line-question-select-q-2"));
    fireEvent.change(textarea, { target: { value: "Draft for Nattaphon." } });

    // q-2 is answered elsewhere and disappears from replyable questions.
    setQuery(customerLineRefs.listQuestions, {
      ok: true,
      value: {
        page: [
          TWO_SENDER_QUESTIONS[0]!,
          {
            ...TWO_SENDER_QUESTIONS[1]!,
            state: "accepted",
            replyText: "Answered by another shift.",
          },
        ],
        continueCursor: null,
      },
    });
    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineGroup groupId="grp-dispatch" />
      </NavigationGuardProvider>,
    );

    expect(screen.queryByTestId("line-reply-composer")).toBeNull();
    expect(screen.getByTestId("line-reply-choose-question")).toBeVisible();

    // Draft guard remains active for the retained draft.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const guardDialog = await screen.findByRole("dialog");
    expect(guardDialog).toBeVisible();
    fireEvent.click(
      within(guardDialog).getByRole("button", { name: "Keep editing" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByTestId("line-question-select-q-1"));
    expect(screen.getByLabelText(/Reply message/i)).toHaveValue(
      "Draft for Wipa.",
    );
    fireEvent.click(screen.getByTestId("line-reply-submit"));
    fireEvent.click(
      within(screen.getByTestId("line-reply-send-dialog")).getByRole("button", {
        name: "Approve and send",
      }),
    );
    await waitFor(() =>
      expect(queueReplySpy).toHaveBeenCalledWith({
        groupId: "grp-dispatch",
        questionId: "q-1",
        text: "Draft for Wipa.",
        confirmedAudience: true,
      }),
    );
  });

  it("hides question selection when primary OA is not ready and keeps contacts read-only on disconnected groups", () => {
    setQuery(customerLineRefs.getPrimaryConnectionSummary, {
      ok: true,
      value: {
        name: ACTIVE_OA.name,
        basicId: ACTIVE_OA.basicId,
        state: "setup",
      },
    });
    const { unmount } = renderScreen(
      <CustomerLineGroup groupId="grp-dispatch" />,
    );
    expect(screen.queryByTestId("line-reply-composer")).toBeNull();
    expect(screen.queryByTestId("line-question-select-q-1")).toBeNull();
    unmount();

    setQuery(customerLineRefs.getPrimaryConnectionSummary, {
      ok: true,
      value: {
        name: ACTIVE_OA.name,
        basicId: ACTIVE_OA.basicId,
        state: "active",
      },
    });
    setQuery(customerLineRefs.getGroup, {
      ok: true,
      value: { ...ACTIVE_GROUP, state: "disconnected", version: 6 },
    });
    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    expect(screen.getByTestId("line-contacts-list")).toBeVisible();
    expect(screen.queryByTestId("line-contact-action-contact-1")).toBeNull();
    expect(screen.queryByTestId("line-contact-action-contact-2")).toBeNull();
  });

  it("supports pause, resume, and paused reapproval while showing local disconnect without implying LINE leave", async () => {
    const stateSpy = vi.fn().mockResolvedValue({ ok: true, value: null });
    registerTestMutation(customerLineRefs.setGroupState, stateSpy);

    const { unmount } = renderScreen(
      <CustomerLineGroup groupId="grp-dispatch" />,
    );
    fireEvent.click(screen.getByTestId("line-group-pause"));
    await waitFor(() =>
      expect(stateSpy).toHaveBeenCalledWith({
        groupId: "grp-dispatch",
        expectedVersion: 3,
        state: "paused",
      }),
    );
    unmount();

    setQuery(customerLineRefs.getGroup, {
      ok: true,
      value: { ...ACTIVE_GROUP, state: "paused", version: 4 },
    });
    const pausedView = renderScreen(
      <CustomerLineGroup groupId="grp-dispatch" />,
    );
    await act(async () =>
      fireEvent.click(screen.getByTestId("line-group-resume")),
    );
    await waitFor(() =>
      expect(stateSpy).toHaveBeenCalledWith({
        groupId: "grp-dispatch",
        expectedVersion: 4,
        state: "active",
      }),
    );
    fireEvent.click(screen.getByTestId("line-group-change-customer"));
    fireEvent.click(
      within(screen.getByTestId("line-group-change-customer-dialog")).getByRole(
        "button",
        { name: "End link and choose customer" },
      ),
    );
    await waitFor(() =>
      expect(stateSpy).toHaveBeenCalledWith({
        groupId: "grp-dispatch",
        expectedVersion: 4,
        state: "pending",
      }),
    );
    pausedView.unmount();

    setQuery(customerLineRefs.getGroup, {
      ok: true,
      value: {
        ...ACTIVE_GROUP,
        state: "paused",
        providerDeparture: "left",
        version: 5,
      },
    });
    const leftPausedView = renderScreen(
      <CustomerLineGroup groupId="grp-dispatch" />,
    );
    expect(screen.queryByTestId("line-group-change-customer")).toBeNull();
    leftPausedView.unmount();

    setQuery(customerLineRefs.getGroup, {
      ok: true,
      value: { ...ACTIVE_GROUP, state: "disconnected", version: 6 },
    });
    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    expect(
      screen.getByTestId("line-group-disconnected-notice"),
    ).toHaveTextContent("The LINE account may still be in the chat");
    expect(screen.getByTestId("line-group-reapprove")).toBeEnabled();
  });

  it("cancels or completes a wrong customer correction without leaving a dead Back step", async () => {
    stopHistory?.();
    const source = "/th/master-data/customers/line?customerId=cust-7#groups";
    const oldGroup =
      "/th/master-data/customers/line/grp-dispatch?customerId=cust-7";
    window.history.replaceState({ appNavigationIndex: 0 }, "", source);
    stopHistory = trackAppHistory();
    window.history.pushState({}, "", oldGroup);
    mocks.replace.mockImplementation((href: string) => {
      window.history.replaceState(window.history.state, "", `/th${href}`);
    });

    const correction = deferred<unknown>();
    const changeGroup = vi.fn(() => correction.promise);
    registerTestMutation(customerLineRefs.setGroupState, changeGroup);
    const view = renderScreen(
      <CustomerLineGroup groupId="grp-dispatch" suggestedCustomerId="cust-7" />,
    );
    const button = screen.getByRole("button", { name: "Change customer" });
    fireEvent.click(button);
    let dialog = screen.getByTestId("line-group-change-customer-dialog");
    expect(dialog).toHaveTextContent(
      "Previous questions and verified contacts stay with the old link",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByTestId("line-group-change-customer-dialog"),
      ).toBeNull(),
    );
    await waitFor(() =>
      expect(window.location.href.endsWith(oldGroup)).toBe(true),
    );
    expect(changeGroup).not.toHaveBeenCalled();

    fireEvent.click(button);
    dialog = screen.getByTestId("line-group-change-customer-dialog");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "End link and choose customer",
      }),
    );
    expect(changeGroup).toHaveBeenCalledWith({
      groupId: "grp-dispatch",
      expectedVersion: 3,
      state: "pending",
    });
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    setQuery(customerLineRefs.getGroup, { ok: true, value: null });
    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineGroup
          groupId="grp-dispatch"
          suggestedCustomerId="cust-7"
        />
      </NavigationGuardProvider>,
    );
    await act(async () =>
      correction.resolve({ ok: true, value: { groupId: "corrected" } }),
    );
    expect(screen.queryByTestId("line-group-not-found")).toBeNull();
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/master-data/customers/line/corrected",
      ),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.href.endsWith(source)).toBe(true),
    );
  });

  it("retires an unsaved reply draft when wrong customer correction succeeds so redirect is never blocked", async () => {
    stopHistory?.();
    const source = "/en/master-data/customers/line?customerId=cust-7";
    const oldGroup = "/en/master-data/customers/line/grp-dispatch";
    window.history.replaceState({ appNavigationIndex: 0 }, "", source);
    stopHistory = trackAppHistory();
    window.history.pushState({}, "", oldGroup);
    mocks.replace.mockImplementation((href: string) => {
      window.history.replaceState(window.history.state, "", `/en${href}`);
    });

    const changeGroup = vi
      .fn()
      .mockResolvedValue({ ok: true, value: { groupId: "corrected-2" } });
    registerTestMutation(customerLineRefs.setGroupState, changeGroup);

    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-question-select-q-1"));
    fireEvent.change(screen.getByLabelText(/Reply message/i), {
      target: { value: "Unsent reply on wrong customer group" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Change customer" }));
    const dialog = screen.getByTestId("line-group-change-customer-dialog");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "End link and choose customer",
      }),
    );

    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/master-data/customers/line/corrected-2",
      ),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.href.endsWith(source)).toBe(true),
    );
  });

  it("reopens a locally disconnected LINE group and Back restores the filtered inbox", async () => {
    stopHistory?.();
    const origin = "/th/master-data/customers/line?customerId=cust-7#groups";
    const freshHref = "/master-data/customers/line/fresh-group";
    window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
    stopHistory = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/th/master-data/customers/line/grp-dispatch",
    );
    mocks.replace.mockImplementation((href: string) => {
      window.history.replaceState(window.history.state, "", `/th${href}`);
    });

    setQuery(customerLineRefs.getGroup, {
      ok: true,
      value: { ...ACTIVE_GROUP, state: "disconnected", version: 6 },
    });
    let finishReapproval: (result: unknown) => void = () => {};
    const stateSpy = vi.fn(
      () =>
        new Promise((resolve) => {
          finishReapproval = resolve;
        }),
    );
    registerTestMutation(customerLineRefs.setGroupState, stateSpy);
    const view = renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-group-reapprove"));
    expect(stateSpy).toHaveBeenCalledWith({
      groupId: "grp-dispatch",
      expectedVersion: 6,
      state: "pending",
    });

    setQuery(customerLineRefs.getGroup, { ok: true, value: null });
    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineGroup groupId="grp-dispatch" />
      </NavigationGuardProvider>,
    );
    await act(async () => {
      finishReapproval({ ok: true, value: { groupId: "fresh-group" } });
    });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(freshHref));
    expect(window.location.pathname).toBe(`/th${freshHref}`);

    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.href.endsWith(origin)).toBe(true),
    );
  });

  it("group disconnect confirmation cancels cleanly so the next native Back leaves the group", async () => {
    stopHistory?.();
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line",
    );
    stopHistory = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/master-data/customers/line/grp-dispatch",
    );

    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-group-disconnect"));
    const dialog = screen.getByTestId("line-group-disconnect-dialog");
    expect(dialog).toBeVisible();

    // First verify native Back dismisses the open confirmation before leaving.
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByTestId("line-group-disconnect-dialog"),
      ).not.toBeInTheDocument(),
    );
    expect(window.location.pathname).toBe(
      "/en/master-data/customers/line/grp-dispatch",
    );

    // Reopen, explicitly Cancel, wait for overlay history entry consumption, then verify the next Back leaves the group.
    fireEvent.click(screen.getByTestId("line-group-disconnect"));
    const reopened = screen.getByTestId("line-group-disconnect-dialog");
    fireEvent.click(within(reopened).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByTestId("line-group-disconnect-dialog"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(window.location.search).toBe(""));

    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/master-data/customers/line"),
    );
  });

  it("group disconnect confirmation blocks dismissal while pending and consumes its entry on success", async () => {
    stopHistory?.();
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line",
    );
    stopHistory = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/master-data/customers/line/grp-dispatch",
    );

    const pendingWrite = deferred<{ ok: true; value: null }>();
    const stateSpy = vi.fn().mockReturnValue(pendingWrite.promise);
    registerTestMutation(customerLineRefs.setGroupState, stateSpy);

    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-group-disconnect"));
    const dialog = screen.getByTestId("line-group-disconnect-dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Disconnect group" }),
    );

    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ).toBeDisabled(),
    );

    // Native Back cannot close while pending.
    act(() => window.history.back());
    expect(screen.getByTestId("line-group-disconnect-dialog")).toBeVisible();

    await act(async () => {
      pendingWrite.resolve({ ok: true, value: null });
    });

    await waitFor(() =>
      expect(
        screen.queryByTestId("line-group-disconnect-dialog"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(stateSpy).toHaveBeenCalledWith({
      groupId: "grp-dispatch",
      expectedVersion: 3,
      state: "disconnected",
    });

    // Entry was consumed on success, so the next Back leaves directly to inbox.
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/master-data/customers/line"),
    );
  });

  it("contact verification edits verified business name, confirms with setContact, and Cancel consumes Back before leaving", async () => {
    stopHistory?.();
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line",
    );
    stopHistory = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/master-data/customers/line/grp-dispatch",
    );

    const setContactSpy = vi.fn().mockResolvedValue({ ok: true, value: null });
    registerTestMutation(customerLineRefs.setContact, setContactSpy);

    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-contact-action-contact-2"));
    const dialog = screen.getByTestId("line-contact-dialog");
    const nameInput = within(dialog).getByTestId(
      "line-contact-verified-name-input",
    );
    expect(nameInput).toHaveValue("Nattaphon (LINE)");

    // Cancel consumes its entry; wait for overlay query cleanup before reopening.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByTestId("line-contact-dialog"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(window.location.search).toBe(""));

    // Reopen, edit to verified business name, and submit.
    fireEvent.click(screen.getByTestId("line-contact-action-contact-2"));
    const reopened = screen.getByTestId("line-contact-dialog");
    fireEvent.change(
      within(reopened).getByTestId("line-contact-verified-name-input"),
      { target: { value: "Nattaphon Chankit" } },
    );
    fireEvent.click(
      within(reopened).getByRole("button", { name: "Verify contact" }),
    );

    await waitFor(() =>
      expect(setContactSpy).toHaveBeenCalledWith({
        groupId: "grp-dispatch",
        contactId: "contact-2",
        verified: true,
        name: "Nattaphon Chankit",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByTestId("line-contact-dialog"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(window.location.search).toBe(""));

    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/master-data/customers/line"),
    );
  });

  it("pages group questions and contacts forward and backward", () => {
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listQuestions),
      (args) =>
        args.cursor === "q-cursor-2"
          ? {
              ok: true,
              value: {
                page: [TWO_SENDER_QUESTIONS[1]!],
                continueCursor: null,
              },
            }
          : {
              ok: true,
              value: {
                page: [TWO_SENDER_QUESTIONS[0]!],
                continueCursor: "q-cursor-2",
              },
            },
    );
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listContacts),
      (args) =>
        args.cursor === "c-cursor-2"
          ? {
              ok: true,
              value: {
                page: [GROUP_CONTACTS[1]!],
                continueCursor: null,
              },
            }
          : {
              ok: true,
              value: {
                page: [GROUP_CONTACTS[0]!],
                continueCursor: "c-cursor-2",
              },
            },
    );

    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    const nextButtons = screen.getAllByRole("button", { name: "Next page" });
    expect(nextButtons).toHaveLength(2);

    fireEvent.click(nextButtons[0]!);
    expect(screen.getByTestId("line-question-select-q-2")).toBeInTheDocument();
    fireEvent.click(nextButtons[1]!);
    expect(
      screen.getByTestId("line-contact-action-contact-2"),
    ).toBeInTheDocument();

    const prevButtons = screen.getAllByRole("button", {
      name: "Previous page",
    });
    expect(prevButtons).toHaveLength(2);
    fireEvent.click(prevButtons[0]!);
    expect(screen.getByTestId("line-question-select-q-1")).toBeInTheDocument();
    fireEvent.click(prevButtons[1]!);
    expect(
      screen.getByTestId("line-contact-action-contact-1"),
    ).toBeInTheDocument();
  });

  it("contact revocation blocks dismissal while pending and revokes verified role without disconnecting group", async () => {
    const pendingWrite = deferred<{ ok: true; value: null }>();
    const setContactSpy = vi.fn().mockReturnValue(pendingWrite.promise);
    registerTestMutation(customerLineRefs.setContact, setContactSpy);

    renderScreen(<CustomerLineGroup groupId="grp-dispatch" />);
    fireEvent.click(screen.getByTestId("line-contact-action-contact-1"));
    const dialog = screen.getByTestId("line-contact-dialog");
    expect(dialog).toHaveTextContent("This group stays connected");
    expect(
      within(dialog).queryByTestId("line-contact-verified-name-input"),
    ).toBeNull();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Revoke role" }),
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ).toBeDisabled(),
    );

    await act(async () => {
      pendingWrite.resolve({ ok: true, value: null });
    });

    await waitFor(() =>
      expect(
        screen.queryByTestId("line-contact-dialog"),
      ).not.toBeInTheDocument(),
    );
    expect(setContactSpy).toHaveBeenCalledWith({
      groupId: "grp-dispatch",
      contactId: "contact-1",
      verified: false,
    });
  });
});

describe("CustomerLineSettings", () => {
  it("direct entry on CustomerLineSettings falls back to /master-data/customers/line on header Back", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line/settings",
    );
    renderScreen(<CustomerLineSettings />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    expect(mocks.replace).toHaveBeenCalledWith("/master-data/customers/line");
  });

  it("denies CustomerLineSettings when viewer lacks canManageConnection", () => {
    setQuery(customerLineRefs.viewer, {
      ok: true,
      value: {
        canRead: true,
        canManageGroups: true,
        canSend: true,
        canManageConnection: false,
      },
    });
    renderScreen(<CustomerLineSettings />);
    expect(
      screen.getByTestId("customer-line-settings-denied"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("line-connect-oa-form")).toBeNull();
  });

  it("connects primary OA credentials, reports transport error codes, and clears inputs on success", async () => {
    setQuery(customerLineRefs.getPrimaryConnection, { ok: true, value: null });
    const connectSpy = setAction(
      customerLineRefs.connectPrimary,
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          value: { code: "LINE_CREDENTIALS_INVALID" },
        })
        .mockResolvedValueOnce({ ok: true, value: ACTIVE_OA }),
    );

    renderScreen(<CustomerLineSettings />);
    const secretInput = screen.getByLabelText(/Channel secret/i);
    const tokenInput = screen.getByLabelText(/Channel access token/i);

    fireEvent.change(secretInput, { target: { value: "secret-fixture-1" } });
    fireEvent.change(tokenInput, { target: { value: "token-fixture-1" } });
    fireEvent.click(screen.getByTestId("line-connect-oa-submit"));

    await waitFor(() => expect(connectSpy).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText(
        /LINE rejected the channel secret or access token/,
      ),
    ).toBeVisible();
    expect(secretInput).toHaveValue("secret-fixture-1");

    fireEvent.click(screen.getByTestId("line-connect-oa-submit"));
    await waitFor(() => expect(connectSpy).toHaveBeenCalledTimes(2));
    expect(connectSpy).toHaveBeenLastCalledWith({
      channelSecret: "secret-fixture-1",
      accessToken: "token-fixture-1",
    });
    await waitFor(() => {
      expect(secretInput).toHaveValue("");
      expect(tokenInput).toHaveValue("");
    });
  });

  it("states the separate-account rule up front and picks test groups from the pending list", () => {
    setQuery(customerLineRefs.getPrimaryConnection, { ok: true, value: null });
    const view = renderScreen(<CustomerLineSettings />);
    expect(
      screen.getByTestId("line-separate-account-notice"),
    ).toHaveTextContent("Use a different LINE account from Staff LINE");
    view.unmount();

    setQuery(customerLineRefs.getPrimaryConnection, {
      ok: true,
      value: { ...ACTIVE_OA, state: "setup", testSentAt: undefined },
    });
    renderScreen(<CustomerLineSettings />);
    expect(
      mocks.queryArgs.get(getFunctionName(customerLineRefs.listGroups)),
    ).toEqual({ filter: "pending" });
    expect(screen.getAllByText("Test group")).toHaveLength(1);
  });

  it("shows derived webhook URL, three readiness checks, and sends neutral test ping to selected pending group", async () => {
    setQuery(customerLineRefs.getPrimaryConnection, {
      ok: true,
      value: {
        ...ACTIVE_OA,
        state: "setup",
        testSentAt: undefined,
      },
    });
    const testSpy = setAction(
      customerLineRefs.testConnection,
      vi.fn().mockResolvedValue({ ok: true, value: null }),
    );

    renderScreen(<CustomerLineSettings />);
    expect(screen.getByTestId("line-webhook-url")).toHaveTextContent(
      "https://example.convex.site/webhooks/customer-line/00000000-0000-4000-8000-000000000001",
    );
    const checks = screen.getByTestId("line-readiness-checks");
    expect(checks).toHaveTextContent("LINE account verified");
    expect(checks).toHaveTextContent("Webhook verified");
    expect(checks).toHaveTextContent("Test message sent to a group");

    // Deliberate selection is required even when only one pending group exists.
    expect(screen.getByTestId("line-send-test-ping")).toBeDisabled();
    chooseOption("Test group", "Thairungruang · Receiving");
    expect(screen.getByTestId("line-send-test-ping")).toBeEnabled();

    fireEvent.click(screen.getByTestId("line-send-test-ping"));
    await waitFor(() =>
      expect(testSpy).toHaveBeenCalledWith({
        connectionId: "conn-primary",
        groupId: "grp-receiving",
      }),
    );
    expect(
      await screen.findByText("LINE accepted the test message."),
    ).toBeVisible();
  });

  it("clears test target when the selected pending group disappears and gates test ping on signed webhook readiness", () => {
    const secondPending: LineGroup = {
      ...PENDING_GROUP,
      _id: "grp-other",
      name: "Northern Freight · Test",
    };
    setQuery(customerLineRefs.getPrimaryConnection, {
      ok: true,
      value: {
        ...ACTIVE_OA,
        state: "setup",
        webhookVerifiedAt: undefined,
        testSentAt: undefined,
      },
    });
    setQuery(customerLineRefs.listGroups, {
      ok: true,
      value: {
        page: [ACTIVE_GROUP, PENDING_GROUP, secondPending],
        continueCursor: null,
      },
    });
    const testSpy = setAction(
      customerLineRefs.testConnection,
      vi.fn().mockResolvedValue({ ok: true, value: null }),
    );

    const view = renderScreen(<CustomerLineSettings />);
    expect(screen.getByTestId("line-send-test-ping")).toBeDisabled();
    expect(screen.getByTestId("line-test-webhook-required")).toBeVisible();
    chooseOption("Test group", "Thairungruang · Receiving");
    expect(screen.getByTestId("line-send-test-ping")).toBeDisabled();

    // Once webhook is verified, the chosen group can send.
    setQuery(customerLineRefs.getPrimaryConnection, {
      ok: true,
      value: { ...ACTIVE_OA, state: "setup", testSentAt: undefined },
    });
    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineSettings />
      </NavigationGuardProvider>,
    );
    expect(screen.getByTestId("line-send-test-ping")).toBeEnabled();

    // Selected group disappears while another pending group remains: must clear, never fall back.
    setQuery(customerLineRefs.listGroups, {
      ok: true,
      value: {
        page: [ACTIVE_GROUP, secondPending],
        continueCursor: null,
      },
    });
    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineSettings />
      </NavigationGuardProvider>,
    );
    expect(screen.getByTestId("line-send-test-ping")).toBeDisabled();
    fireEvent.click(screen.getByTestId("line-send-test-ping"));
    expect(testSpy).not.toHaveBeenCalled();

    // Even if the removed group reappears later, it must stay cleared until deliberately re-selected.
    setQuery(customerLineRefs.listGroups, {
      ok: true,
      value: {
        page: [ACTIVE_GROUP, PENDING_GROUP, secondPending],
        continueCursor: null,
      },
    });
    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineSettings />
      </NavigationGuardProvider>,
    );
    expect(screen.getByTestId("line-send-test-ping")).toBeDisabled();
  });

  it("suppresses a late test ping result when the selected pending group disappears", async () => {
    const secondPending: LineGroup = {
      ...PENDING_GROUP,
      _id: "grp-other",
      name: "Northern Freight · Test",
    };
    setQuery(customerLineRefs.listGroups, {
      ok: true,
      value: { page: [PENDING_GROUP, secondPending], continueCursor: null },
    });
    const result = deferred<{ ok: true; value: null }>();
    const testSpy = setAction(
      customerLineRefs.testConnection,
      vi.fn().mockReturnValueOnce(result.promise).mockResolvedValue({
        ok: true,
        value: null,
      }),
    );
    const view = renderScreen(<CustomerLineSettings />);
    chooseOption("Test group", PENDING_GROUP.name);
    fireEvent.click(screen.getByTestId("line-send-test-ping"));

    setQuery(customerLineRefs.listGroups, {
      ok: true,
      value: { page: [secondPending], continueCursor: null },
    });
    view.rerender(
      <NavigationGuardProvider>
        <CustomerLineSettings />
      </NavigationGuardProvider>,
    );
    expect(screen.getByTestId("line-send-test-ping")).toBeDisabled();

    await act(async () => result.resolve({ ok: true, value: null }));
    expect(screen.queryByText("LINE accepted the test message.")).toBeNull();

    chooseOption("Test group", secondPending.name);
    fireEvent.click(screen.getByTestId("line-send-test-ping"));
    expect(testSpy).toHaveBeenLastCalledWith({
      connectionId: ACTIVE_OA._id,
      groupId: secondPending._id,
    });
    expect(
      await screen.findByText("LINE accepted the test message."),
    ).toBeVisible();
  });

  it("maps rejected ConvexError codes from connectPrimary and testConnection and uses webhook copy fallback copy", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    setQuery(customerLineRefs.getPrimaryConnection, {
      ok: true,
      value: { ...ACTIVE_OA, state: "setup", testSentAt: undefined },
    });
    const connectSpy = setAction(
      customerLineRefs.connectPrimary,
      vi.fn().mockRejectedValue(
        Object.assign(new Error("BOT_CONFLICT"), {
          data: { code: "BOT_CONFLICT" },
        }),
      ),
    );
    const testSpy = setAction(
      customerLineRefs.testConnection,
      vi.fn().mockRejectedValue(
        Object.assign(new Error("LINE_TEST_FAILED"), {
          data: { code: "LINE_TEST_FAILED" },
        }),
      ),
    );

    renderScreen(<CustomerLineSettings />);
    fireEvent.click(screen.getByTestId("line-copy-webhook"));
    expect(screen.getByText("Selected. Copy it by hand.")).toBeVisible();

    chooseOption("Test group", "Thairungruang · Receiving");
    fireEvent.click(screen.getByTestId("line-send-test-ping"));
    await waitFor(() => expect(testSpy).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText("LINE rejected the test message."),
    ).toBeVisible();

    fireEvent.click(screen.getByTestId("line-update-credentials-section"));
    fireEvent.change(screen.getByLabelText(/Channel secret/i), {
      target: { value: "bad-secret" },
    });
    fireEvent.change(screen.getByLabelText(/Channel access token/i), {
      target: { value: "bad-token" },
    });
    fireEvent.click(screen.getByTestId("line-connect-oa-submit"));
    await waitFor(() => expect(connectSpy).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText(
        "This LINE account is already connected to Staff LINE or another organization. Customer LINE needs its own LINE account.",
      ),
    ).toBeVisible();
  });

  it("primary OA disconnect confirmation cancels cleanly before next Back and blocks dismissal while pending", async () => {
    stopHistory?.();
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/master-data/customers/line",
    );
    stopHistory = trackAppHistory();
    window.history.pushState({}, "", "/en/master-data/customers/line/settings");

    const pendingWrite = deferred<{ ok: true; value: null }>();
    const disconnectSpy = vi.fn().mockReturnValue(pendingWrite.promise);
    registerTestMutation(customerLineRefs.disconnectConnection, disconnectSpy);

    renderScreen(<CustomerLineSettings />);

    // Open -> Cancel -> wait for overlay entry cleanup before reopening.
    fireEvent.click(screen.getByTestId("line-disconnect-oa"));
    const dialog = screen.getByTestId("line-oa-disconnect-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByTestId("line-oa-disconnect-dialog"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(window.location.search).toBe(""));

    // Reopen -> Confirm -> pending blocks Back -> success consumes entry -> next Back leaves settings.
    fireEvent.click(screen.getByTestId("line-disconnect-oa"));
    const reopened = screen.getByTestId("line-oa-disconnect-dialog");
    fireEvent.click(
      within(reopened).getByRole("button", { name: "Disconnect LINE account" }),
    );
    await waitFor(() =>
      expect(
        within(reopened).getByRole("button", { name: "Cancel" }),
      ).toBeDisabled(),
    );

    act(() => window.history.back());
    expect(screen.getByTestId("line-oa-disconnect-dialog")).toBeVisible();

    await act(async () => {
      pendingWrite.resolve({ ok: true, value: null });
    });
    await waitFor(() =>
      expect(
        screen.queryByTestId("line-oa-disconnect-dialog"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(disconnectSpy).toHaveBeenCalledWith({
      connectionId: "conn-primary",
    });

    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/master-data/customers/line"),
    );
  });

  it("keeps LINE inbox, group questions, and group contacts pagers mounted and preserves keyboard focus across deferred page loads (A11Y-03)", async () => {
    // 1. Inbox deferred paging
    let inboxPage: Record<string, unknown> | undefined = {
      ok: true,
      value: { page: [ACTIVE_GROUP], continueCursor: "cursor-inbox-2" },
    };
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listGroups),
      (args) =>
        args.cursor === "cursor-inbox-2"
          ? inboxPage
          : {
              ok: true,
              value: { page: [ACTIVE_GROUP], continueCursor: "cursor-inbox-2" },
            },
    );

    const inboxView = renderScreen(<CustomerLineInbox />);
    const inboxNext = screen.getByTestId("line-groups-next");
    inboxNext.focus();
    expect(document.activeElement).toBe(inboxNext);

    // Defer page 2 (query returns undefined while loading).
    inboxPage = undefined;
    fireEvent.click(inboxNext);
    // Pager button MUST stay mounted and focused (not unmounted or native-disabled)!
    const stillMountedInboxNext = screen.getByTestId("line-groups-next");
    expect(stillMountedInboxNext).toBeInTheDocument();
    expect(stillMountedInboxNext).not.toBeDisabled();
    expect(stillMountedInboxNext).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(stillMountedInboxNext);

    // Resolve page 2 with a next cursor still present -> focus stays on Next, page announced.
    inboxPage = {
      ok: true,
      value: {
        page: [{ ...ACTIVE_GROUP, _id: "grp-page-2", name: "Page 2 Group" }],
        continueCursor: "cursor-inbox-3",
      },
    };
    inboxView.rerender(
      <NavigationGuardProvider>
        <CustomerLineInbox />
      </NavigationGuardProvider>,
    );
    expect(screen.getByText("Page 2 Group")).toBeVisible();
    expect(document.activeElement).toBe(screen.getByTestId("line-groups-next"));
    expect(screen.getByTestId("line-groups-pager-status")).toHaveTextContent(
      /Page 2/i,
    );
    inboxView.unmount();

    // 2. Group questions & contacts deferred paging
    let qPage2: Record<string, unknown> | undefined = undefined;
    let cPage2: Record<string, unknown> | undefined = undefined;
    mocks.queryResolvers.clear();
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listQuestions),
      (args) =>
        args.cursor === "cursor-q-2"
          ? qPage2
          : {
              ok: true,
              value: {
                page: [
                  {
                    _id: "q-1",
                    text: "Question page 1",
                    senderLabel: "LINE member 1",
                    createdAt: Date.UTC(2026, 10, 20, 4, 0),
                    state: "open",
                  } satisfies LineQuestion,
                ],
                continueCursor: "cursor-q-2",
              },
            },
    );
    mocks.queryResolvers.set(
      getFunctionName(customerLineRefs.listContacts),
      (args) =>
        args.cursor === "cursor-c-2"
          ? cPage2
          : {
              ok: true,
              value: {
                page: [
                  {
                    _id: "c-1",
                    name: "Contact page 1",
                    state: "observed",
                  } satisfies LineContact,
                ],
                continueCursor: "cursor-c-2",
              },
            },
    );

    const groupView = renderScreen(
      <CustomerLineGroup groupId={ACTIVE_GROUP._id} />,
    );
    const qNext = screen.getByTestId("line-questions-next");
    qNext.focus();
    fireEvent.click(qNext);
    expect(screen.getByTestId("line-questions-next")).toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByTestId("line-questions-next"),
    );

    const cNext = screen.getByTestId("line-contacts-next");
    cNext.focus();
    fireEvent.click(cNext);
    expect(screen.getByTestId("line-contacts-next")).toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByTestId("line-contacts-next"),
    );

    // Resolve both as final page (no continueCursor) -> focus moves safely to Previous (never body!).
    qPage2 = {
      ok: true,
      value: {
        page: [
          {
            _id: "q-2",
            text: "Question page 2",
            senderLabel: "LINE member 2",
            createdAt: Date.UTC(2026, 10, 20, 4, 5),
            state: "open",
          } satisfies LineQuestion,
        ],
        continueCursor: null,
      },
    };
    cPage2 = {
      ok: true,
      value: {
        page: [
          {
            _id: "c-2",
            name: "Contact page 2",
            state: "verified",
          } satisfies LineContact,
        ],
        continueCursor: null,
      },
    };
    groupView.rerender(
      <NavigationGuardProvider>
        <CustomerLineGroup groupId={ACTIVE_GROUP._id} />
      </NavigationGuardProvider>,
    );
    expect(screen.getByText("Contact page 2")).toBeVisible();
    expect(document.activeElement).toBe(
      screen.getByTestId("line-contacts-previous"),
    );
    expect(screen.getByTestId("line-contacts-pager-status")).toHaveTextContent(
      /Page 2/i,
    );
  });
});
