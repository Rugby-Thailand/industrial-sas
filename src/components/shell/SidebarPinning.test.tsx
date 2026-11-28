import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";

import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { staticDestination } from "@/lib/navigation";
import {
  QUICK_MENU_COMMAND_EVENT,
  quickMenuSaveRef,
} from "@/features/dashboard/quickMenuCommands";
import {
  readQuickMenuCommand,
  storeQuickMenuCommand,
} from "@/features/dashboard/quickMenuStore";
import {
  MAX_QUICK_MENU_VERSION,
  QUICK_MENU_CATALOG_VERSION,
} from "../../../convex/model/home/quickMenu";

const state = vi.hoisted(() => ({
  current: undefined as unknown,
  queryArgs: [] as unknown[],
  mutation: vi.fn(),
  orgId: "org-a",
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: true, userId: "user-a", orgId: state.orgId }),
}));
vi.mock("convex/react", async () => {
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  return {
    useMutation: getTestMutation,
    useQuery_experimental: ({ args }: { args: unknown }) => {
      state.queryArgs.push(args);
      return args === "skip" ? { status: "pending" } : state.current;
    },
  };
});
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

import { SidebarNavigation, SidebarPinFeedback } from "./SidebarNavigation";
import { PinUndoBar } from "./PinUndo";
import {
  PIN_UNDO_WINDOW_MS,
  QuickMenuPinningProvider,
} from "@/features/dashboard/useQuickMenuPinning";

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

function Shell({
  collapsed = false,
  menu = true,
}: {
  readonly collapsed?: boolean;
  readonly menu?: boolean;
}) {
  return (
    <TooltipProvider>
      <QuickMenuPinningProvider enabled>
        <SidebarProvider>
          {menu ? (
            <div data-slot="sidebar">
              <SidebarPinFeedback collapsed={collapsed} />
              <SidebarNavigation
                id="primary-navigation"
                collapsed={collapsed}
              />
            </div>
          ) : null}
          <PinUndoBar />
        </SidebarProvider>
      </QuickMenuPinningProvider>
    </TooltipProvider>
  );
}

function renderMenu(collapsed = false, locale: "en" | "th" = "en") {
  return renderWithIntl(<Shell collapsed={collapsed} />, {
    locale,
    preserveProviders: true,
  });
}

type Command = {
  requestId: string;
  expectedVersion: number;
  pinnedKeys: string[];
};
/**
 * A synthetic server for the save contract: versioned writes, VERSION_STALE
 * for an outdated expectation, and an exact replay for a repeated request.
 */
function serve() {
  const receipts = new Map<string, unknown>();
  state.mutation.mockImplementation(async (command: Command) => {
    const replay = receipts.get(command.requestId);
    if (replay) return replay;
    const now = (state.current as ReturnType<typeof snapshot>).data.value;
    if (command.expectedVersion !== now.version)
      return {
        ok: true,
        requestId: "save",
        value: {
          ok: false,
          code: "VERSION_STALE",
          currentVersion: now.version,
        },
      };
    state.current = snapshot({
      version: now.version + 1,
      pinnedKeys: command.pinnedKeys,
    });
    const result = {
      ok: true,
      requestId: "save",
      value: {
        ok: true,
        replayed: false,
        documentId: "doc",
        version: now.version + 1,
        pinnedKeys: command.pinnedKeys,
      },
    };
    receipts.set(command.requestId, {
      ...result,
      value: { ...result.value, replayed: true },
    });
    return result;
  });
}
const sentAt = (index: number) =>
  state.mutation.mock.calls[index]![0] as Command;
const undoButton = () =>
  within(screen.getByTestId("pin-undo")).getByRole("button");

const pinButton = (label: string) =>
  screen.getByRole("button", { name: `Pin ${label} to Home` });

beforeEach(() => {
  vi.useRealTimers();
  state.orgId = "org-a";
  state.queryArgs = [];
  localStorage.clear();
  state.mutation.mockReset();
  registerTestMutation(quickMenuSaveRef, state.mutation);
  state.current = snapshot();
});

