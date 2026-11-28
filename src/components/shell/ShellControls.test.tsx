import { act, fireEvent, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import { useDraftGuard } from "@/components/providers/draftGuard";

const state = vi.hoisted(() => ({
  theme: "light",
  setTheme: vi.fn(),
  workspace: {} as Record<string, unknown>,
  pathname: "/finished-goods",
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: state.theme, setTheme: state.setTheme }),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => state.workspace,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => state.pathname,
  Link: ({
    prefetch: _prefetch,
    onNavigate: _onNavigate,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean; onNavigate?: unknown }) => (
    <a {...props} />
  ),
}));

import { SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { TooltipProvider } from "@/components/ui/tooltip";
import { bindPageWarehouse } from "@/lib/workspace/boundWarehouse";
import { HeaderWarehouse, WorkspaceContextBar } from "./WorkspaceContextBar";

const warehouses = [
  { id: "wh-1", code: "TG-OPT", name: "Top Gold Optimized Warehouse" },
  { id: "wh-2", code: "TG-B", name: "Second" },
];
const ready = (overrides: Record<string, unknown> = {}) => ({
  selectable: true,
  organization: { id: "org", name: "Top Gold" },
  warehouses,
  selectedWarehouseId: "wh-1",
  selectWarehouse: vi.fn(),
  ...overrides,
});

beforeEach(() => {
  state.pathname = "/finished-goods";
  state.theme = "light";
  state.setTheme.mockReset();
  state.workspace = ready();
});

describe("ThemeToggle", () => {
  it("is one compact icon toggle button that switches theme", () => {
    renderWithIntl(<ThemeToggle />, { locale: "en" });
    const button = screen.getByRole("button", { name: "Dark theme" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveAttribute("title", "Switch to dark theme");
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(button);
    expect(state.setTheme).toHaveBeenCalledWith("dark");
  });

  it("reports dark as pressed and switches back to light, in Thai too", () => {
    state.theme = "dark";
    renderWithIntl(<ThemeToggle />, { locale: "th" });
    const button = screen.getByRole("button", { name: "ธีมมืด" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveAttribute("title", "เปลี่ยนเป็นธีมสว่าง");
    fireEvent.click(button);
    expect(state.setTheme).toHaveBeenCalledWith("light");
  });
});

function OpenState() {
  return <output data-testid="sidebar-state">{useSidebar().state}</output>;
}

describe("WorkspaceContextBar in the sidebar", () => {
  const render = (props: { collapsed?: boolean } = {}) =>
    renderWithIntl(
      <TooltipProvider>
        <SidebarProvider defaultOpen={false}>
          <WorkspaceContextBar {...props} />
          <OpenState />
        </SidebarProvider>
      </TooltipProvider>,
      { locale: "en" },
    );

  it("offers warehouse switching on a Warehouse hub", () => {
    render();
    expect(screen.getByTestId("warehouse-select")).toHaveTextContent("TG-OPT");
    expect(
      screen.getByRole("combobox", { name: "Current warehouse" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["/finished-goods/pallets/p-1/move", "/finished-goods", "Finished goods"],
    ["/master-data/customers/c-1", "/dashboard", "Home"],
  ])(
    "keeps the warehouse read-only on task %s and links to its hub",
    async (pathname, hub, hubLabel) => {
      state.pathname = pathname;
      const view = render();
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(screen.getByTestId("sidebar-warehouse-current")).toHaveTextContent(
        "TG-OPT · Top Gold Optimized Warehouse",
      );
      expect(
        screen.getByRole("link", { name: `Change it in ${hubLabel}` }),
      ).toHaveAttribute("href", hub);
      view.unmount();
      // The collapsed rail only expands to that read-only line.
      render({ collapsed: true });
      expect(screen.queryByRole("combobox")).toBeNull();
      fireEvent.click(screen.getByTestId("sidebar-warehouse-rail"));
      expect(screen.getByTestId("sidebar-state")).toHaveTextContent("expanded");
      expect(state.workspace.selectWarehouse).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a task", "/finished-goods/scan"],
    ["a hub", "/finished-goods"],
  ])(
    "shows a linked page's own warehouse read-only on %s, never the shared one as current",
    (_label, pathname) => {
      state.pathname = pathname;
      const release = bindPageWarehouse({
        id: "wh-150",
        code: "W150",
        name: "Synthetic 150",
      });
      try {
        render();
        expect(screen.queryByRole("combobox")).toBeNull();
        expect(screen.queryByText("Current warehouse")).toBeNull();
        expect(screen.getByText("Warehouse for this page")).toBeVisible();
        expect(
          screen.getByTestId("sidebar-warehouse-current"),
        ).toHaveTextContent("W150 · Synthetic 150");
        expect(screen.queryByText(/TG-OPT/)).toBeNull();
        expect(state.workspace.selectWarehouse).not.toHaveBeenCalled();
      } finally {
        act(() => release());
      }
      // Leaving the linked page restores the shared selection.
      expect(screen.getByTestId("sidebar-warehouse")).toHaveTextContent(
        "TG-OPT",
      );
    },
  );

  it("shows a linked warehouse in the sidebar when the bounded list is empty", () => {
    state.pathname = "/finished-goods/scan/records";
    state.workspace = ready({
      warehouses: [],
      selectable: false,
      selectedWarehouseId: undefined,
      complete: false,
    });
    const release = bindPageWarehouse({
      id: "wh-150",
      code: "W150",
      name: "Synthetic 150",
    });
    try {
      render();
      expect(screen.getByText("Warehouse for this page")).toBeVisible();
      expect(screen.getByTestId("sidebar-warehouse-current")).toHaveTextContent(
        "W150 · Synthetic 150",
      );
      expect(screen.queryByTestId("sidebar-warehouse-recovery")).toBeNull();
    } finally {
      act(() => release());
    }
    expect(screen.getByTestId("sidebar-warehouse-recovery")).toBeVisible();
  });

  it("names a linked page's warehouse in the header, compact and labelled", () => {
    const release = bindPageWarehouse({
      id: "wh-150",
      code: "W150",
      name: "Synthetic 150",
    });
    try {
      renderWithIntl(<HeaderWarehouse />, { locale: "th" });
      const header = screen.getByTestId("header-warehouse");
      expect(header).toHaveAttribute("data-linked");
      expect(header).toHaveAttribute("title", "W150 · Synthetic 150");
      expect(header).toHaveTextContent(
        "คลังสินค้าของหน้านี้: W150 · Synthetic 150",
      );
    } finally {
      release();
    }
  });

  it("names a linked page's warehouse as current when it is the shared one", () => {
    const release = bindPageWarehouse(warehouses[0]!);
    try {
      renderWithIntl(<HeaderWarehouse />, { locale: "en" });
      const header = screen.getByTestId("header-warehouse");
      expect(header).not.toHaveAttribute("data-linked");
      expect(header).toHaveTextContent("Current warehouse: TG-OPT");
    } finally {
      release();
    }
  });

  it("names the selector apart from the Warehouse module heading, in Thai too", () => {
    renderWithIntl(
      <TooltipProvider>
        <SidebarProvider defaultOpen>
          <WorkspaceContextBar />
        </SidebarProvider>
      </TooltipProvider>,
      { locale: "th" },
    );
    expect(
      screen.getByRole("combobox", { name: "คลังที่ใช้งาน" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("คลังสินค้า", { exact: true })).toBeNull();
  });

  it("keeps the picker available before a warehouse is selected", () => {
    state.workspace = ready({ selectedWarehouseId: undefined });
    render();
    expect(
      screen.getByRole("combobox", { name: "Current warehouse" }),
    ).toBeEnabled();
    expect(screen.getByTestId("warehouse-select")).toHaveTextContent(
      "Select a warehouse",
    );
  });

  it("explains when the warehouse context is unavailable", () => {
    state.workspace = ready({ selectable: false, organization: undefined });
    render();
    expect(screen.getByText("No organization context")).toBeVisible();
    expect(screen.queryByTestId("warehouse-select")).toBeNull();
  });

  it.each([false, true])(
    "hides warehouse controls for HR-only members without storage access (collapsed=%s)",
    (collapsed) => {
      state.workspace = ready({
        denied: true,
        selectable: false,
        organization: undefined,
        warehouses: [],
        selectedWarehouseId: undefined,
      });
      render({ collapsed });
      expect(screen.queryByTestId("sidebar-warehouse")).toBeNull();
      expect(screen.queryByTestId("sidebar-warehouse-rail")).toBeNull();
      expect(screen.queryByText("No organization context")).toBeNull();
    },
  );

  it.each([
    ["en", "No warehouse available", "Ask an organization administrator"],
    ["th", "ไม่มีคลังสินค้าให้เลือก", "กรุณาขอสิทธิ์เข้าถึงคลังสินค้า"],
  ] as const)(
    "tells an organization member without an active warehouse to ask for access, not that the organization is missing (%s)",
    (locale, title, hint) => {
      state.workspace = ready({
        selectable: false,
        warehouses: [],
        selectedWarehouseId: undefined,
      });
      renderWithIntl(
        <TooltipProvider>
          <SidebarProvider defaultOpen>
            <WorkspaceContextBar />
          </SidebarProvider>
        </TooltipProvider>,
        { locale },
      );
      const bar = screen.getByTestId("sidebar-warehouse");
      expect(bar).toHaveTextContent(title);
      expect(bar).toHaveTextContent(hint);
      expect(bar).not.toHaveTextContent(
        /No organization context|ไม่มีบริบทองค์กร/,
      );
      expect(screen.queryByTestId("warehouse-select")).toBeNull();
      // The scoped way on: Home lists only what this member may open.
      expect(screen.getByTestId("sidebar-warehouse-recovery")).toHaveAttribute(
        "href",
        "/dashboard",
      );
    },
  );

  it("reports loading while the workspace resolves instead of a missing organization", () => {
    state.workspace = {
      ...ready({ selectable: false, organization: undefined, warehouses: [] }),
      loading: true,
    };
    render();
    const loading = screen.getByText("Loading warehouses…");
    expect(loading.closest('[role="status"]')).toBeInTheDocument();
    expect(screen.queryByText("No organization context")).toBeNull();
  });

  it("asks before a warehouse switch discards unsaved work", async () => {
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    const committed = vi.fn();
    // Mirrors the provider's store, which guards every warehouse choice.
    const workspace = ready({
      selectWarehouse: vi.fn((id: string) =>
        guardedNavigate(() => committed(id)),
      ),
    });
    state.workspace = workspace;
    function UnsavedDraft() {
      useDraftGuard(true, () => undefined);
      return null;
    }
    renderWithIntl(
      <NavigationGuardProvider>
        <TooltipProvider>
          <SidebarProvider defaultOpen>
            <UnsavedDraft />
            <WorkspaceContextBar />
          </SidebarProvider>
        </TooltipProvider>
      </NavigationGuardProvider>,
      { locale: "en" },
    );
    const user = userEvent.setup();
    const choose = async () => {
      await user.click(
        screen.getByRole("combobox", { name: "Current warehouse" }),
      );
      await user.click(screen.getByRole("option", { name: /TG-B/ }));
    };
    await choose();
    expect(
      screen.getByRole("dialog", { name: "Discard changes?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(committed).not.toHaveBeenCalled();
    await choose();
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    });
    expect(committed).toHaveBeenCalledExactlyOnceWith("wh-2");
    vi.mocked(window.history.back).mockRestore();
  });

  it("opens and changes the warehouse from the collapsed rail directly", async () => {
    const user = userEvent.setup();
    render({ collapsed: true });
    const rail = screen.getByRole("combobox", {
      name: "Current warehouse: TG-OPT · Top Gold Optimized Warehouse",
    });
    rail.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("sidebar-state")).toHaveTextContent("collapsed");
    await user.click(
      await screen.findByRole("option", { name: "TG-B · Second" }),
    );
    expect(state.workspace.selectWarehouse).toHaveBeenCalledWith("wh-2");
    expect(rail).toHaveFocus();
  });

  it("shows the full selection as a title on the compact selector", () => {
    render();
    expect(screen.getByTestId("sidebar-warehouse")).toHaveAttribute(
      "title",
      "TG-OPT · Top Gold Optimized Warehouse",
    );
  });
});

/** Mirrors the shell: the rail when collapsed, the compact identity otherwise. */
function ResponsiveBar() {
  const collapsed = useSidebar().state === "collapsed";
  return <WorkspaceContextBar collapsed={collapsed} />;
}

describe("WorkspaceContextBar rail expansion", () => {
  const render = () =>
    renderWithIntl(
      <TooltipProvider>
        <SidebarProvider defaultOpen={false}>
          <ResponsiveBar />
        </SidebarProvider>
      </TooltipProvider>,
      { locale: "en" },
    );

  it("closes the rail picker and restores focus without expanding the sidebar", async () => {
    const user = userEvent.setup();
    render();
    const rail = screen.getByTestId("sidebar-warehouse-rail");
    rail.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("listbox")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(rail).toHaveFocus();
    expect(screen.queryByTestId("warehouse-select")).toBeNull();
  });

  it("focuses the unavailable explanation when storage access is missing", () => {
    state.workspace = ready({ selectable: false, organization: undefined });
    render();
    fireEvent.click(screen.getByTestId("sidebar-warehouse-rail"));
    expect(
      screen.getByRole("region", { name: "Current warehouse" }),
    ).toHaveFocus();
  });
});
