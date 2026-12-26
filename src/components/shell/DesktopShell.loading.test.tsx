import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  hr: { status: "LOADING", organizationName: undefined as string | undefined },
  usage: {
    status: "LOADING",
    organizationName: undefined as string | undefined,
  },
  workspace: {
    loading: true,
    organization: undefined as { id: string; name: string } | undefined,
  },
  connected: true,
  purchasing: [] as string[] | null,
  pinnedKeys: [] as string[],
  pinnedOrg: "org-a",
  navigationPermissions: [] as string[],
}));

vi.mock("./search/SearchResults", () => {
  throw new Error("Search chunk unavailable");
});

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) =>
    args !== "skip" && getFunctionName(query) === "procurement/requests:access"
      ? state.purchasing === null
        ? { status: "error", error: new Error("No active organization") }
        : {
            status: "success",
            data: { ok: true, value: { permissions: state.purchasing } },
          }
      : args !== "skip" &&
          getFunctionName(query) === "workspace/quickMenus:current"
        ? {
            status: "success",
            data: {
              ok: true,
              value: {
                clerkScope: {
                  clerkOrgId: state.pinnedOrg,
                  clerkUserId: "user-a",
                },
                pinnedKeys: state.pinnedKeys,
              },
            },
          }
        : { status: "pending" },
  useAction: () => vi.fn(),
  useConvex: () => ({
    query: vi.fn(),
    connectionState: () => ({
      isWebSocketConnected: state.connected,
      hasEverConnected: state.connected,
      connectionCount: state.connected ? 1 : 0,
    }),
    subscribeToConnectionState: () => () => undefined,
  }),
}));
vi.mock("@/lib/ai/client", () => ({ interpretAiSearch: vi.fn() }));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    isLoaded: true,
    userId: "user-a",
    orgId: "org-a",
    getToken: async () => "token",
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/finished-goods",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({
    href,
    children,
    prefetch: _prefetch,
    onNavigate: _onNavigate,
    ...rest
  }: {
    readonly href: string;
    readonly children: ReactNode;
  } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({ ...state.hr, permissions: [], sites: [] }),
}));
vi.mock("@/components/providers/AiUsageAccessProvider", () => ({
  useAiUsageAccess: () => ({ ...state.usage, permissions: [] }),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    readiness: { kind: state.workspace.loading ? "LOADING" : "READY_TO_QUERY" },
    authenticated: true,
    organization: state.workspace.organization,
    warehouses: [],
    selectedWarehouseId: undefined,
    selectable: false,
    complete: !state.workspace.loading,
    loading: state.workspace.loading,
    failed: false,
    denied: false,
    navigationPermissions: state.navigationPermissions,
    permissionsReady: !state.workspace.loading,
    selectWarehouse: vi.fn(),
  }),
}));
vi.mock("@/components/shell/AccountButton", () => ({
  SidebarAccount: () => null,
}));
vi.mock("@/components/shell/HrLandingRedirect", () => ({
  HrLandingRedirect: () => null,
}));
vi.mock("@/components/shell/NavigationPendingIndicator", () => ({
  NavigationPendingIndicator: () => null,
}));

import { PROCUREMENT_ENTRY_PERMISSION_CODES } from "../../../convex/model/authorization/navigationPermissions";
import { DesktopShell } from "./DesktopShell";

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  state.hr = { status: "LOADING", organizationName: undefined };
  state.usage = { status: "LOADING", organizationName: undefined };
  state.workspace = { loading: true, organization: undefined };
  state.connected = true;
  state.purchasing = [];
  state.pinnedKeys = [];
  state.pinnedOrg = "org-a";
  state.navigationPermissions = [];
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = originalMatchMedia;
  vi.useRealTimers();
});

function renderShell() {
  renderWithIntl(
    <DesktopShell>
      <h1>Page</h1>
    </DesktopShell>,
    { locale: "en" },
  );
  return {
    header: screen.getByRole("banner"),
    sidebar: screen.getByRole("complementary", { name: "Primary navigation" }),
  };
}

it("keeps the search dialog usable when its results chunk fails", async () => {
  const { sidebar } = renderShell();
  const trigger = within(sidebar).getByTestId("sidebar-search");
  trigger.focus();
  fireEvent.click(trigger);
  const input = screen.getByRole("combobox", { name: "Search" });
  fireEvent.change(input, { target: { value: "Today" } });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Search could not load",
  );
  expect(input).toHaveFocus();
  expect(input).toHaveValue("Today");
  expect(input).not.toHaveAttribute("aria-controls");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input).toHaveValue("");
  fireEvent.keyDown(input, { key: "Escape" });
  await waitFor(() => expect(input).not.toBeInTheDocument());
  await waitFor(() => expect(trigger).toHaveFocus());
});

