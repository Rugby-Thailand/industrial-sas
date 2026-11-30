import { act, screen, within } from "@testing-library/react";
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
}));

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
    navigationPermissions: [],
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
  expect(screen.queryByRole("link", { name: "Purchase requests" })).toBeNull();
  state.purchasing = null;
  view.rerender(
    <DesktopShell>
      <p>Page content</p>
    </DesktopShell>,
  );
  expect(screen.getByText("Page content")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Purchase requests" })).toBeNull();
  state.purchasing = ["procurement.approval.decide"];
  view.rerender(
    <DesktopShell>
      <p>Page content</p>
    </DesktopShell>,
  );
  expect(
    screen.getByRole("link", { name: "Purchase requests" }),
  ).toHaveAttribute("href", "/purchasing");
});

it.each(PROCUREMENT_ENTRY_PERMISSION_CODES)(
  "shows the Purchasing sidebar entry to a member holding only %s",
  (code) => {
    // Release-only members included: the hub shows them failed sends.
    state.purchasing = [code];
    const { sidebar } = renderShell();
    expect(
      within(sidebar).getByRole("link", { name: "Purchase requests" }),
    ).toHaveAttribute("href", "/purchasing");
  },
);
