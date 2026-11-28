import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { api } from "../../../convex/_generated/api";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { staticDestination } from "@/lib/navigation";
import { QUICK_MENU_COMMAND_EVENT } from "@/features/dashboard/quickMenuCommands";
import {
  readQuickMenuCommand,
  storeQuickMenuCommand,
} from "@/features/dashboard/quickMenuStore";
import { MAX_QUICK_MENU_VERSION } from "../../../convex/model/home/quickMenu";

const state = vi.hoisted(() => ({
  current: undefined as unknown,
  mutation: vi.fn(),
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: true, userId: "user-a", orgId: "org-a" }),
}));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery_experimental: ({ args }: { args: unknown }) =>
    args === "skip" ? { status: "pending" } : state.current,
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/dashboard",
  Link: ({
    prefetch: _prefetch,
    onNavigate: _onNavigate,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean; onNavigate?: unknown }) => (
    <a {...props} />
  ),
}));
vi.mock("@/components/shell/search/GlobalSearchProvider", () => ({
  useGrantedPermissions: () => ["masterData.warehouse.read"],
}));
vi.mock("@/components/shell/NavigationPendingIndicator", () => ({
  NavigationPendingIndicator: () => null,
}));
vi.mock("@/components/shell/useVisibleNavigation", () => ({
  useVisibleNavigation: () => ({
    settled: true,
    sections: [
      {
        labelKey: "sectionPlanner",
        items: (
          [
            "planner.finishedGoods",
            "planner.customers",
            "planner.storageLayouts",
          ] as const
        ).map((key) => ({
          href: staticDestination(key).href,
          labelKey: staticDestination(key).labelKey,
          permissionCodes: [],
        })),
      },
    ],
  }),
}));

import { SidebarNavigation } from "./SidebarNavigation";

const clerkScope = { clerkOrgId: "org-a", clerkUserId: "user-a" };
const actorUserId = "actor-a";
function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    status: "success",
    data: {
      ok: true,
      requestId: "read",
      value: {
        clerkScope,
        actorUserId,
        version: 3,
        maxVersion: MAX_QUICK_MENU_VERSION,
        customized: true,
        // Buildings is listed by the menu but not pinnable under live grants.
        availableKeys: ["planner.finishedGoods", "planner.customers"],
        pinnedKeys: ["planner.finishedGoods"],
        ...overrides,
      },
    },
  };
}

function renderMenu(collapsed = false) {
  return renderWithIntl(
    <TooltipProvider>
      <SidebarProvider>
        <SidebarNavigation id="primary-navigation" collapsed={collapsed} />
      </SidebarProvider>
    </TooltipProvider>,
    { locale: "en" },
  );
}

const pinButton = (label: string) =>
  screen.getByRole("button", { name: `Pin ${label} to Home` });

beforeEach(() => {
  localStorage.clear();
  state.mutation.mockReset();
  registerTestMutation(api.workspace.quickMenus.save, state.mutation);
  state.current = snapshot();
});

describe("direct Home pinning from the menu", () => {
  it("pins a permitted destination from its row through Home's stored save command", async () => {
    let settle!: (value: unknown) => void;
    state.mutation.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderMenu();
    expect(pinButton("Finished goods")).toHaveAttribute("aria-pressed", "true");
    expect(pinButton("Customers")).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.queryByRole("button", { name: /Pin Buildings/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(pinButton("Customers"));
    const sent = state.mutation.mock.calls[0]![0];
    expect(sent).toMatchObject({
      expectedClerkScope: clerkScope,
      expectedActorUserId: actorUserId,
      expectedVersion: 3,
      pinnedKeys: ["planner.finishedGoods", "planner.customers"],
    });
    // The command is recorded before the answer, as Home's own save does.
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toEqual(sent);
    expect(pinButton("Finished goods")).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await act(async () =>
      settle({
        ok: true,
        requestId: "save",
        value: {
          ok: true,
          replayed: false,
          documentId: "doc",
          version: 4,
          pinnedKeys: sent.pinnedKeys,
        },
      }),
    );
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
    expect(
      await screen.findByText("Pinned Customers to Home."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-pin-notice")).not.toBeInTheDocument();
  });

  it("unpins directly and keeps unavailable saved pins out of the command", async () => {
    state.current = snapshot({
      pinnedKeys: [
        "planner.storageLayouts",
        "planner.finishedGoods",
        "planner.customers",
      ],
    });
    state.mutation.mockResolvedValue({
      ok: true,
      requestId: "save",
      value: {
        ok: true,
        replayed: false,
        documentId: "doc",
        version: 4,
        pinnedKeys: ["planner.customers"],
      },
    });
    renderMenu();
    fireEvent.click(pinButton("Finished goods"));
    expect(state.mutation.mock.calls[0]![0].pinnedKeys).toEqual([
      "planner.customers",
    ]);
    expect(
      await screen.findByText("Removed Finished goods from Home."),
    ).toBeInTheDocument();
  });

  it("leaves an unconfirmed direct pin for Home's receipt check", async () => {
    state.mutation.mockRejectedValue(new Error("Connection lost"));
    const homeSync = vi.fn();
    window.addEventListener(QUICK_MENU_COMMAND_EVENT, homeSync);
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    expect(
      await screen.findByText(
        "An earlier Home shortcut change needs checking first.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Open Home" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    const retained = readQuickMenuCommand(clerkScope, actorUserId);
    expect(retained?.pinnedKeys).toEqual([
      "planner.finishedGoods",
      "planner.customers",
    ]);
    expect(homeSync).toHaveBeenCalled();
    window.removeEventListener(QUICK_MENU_COMMAND_EVENT, homeSync);

    // No second command while the first is unresolved.
    fireEvent.click(pinButton("Finished goods"));
    expect(state.mutation).toHaveBeenCalledOnce();
  });

  it("never sends while an earlier stored save is unresolved", () => {
    const earlier = {
      requestId: "earlier-request",
      expectedClerkScope: clerkScope,
      expectedActorUserId: actorUserId,
      expectedVersion: 3,
      pinnedKeys: ["planner.customers" as const],
    };
    storeQuickMenuCommand(earlier);
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    expect(state.mutation).not.toHaveBeenCalled();
    expect(screen.getByTestId("sidebar-pin-notice")).toHaveTextContent(
      "An earlier Home shortcut change needs checking first.",
    );
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toEqual(earlier);
  });

  it.each([
    ["VERSION_STALE", "Home shortcuts changed elsewhere. Try Customers again."],
    ["PIN_NOT_AVAILABLE", "Couldn’t update Home for Customers. Try again."],
  ])("releases a %s refusal and offers a retry", async (code, message) => {
    state.mutation.mockResolvedValue({
      ok: true,
      requestId: "save",
      value: { ok: false, code },
    });
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    expect(await screen.findByText(message)).toBeVisible();
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
    await waitFor(() =>
      expect(pinButton("Customers")).not.toHaveAttribute("aria-disabled"),
    );
  });

  it("offers no pins on the icon rail, when Home pins can't load, or at the save limit", () => {
    const view = renderMenu(true);
    expect(screen.queryByRole("button", { name: /to Home$/ })).toBeNull();
    view.unmount();

    state.current = { status: "error", error: new Error("denied") };
    const failed = renderMenu();
    expect(screen.queryByRole("button", { name: /to Home$/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Customers" })).toBeVisible();
    failed.unmount();

    state.current = snapshot({ version: MAX_QUICK_MENU_VERSION });
    renderMenu();
    expect(screen.queryByRole("button", { name: /to Home$/ })).toBeNull();
  });
});