describe("shell while the organization loads", () => {
  it("holds the organization's place with placeholders instead of repeating the product name", () => {
    const { header, sidebar } = renderShell();

    expect(within(header).getByTestId("header-brand-loading")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(header).queryByText("Yongkit")).toBeNull();
    // The product name stays, once, in the sidebar brand.
    expect(screen.getAllByText("Yongkit")).toHaveLength(1);
    expect(within(sidebar).getByTestId("sidebar-brand")).toHaveTextContent(
      "Yongkit",
    );
  });

  it("names the organization as soon as any access source knows it", () => {
    state.hr = { status: "READY", organizationName: "Demo Co" };
    const { header, sidebar } = renderShell();

    expect(within(header).getByText("Demo Co")).toBeVisible();
    expect(within(header).queryByTestId("header-brand-loading")).toBeNull();
    // The header names the organization; the sidebar footer names the person.
    expect(within(sidebar).queryByText("Demo Co")).toBeNull();
  });

  it("falls back to the product name once every source settled without an organization", () => {
    state.hr = { status: "NONE", organizationName: undefined };
    state.usage = { status: "NONE", organizationName: undefined };
    state.workspace = { loading: false, organization: undefined };
    const { header } = renderShell();

    expect(within(header).getByText("Yongkit")).toBeVisible();
    expect(screen.queryByTestId("header-brand-loading")).toBeNull();
  });
});

describe("shell connection status", () => {
  it("lets the banner and the page share one scroll flow on short viewports", () => {
    const { header } = renderShell();
    const main = screen.getByRole("main");
    const inset = header.parentElement!;
    expect(inset).toBe(main.parentElement);
    // Normal heights pin the banner and scroll the page under it.
    expect(inset).toHaveClass("overflow-hidden");
    expect(main).toHaveClass("flex-1", "overflow-auto");
    // At most 30rem (480 CSS px) high, the inset scrolls both together.
    expect(inset).toHaveClass("[@media(max-height:30rem)]:overflow-y-auto");
    expect(main).toHaveClass(
      "[@media(max-height:30rem)]:flex-none",
      "[@media(max-height:30rem)]:overflow-visible",
    );
  });

  it("shows the unreachable-backend warning inside the banner, not over the page", () => {
    vi.useFakeTimers();
    state.connected = false;
    const { header } = renderShell();
    expect(screen.queryByTestId("connection-notice")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(8_000);
    });

    const warning = within(header).getByTestId("connection-notice");
    expect(within(warning).getByRole("status")).toHaveTextContent(
      "Connecting to the server",
    );
    // Flush with the bottom of the banner, below the navigation controls.
    expect(header.lastElementChild).toBe(warning);
    expect(screen.getByRole("main")).toHaveTextContent("Page");
  });

  it("stops presenting the sidebar and header as loading once the connection stalls", () => {
    vi.useFakeTimers();
    state.connected = false;
    const { header, sidebar } = renderShell();
    expect(within(sidebar).getAllByRole("status")).toHaveLength(2);
    expect(within(header).getByTestId("header-brand-loading")).toHaveClass(
      "animate-pulse",
    );

    act(() => {
      vi.advanceTimersByTime(8_000);
    });

    // The banner's notice is the one announcement of the outage (the
    // shell's empty navigation announcer aside).
    expect(
      screen
        .getAllByRole("status")
        .filter((region) => region.textContent !== ""),
    ).toEqual([
      within(within(header).getByTestId("connection-notice")).getByRole(
        "status",
      ),
    ]);
    expect(
      within(sidebar).getByTestId("sidebar-navigation-loading"),
    ).toHaveTextContent("Menu not loaded");
    expect(within(sidebar).getByTestId("sidebar-warehouse")).toHaveTextContent(
      "Name not loaded",
    );
    expect(within(sidebar).getByText("Name not loaded")).toHaveClass("sr-only");
    expect(within(header).getByText("Name not loaded")).toHaveClass("sr-only");
    expect(sidebar).not.toHaveTextContent("Loading");
    expect(within(header).queryByTestId("header-brand-loading")).toBeNull();
    expect(within(header).getByTestId("header-brand")).toHaveTextContent(
      "Name not loaded",
    );
  });
});