describe("direct Home pinning from the menu", () => {
  it("requests and saves pins using the current quick-menu catalog version", () => {
    state.mutation.mockResolvedValue({
      ok: true,
      requestId: "save",
      value: {
        ok: true,
        replayed: false,
        documentId: "doc",
        version: 4,
        pinnedKeys: ["planner.finishedGoods", "planner.customers"],
      },
    });
    renderMenu();
    expect(state.queryArgs.at(-1)).toEqual({
      expectedClerkScope: clerkScope,
      catalog: QUICK_MENU_CATALOG_VERSION,
    });
    fireEvent.click(pinButton("Customers"));
    expect(state.mutation.mock.calls[0]![0]).toMatchObject({
      catalog: QUICK_MENU_CATALOG_VERSION,
      pinnedKeys: ["planner.finishedGoods", "planner.customers"],
    });
  });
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
    expect(await screen.findByTestId("pin-undo")).toHaveTextContent(
      "Pinned Customers to Home.",
    );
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
    expect(await screen.findByTestId("pin-undo")).toHaveTextContent(
      "Removed Finished goods from Home.",
    );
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

describe("timed Undo for a direct pin change", () => {
  it("undoes at the committed version, restores the exact pins, and can undo again", async () => {
    serve();
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    expect(screen.getByTestId("pin-undo-announcement")).toHaveTextContent(
      "Pinned Customers to Home.",
    );
    const button = undoButton();
    expect(button).toHaveTextContent("Undo");
    expect(button).toHaveAccessibleDescription("Pinned Customers to Home.");
    button.focus();

    fireEvent.click(button);
    expect(sentAt(1)).toMatchObject({
      expectedVersion: 4,
      pinnedKeys: ["planner.finishedGoods"],
    });
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toEqual(sentAt(1));
    await waitFor(() =>
      expect(screen.getByTestId("pin-undo")).toHaveTextContent(
        "Removed Customers from Home.",
      ),
    );
    expect(pinButton("Customers")).toHaveAttribute("aria-pressed", "false");
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
    // One button through every phase: focus never falls to the page.
    expect(undoButton()).toBe(button);
    expect(button).toHaveFocus();

    // The undo is itself a change, and can be undone the same way.
    fireEvent.click(button);
    expect(sentAt(2)).toMatchObject({
      expectedVersion: 5,
      pinnedKeys: ["planner.finishedGoods", "planner.customers"],
    });
    await waitFor(() =>
      expect(screen.getByTestId("pin-undo")).toHaveTextContent(
        "Pinned Customers to Home.",
      ),
    );
    expect(state.mutation).toHaveBeenCalledTimes(3);
  });

  it("keeps the last committed Undo when a subsequent pin change is refused", async () => {
    serve();
    renderMenu();
    const announcement = screen.getByTestId("pin-undo-announcement");
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    expect(announcement).toHaveTextContent("Pinned Customers to Home.");

    state.mutation.mockResolvedValueOnce({
      ok: true,
      requestId: "save",
      value: { ok: false, code: "PIN_NOT_AVAILABLE" },
    });
    fireEvent.click(pinButton("Finished goods"));
    expect(undoButton()).toHaveAttribute("aria-disabled", "true");
    await screen.findByTestId("sidebar-pin-notice");
    expect(undoButton()).not.toHaveAttribute("aria-disabled");
    expect(screen.getByTestId("pin-undo-announcement")).toBe(announcement);

    fireEvent.click(undoButton());
    await waitFor(() =>
      expect(screen.getByTestId("pin-undo")).toHaveTextContent(
        "Removed Customers from Home.",
      ),
    );
    expect(sentAt(2).pinnedKeys).toEqual(["planner.finishedGoods"]);
  });

  it("refuses Undo after an intervening edit and never overwrites it", async () => {
    serve();
    const view = renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    // Another tab or Home saved meanwhile: the read moves past version 4.
    state.current = snapshot({
      version: 5,
      pinnedKeys: ["planner.customers"],
    });
    view.rerender(<Shell />);
    expect(screen.getByTestId("pin-undo")).toHaveTextContent(
      "Home shortcuts changed since, so nothing was undone.",
    );
    fireEvent.click(undoButton());
    expect(undoButton).toThrow();
    expect(state.mutation).toHaveBeenCalledOnce();
  });

  it("accepts the server's refusal when the intervening edit is not yet in this tab's read", async () => {
    serve();
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    // The server moved on, but this tab's read still shows version 4.
    const read = state.current;
    state.mutation.mockResolvedValueOnce({
      ok: true,
      requestId: "save",
      value: { ok: false, code: "VERSION_STALE", currentVersion: 5 },
    });
    fireEvent.click(undoButton());
    await waitFor(() =>
      expect(screen.getByTestId("pin-undo")).toHaveTextContent(
        "Home shortcuts changed since, so nothing was undone.",
      ),
    );
    expect(state.current).toBe(read);
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
  });

  it("keeps a lost undo's exact command and Retry undo replays it", async () => {
    serve();
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    // The server commits the undo, but its answer never arrives.
    const commit = state.mutation.getMockImplementation()!;
    state.mutation.mockImplementationOnce(async (command: Command) => {
      await commit(command);
      throw new Error("Connection lost");
    });
    fireEvent.click(undoButton());
    await waitFor(() =>
      expect(screen.getByTestId("pin-undo")).toHaveTextContent(
        "The undo couldn’t be confirmed.",
      ),
    );
    const kept = readQuickMenuCommand(clerkScope, actorUserId);
    expect(kept).toEqual(sentAt(1));
    expect(undoButton()).toHaveTextContent("Retry undo");

    fireEvent.click(undoButton());
    // The very same request: the server answers it as a replay.
    expect(sentAt(2)).toEqual(sentAt(1));
    await waitFor(() =>
      expect(screen.getByTestId("pin-undo")).toHaveTextContent(
        "Removed Customers from Home.",
      ),
    );
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();

    // The live read already shows the undone pins. Undo again must target
    // the prior committed state, never use that latest read as its baseline.
    fireEvent.click(undoButton());
    expect(sentAt(3)).toMatchObject({
      expectedVersion: 5,
      pinnedKeys: ["planner.finishedGoods", "planner.customers"],
    });
    await waitFor(() =>
      expect(screen.getByTestId("pin-undo")).toHaveTextContent(
        "Pinned Customers to Home.",
      ),
    );
  });

  it("refuses Undo when a grant change hides one of the pins it would restore", async () => {
    serve();
    const view = renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    state.current = snapshot({
      version: 4,
      availableKeys: ["planner.customers"],
      pinnedKeys: ["planner.customers"],
    });
    view.rerender(<Shell />);

    fireEvent.click(undoButton());
    expect(screen.getByTestId("pin-undo")).toHaveTextContent(
      "Couldn’t undo this change.",
    );
    expect(state.mutation).toHaveBeenCalledOnce();
    undoButton().focus();
    fireEvent.click(undoButton());
    expect(pinButton("Customers")).toHaveFocus();
  });

  it("keeps exact Undo recovery at the version cap without offering a fresh write", async () => {
    serve();
    state.current = snapshot({ version: MAX_QUICK_MENU_VERSION - 2 });
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    expect(screen.queryByRole("button", { name: /to Home$/ })).toBeNull();

    const commit = state.mutation.getMockImplementation()!;
    state.mutation.mockImplementationOnce(async (command: Command) => {
      await commit(command);
      throw new Error("Connection lost");
    });
    fireEvent.click(undoButton());
    await waitFor(() => expect(undoButton()).toHaveTextContent("Retry undo"));
    expect(sentAt(1).expectedVersion).toBe(MAX_QUICK_MENU_VERSION - 1);
    fireEvent.click(undoButton());
    expect(sentAt(2)).toEqual(sentAt(1));
    await waitFor(() => expect(undoButton()).toHaveTextContent("Dismiss"));
    expect(screen.getByTestId("pin-undo")).toHaveTextContent(
      "Home shortcuts were saved. This version cannot be changed again.",
    );
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
  });

  it("expires after its window, but not while its button has focus", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    serve();
    renderMenu();
    fireEvent.click(pinButton("Customers"));
    await act(async () => {});
    expect(screen.getByTestId("pin-undo")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(PIN_UNDO_WINDOW_MS - 1));
    expect(screen.getByTestId("pin-undo")).toBeInTheDocument();
    undoButton().focus();
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.getByTestId("pin-undo")).toBeInTheDocument();
    pinButton("Finished goods").focus();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.queryByTestId("pin-undo")).toBeNull();
    expect(state.mutation).toHaveBeenCalledOnce();
  });

  it("moves to the shell bar when the menu closes, even while the undo is pending", async () => {
    serve();
    const view = renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    let release!: () => void;
    const commit = state.mutation.getMockImplementation()!;
    state.mutation.mockImplementationOnce(async (command: Command) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return commit(command);
    });
    fireEvent.click(undoButton());
    expect(screen.getByTestId("pin-undo")).toHaveTextContent("Undoing…");
    // The phone drawer closes (native Back) while the undo is in flight.
    view.rerender(<Shell menu={false} />);
    expect(screen.getByTestId("pin-undo-bar")).toHaveTextContent("Undoing…");
    await act(async () => release());
    expect(screen.getByTestId("pin-undo-bar")).toHaveTextContent(
      "Removed Customers from Home.",
    );
  });

  it("belongs to its organization and member", async () => {
    serve();
    const view = renderMenu();
    fireEvent.click(pinButton("Customers"));
    await screen.findByTestId("pin-undo");
    state.orgId = "org-b";
    state.current = snapshot({
      clerkScope: { clerkOrgId: "org-b", clerkUserId: "user-a" },
    });
    view.rerender(<Shell />);
    expect(screen.queryByTestId("pin-undo")).toBeNull();
    expect(screen.queryByTestId("pin-undo-bar")).toBeNull();
  });

  it("speaks Thai", async () => {
    serve();
    renderMenu(false, "th");
    fireEvent.click(
      screen.getByRole("button", { name: "ปักหมุด ลูกค้า ไว้ที่หน้าแรก" }),
    );
    const undo = await screen.findByTestId("pin-undo");
    expect(undo).toHaveTextContent("ปักหมุด ลูกค้า ไว้ที่หน้าแรกแล้ว");
    expect(within(undo).getByRole("button")).toHaveTextContent("เลิกทำ");
  });
});