it("shows the Purchasing sidebar entry only with an entitled grant and without a warehouse", () => {
  const shell = (
    <DesktopShell>
      <p>Page content</p>
    </DesktopShell>
  );
  const view = renderWithIntl(shell, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  expect(screen.queryByRole("button", { name: "Purchasing" })).toBeNull();
  state.purchasing = null;
  view.rerender(
    <DesktopShell>
      <p>Page content</p>
    </DesktopShell>,
  );
  expect(screen.getByText("Page content")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Purchasing" })).toBeNull();
  state.purchasing = ["procurement.approval.decide"];
  view.rerender(
    <DesktopShell>
      <p>Page content</p>
    </DesktopShell>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Purchasing" }));
  expect(
    screen.getByRole("link", { name: "Awaiting my approval" }),
  ).toHaveAttribute("href", "/purchasing?view=approvals");
});

const procurementDestinations: Readonly<
  Record<(typeof PROCUREMENT_ENTRY_PERMISSION_CODES)[number], readonly string[]>
> = {
  "procurement.request.own": ["/purchasing"],
  "procurement.approval.decide": ["/purchasing?view=approvals"],
  "procurement.sourcing.manage": [
    "/purchasing?view=orders",
    "/purchasing?view=exceptions",
  ],
  "procurement.order.release": ["/purchasing?view=exceptions"],
  "procurement.receipt.record": ["/purchasing?view=receiving"],
  "procurement.finance.read": ["/purchasing?view=finance"],
  "procurement.policy.manage": ["/purchasing/settings"],
  "procurement.release.manage": ["/purchasing/settings"],
};

it.each(PROCUREMENT_ENTRY_PERMISSION_CODES)(
  "shows Home and only the permitted Purchasing links to a member holding %s",
  (code) => {
    state.purchasing = [code];
    const { sidebar } = renderShell();
    const button = within(sidebar).getByRole("button", { name: "Purchasing" });
    fireEvent.click(button);
    const purchases = document.getElementById(
      button.getAttribute("aria-controls")!,
    );
    expect(purchases).not.toBeNull();
    expect(
      within(purchases!)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(procurementDestinations[code]);
    expect(within(sidebar).getByRole("link", { name: "Home" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
  },
);

it("shows three pins in saved order and drops them when their organization differs", () => {
  state.purchasing = [...PROCUREMENT_ENTRY_PERMISSION_CODES];
  state.pinnedKeys = [
    "purchasing.orders",
    "purchasing.newRequest",
    "purchasing.receiving",
    "purchasing.finance",
  ];
  const shell = (
    <DesktopShell>
      <h1>Page</h1>
    </DesktopShell>
  );
  const view = renderWithIntl(shell, { locale: "en", preserveProviders: true });
  const navigation = screen.getByRole("navigation", {
    name: "Primary navigation",
  });
  const quickMenu = within(navigation).getByRole("button", {
    name: "Quick menu",
  });
  const pins = document.getElementById(
    quickMenu.getAttribute("aria-controls")!,
  );
  expect(
    within(pins!)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")),
  ).toEqual([
    "/purchasing?view=orders",
    "/purchasing/requests/new",
    "/purchasing?view=receiving",
  ]);
  state.pinnedOrg = "org-b";
  view.rerender(
    <DesktopShell>
      <h1>Page</h1>
    </DesktopShell>,
  );
  expect(
    within(navigation).queryByRole("button", { name: "Quick menu" }),
  ).toBeNull();
});

it("places Customers and Purchasing before Warehouse, in purchasing workflow order", () => {
  state.workspace.loading = false;
  state.navigationPermissions = [
    "masterData.customer.read",
    "masterData.storageLayout.read",
  ];
  state.purchasing = [...PROCUREMENT_ENTRY_PERMISSION_CODES];
  const { sidebar } = renderShell();
  const navigation = within(sidebar).getByRole("navigation", {
    name: "Primary navigation",
  });
  const nav = within(navigation);
  const customers = nav.getByRole("link", { name: "Customers" });
  const purchasing = nav.getByRole("button", { name: "Purchasing" });
  const warehouse = nav.getByRole("list", { name: "Warehouse" });
  expect(
    customers.compareDocumentPosition(purchasing) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    purchasing.compareDocumentPosition(warehouse) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(purchasing);
  const queues = document.getElementById(
    purchasing.getAttribute("aria-controls")!,
  );
  expect(
    within(queues!)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")),
  ).toEqual([
    "/purchasing",
    "/purchasing?view=approvals",
    "/purchasing?view=orders",
    "/purchasing?view=receiving",
    "/purchasing?view=finance",
    "/purchasing?view=exceptions",
    "/purchasing/settings",
  ]);
});
