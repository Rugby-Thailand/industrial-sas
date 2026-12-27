import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { api } from "../../../convex/_generated/api";
import {
  MAX_QUICK_MENU_VERSION,
  quickMenuReadArgs,
  ZERO_UNREAD_COUNTS,
  type QuickMenuClerkScope,
} from "../../../convex/model/home/quickMenu";
import type { QuickMenuSnapshot } from "./DashboardLiveContent";
import { DashboardScreen } from "./DashboardScreen";
import {
  inspectQuickMenuCommand,
  storeQuickMenuCommand,
} from "./quickMenuStore";

const readQuickMenuCommand = (scope: QuickMenuClerkScope, actor: string) => {
  const state = inspectQuickMenuCommand(scope, actor);
  return state.status === "command" ? state.command : null;
};

const mocks = vi.hoisted(() => ({
  activeOrg: "org-a",
  clerkLoaded: true,
  convexAuthLoading: false,
  hrAccess: false,
  recent: [] as string[],
  current: undefined as unknown,
  unread: undefined as unknown,
  calls: [] as { name: string; args: unknown }[],
  openMenus: vi.fn(),
  sheetsOff: false,
  save: vi.fn(),
  verify: vi.fn(),
  auth: vi.fn(),
  replace: vi.fn(),
  connection: undefined as
    ((state: { isWebSocketConnected: boolean }) => void) | undefined,
}));

vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () =>
    mocks.hrAccess
      ? {
          status: "READY",
          permissions: ["hr.self.access"],
          employee: { id: "employee-a" },
        }
      : { status: "UNAVAILABLE", permissions: [] },
}));

vi.mock("@/hooks/useSheetsOff", () => ({
  useSheetsOff: () => mocks.sheetsOff,
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () =>
    mocks.clerkLoaded
      ? { isLoaded: true, userId: "user-a", orgId: mocks.activeOrg }
      : { isLoaded: false, userId: undefined, orgId: undefined },
}));

vi.mock("convex/react", () => {
  const client = {
    query: mocks.verify,
    connectionState: () => ({ isWebSocketConnected: true }),
    subscribeToConnectionState: (
      listener: (state: { isWebSocketConnected: boolean }) => void,
    ) => {
      mocks.connection = listener;
      return () => undefined;
    },
  };
  return {
    useConvexAuth: () => {
      mocks.auth();
      return mocks.convexAuthLoading
        ? { isAuthenticated: false, isLoading: true }
        : { isAuthenticated: true, isLoading: false };
    },
    useConvex: () => client,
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
      mocks.calls.push({ name, args });
      return name === "workspace/quickMenus:current"
        ? mocks.current
        : mocks.unread;
    },
  };
});

vi.mock("@/components/shell/search/recent", () => ({
  useRecentDestinations: () => mocks.recent,
}));

vi.mock("@/components/shell/useOpenAllMenus", () => ({
  useOpenAllMenus: () => mocks.openMenus,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({
    back: () => window.history.back(),
    replace: mocks.replace,
  }),
}));

const HOME = "/en/dashboard?return=%20&tag=one&tag=two#home";
const ORIGIN = "/en/hr/today?date=2026-11-22#clock";
const clerkScope = { clerkOrgId: "org-a", clerkUserId: "user-a" };
const actorUserId = "actor-a";
const snapshot = {
  clerkScope,
  actorUserId,
  version: 2,
  maxVersion: MAX_QUICK_MENU_VERSION,
  customized: true,
  availableKeys: [
    "planner.finishedGoods",
    "hr.announcements",
    "hr.notifications",
  ],
  pinnedKeys: ["planner.finishedGoods", "hr.announcements", "hr.notifications"],
};
const current = (value = snapshot) => ({
  status: "success",
  data: { ok: true, value },
});
const unread = (count: number, total = count, scope = clerkScope) => ({
  status: "success",
  data: {
    ok: true,
    value: {
      clerkScope: scope,
      linked: true,
      counts: { ...ZERO_UNREAD_COUNTS, ANNOUNCEMENT_PUBLISHED: count },
      total,
    },
  },
});
const command = {
  requestId: "existing-command",
  expectedClerkScope: clerkScope,
  expectedActorUserId: actorUserId,
  expectedVersion: 2,
  pinnedKeys: ["hr.announcements"],
} as const;
const location = () =>
  window.location.pathname + window.location.search + window.location.hash;
const ui = () => (
  <NavigationGuardProvider>
    <DashboardScreen />
  </NavigationGuardProvider>
);
const renderHome = () =>
  renderWithIntl(ui(), {
    locale: "en",
    environment: configuredEnvironment,
    workspace: false,
    preserveProviders: true,
  });

let stop: (() => void) | undefined;
function startAtHome(origin?: string) {
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin ?? HOME);
  stop = trackAppHistory();
  if (origin) window.history.pushState({}, "", HOME);
}
function openEditor() {
  fireEvent.click(screen.getByRole("button", { name: "Customize" }));
  return screen.findByRole("dialog", { name: "Customize quick menu" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activeOrg = "org-a";
  mocks.clerkLoaded = true;
  mocks.convexAuthLoading = false;
  mocks.hrAccess = false;
  mocks.sheetsOff = false;
  mocks.recent = [];
  mocks.current = current();
  mocks.unread = unread(1, 100);
  mocks.calls = [];
  mocks.save.mockReset();
  registerTestMutation(api.workspace.quickMenus.save, mocks.save);
  mocks.verify.mockReset();
  localStorage.clear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  cleanup();
  stop?.();
  stop = undefined;
  vi.unstubAllGlobals();
});

describe("Dashboard quick menus", () => {
  it("shows setup without starting Convex when the environment is unconfigured", () => {
    startAtHome();
    renderWithIntl(<DashboardScreen />, { locale: "en" });
    expect(screen.getByRole("heading", { name: "Home" })).toBeVisible();
    expect(screen.getByText("Home needs a connected workspace.")).toBeVisible();
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Back" }),
    ).not.toBeInTheDocument();
  });

  it("shows only permitted tiles with reactive accessible unread badges", () => {
    startAtHome();
    mocks.current = current({
      ...snapshot,
      pinnedKeys: [...snapshot.pinnedKeys, "hr.payslips"],
    });
    const view = renderHome();
    expect(
      screen.getByRole("link", {
        name: "Announcements, 1 unread notification",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Notifications, More than 99 unread notifications",
      }),
    ).toHaveTextContent("99+");
    expect(
      screen.queryByRole("link", { name: /payslips/i }),
    ).not.toBeInTheDocument();
    mocks.unread = unread(0);
    view.rerender(ui());
    expect(
      screen.getByRole("link", { name: "Announcements" }),
    ).toHaveTextContent(/^Announcements$/);
    fireEvent.click(screen.getByRole("button", { name: "All menus" }));
    expect(mocks.openMenus).toHaveBeenCalledOnce();
  });

  it("reads with the sidebar's and preload's arguments until a real retry", () => {
    startAtHome();
    mocks.hrAccess = true;
    const reads = (name: string) =>
      mocks.calls
        .filter((call) => call.name === name)
        .map((call) => JSON.stringify(call.args));
    const shared = JSON.stringify(quickMenuReadArgs(clerkScope));
    const unreadShared = JSON.stringify({
      expectedClerkScope: { clerkUserId: "user-a", clerkOrgId: "org-a" },
    });
    const view = renderHome();
    view.unmount();
    // A remount and a reconnect while the reads are healthy keep them shared.
    const again = renderHome();
    act(() => {
      mocks.connection?.({ isWebSocketConnected: false });
      mocks.connection?.({ isWebSocketConnected: true });
    });
    again.rerender(ui());
    expect(new Set(reads("workspace/quickMenus:current"))).toEqual(
      new Set([shared]),
    );
    expect(new Set(reads("hr/notifications:unreadSummary"))).toEqual(
      new Set([unreadShared]),
    );
    // A reconnect after a failed read retries it.
    mocks.current = { status: "error", error: new Error("Read failed") };
    again.rerender(ui());
    act(() => {
      mocks.connection?.({ isWebSocketConnected: false });
      mocks.connection?.({ isWebSocketConnected: true });
    });
    expect(mocks.calls.at(-2)?.args).toMatchObject({
      readRetryAttempt: expect.any(Number),
    });
  });

  it("retries failed unread counts and distinguishes loading from a successful zero", () => {
    startAtHome();
    mocks.unread = { status: "pending" };
    const view = renderHome();
    expect(screen.getByText("Loading unread counts…")).toBeVisible();
    expect(screen.getByRole("link", { name: "Announcements" })).toBeVisible();
    mocks.unread = { status: "error", error: new Error("Summary unavailable") };
    view.rerender(ui());
    expect(screen.getByText("Unread counts couldn’t load.")).toBeVisible();
    const failedArgs = mocks.calls.at(-1)?.args;
    fireEvent.click(
      screen.getByRole("button", { name: "Retry unread counts" }),
    );
    expect(mocks.calls.at(-1)?.args).not.toEqual(failedArgs);
    mocks.unread = unread(0);
    view.rerender(ui());
    expect(
      screen.getByRole("link", { name: "Announcements" }),
    ).toHaveTextContent(/^Announcements$/);
    expect(
      screen.queryByText("Loading unread counts…"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Unread counts couldn’t load."),
    ).not.toBeInTheDocument();
  });

  it("explicit Cancel consumes Customize before Back restores the exact origin", async () => {
    startAtHome(ORIGIN);
    renderHome();
    const editor = await openEditor();
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(location()).toBe(HOME));
    expect(
      screen.queryByRole("dialog", { name: "Customize quick menu" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(location()).toBe(ORIGIN));
  });

  it("native Back and Forward restore the clean Customize entry in the same visit", async () => {
    startAtHome(ORIGIN);
    renderHome();
    await openEditor();
    act(() => window.history.back());
    await waitFor(() => expect(location()).toBe(HOME));
    expect(
      screen.queryByRole("dialog", { name: "Customize quick menu" }),
    ).not.toBeInTheDocument();
    act(() => window.history.forward());
    expect(
      await screen.findByRole("dialog", { name: "Customize quick menu" }),
    ).toBeVisible();
  });

  it("remount removes an orphaned Customize entry while preserving the base URL", async () => {
    startAtHome(ORIGIN);
    const first = renderHome();
    await openEditor();
    first.unmount();
    renderHome();
    await waitFor(() => expect(location()).toBe(HOME));
    expect(
      screen.queryByRole("dialog", { name: "Customize quick menu" }),
    ).not.toBeInTheDocument();
    act(() => window.history.back());
    await waitFor(() => expect(location()).toBe(ORIGIN));
  });

  it("protects dirty Customize on native Back and closes on explicit discard", async () => {
    startAtHome(ORIGIN);
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Move Announcements up" }),
    );
    expect(
      within(editor).getByRole("button", { name: "Move Announcements down" }),
    ).toHaveFocus();
    act(() => window.history.back());
    const discard = await screen.findByRole("button", {
      name: "Discard changes",
    });
    fireEvent.click(discard);
    await waitFor(() => expect(location()).toBe(HOME));
    expect(
      screen.queryByRole("dialog", { name: "Customize quick menu" }),
    ).not.toBeInTheDocument();
    act(() => window.history.back());
    await waitFor(() => expect(location()).toBe(ORIGIN));
  });

  it("explains why a stale draft cannot be saved in the leave prompt", async () => {
    startAtHome();
    const view = renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    );
    mocks.current = current({ ...snapshot, version: snapshot.version + 1 });
    view.rerender(ui());
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    const prompt = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    expect(
      within(prompt).getByText(/Quick menus changed while you were editing/),
    ).toBeVisible();
    expect(
      within(prompt).queryByRole("button", { name: "Save and continue" }),
    ).toBeNull();
    fireEvent.click(
      within(prompt).getByRole("button", { name: "Keep editing" }),
    );
    expect(
      within(editor).getByRole("button", { name: "Pin Announcements" }),
    ).toBeVisible();
  });

  it("saves edits from the leave prompt and consumes Customize before the next Back", async () => {
    startAtHome(ORIGIN);
    mocks.save.mockResolvedValue({ ok: true, value: { ok: true, version: 3 } });
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    );
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Save and continue" }),
    );
    await waitFor(() => expect(location()).toBe(HOME));
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        expectedVersion: 2,
        pinnedKeys: ["planner.finishedGoods", "hr.notifications"],
      }),
    );
    act(() => window.history.back());
    await waitFor(() => expect(location()).toBe(ORIGIN));
  });

  it("keeps a verified personal work queue available when the pins read fails", () => {
    startAtHome();
    mocks.hrAccess = true;
    mocks.current = { status: "error", error: new Error("Pins read failed") };
    renderHome();
    expect(screen.getByRole("heading", { name: "Work queue" })).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Unread notifications 99+" }),
    ).toBeVisible();
    expect(screen.getByText("Couldn’t load quick menus.")).toBeVisible();
  });

  it("hides recent destinations when the quick-menu scope is stale", () => {
    startAtHome();
    mocks.recent = ["hr.announcements"];
    mocks.current = current({
      ...snapshot,
      pinnedKeys: ["planner.finishedGoods", "hr.notifications"],
    });
    const view = renderHome();
    expect(
      screen.getByRole("heading", { name: "Recently opened from search" }),
    ).toBeVisible();
    mocks.activeOrg = "org-b";
    view.rerender(ui());
    expect(
      screen.queryByRole("heading", { name: "Recently opened from search" }),
    ).toBeNull();
  });

  it("hides the Home work queue while the quick-menu scope is stale", () => {
    startAtHome();
    const view = renderHome();
    expect(screen.getByRole("heading", { name: "Work queue" })).toBeVisible();
    mocks.activeOrg = "org-b";
    view.rerender(ui());
    expect(screen.queryByRole("heading", { name: "Work queue" })).toBeNull();
  });

  it("preserves the editor draft on read retry and retires it on access loss", async () => {
    startAtHome(ORIGIN);
    const view = renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    );
    mocks.current = { status: "error", error: new Error("Read failed") };
    view.rerender(ui());
    const failedRead = mocks.calls.at(-1)?.args;
    fireEvent.click(within(editor).getByRole("button", { name: "Retry" }));
    expect(mocks.calls.at(-1)?.args).not.toEqual(failedRead);
    expect(mocks.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "workspace/quickMenus:current",
          args: expect.objectContaining({
            readRetryAttempt: expect.any(Number),
          }),
        }),
      ]),
    );
    mocks.current = current();
    view.rerender(ui());
    expect(
      within(editor).getByRole("button", { name: "Pin Announcements" }),
    ).toBeEnabled();
    mocks.current = { status: "success", data: { ok: false } };
    view.rerender(ui());
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Customize quick menu" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(location()).toBe(HOME));
  });

  it("retires a revoked Customize entry without popping a newer foreground", async () => {
    startAtHome(ORIGIN);
    const page = (searchOpen: boolean) => (
      <NavigationGuardProvider>
        <DashboardScreen />
        {searchOpen && (
          <Dialog defaultOpen>
            <DialogContent>
              <DialogTitle>Search</DialogTitle>
              <DialogDescription>Search the workspace</DialogDescription>
            </DialogContent>
          </Dialog>
        )}
      </NavigationGuardProvider>
    );
    const view = renderWithIntl(page(false), {
      locale: "en",
      environment: configuredEnvironment,
      workspace: false,
      preserveProviders: true,
    });
    await openEditor();
    view.rerender(page(true));
    expect(screen.getByRole("dialog", { name: "Search" })).toBeVisible();
    const searchUrl = location();
    mocks.current = { status: "success", data: { ok: false } };
    view.rerender(page(true));
    expect(screen.getByRole("dialog", { name: "Search" })).toBeVisible();
    expect(location()).toBe(searchUrl);
    expect(
      screen.queryByRole("dialog", { name: "Customize quick menu" }),
    ).not.toBeInTheDocument();
    act(() => window.history.back());
    await waitFor(() => expect(location()).toBe(HOME));
    expect(
      screen.queryByRole("dialog", { name: "Search" }),
    ).not.toBeInTheDocument();
    act(() => window.history.back());
    await waitFor(() => expect(location()).toBe(ORIGIN));
  });

  it("holds pending Save through Back and consumes Customize when the live save completes", async () => {
    startAtHome(ORIGIN);
    let settle: (outcome: unknown) => void = () => undefined;
    mocks.save.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    );
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(
      within(editor).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    act(() => window.history.back());
    expect(
      await screen.findByRole("dialog", { name: "Customize quick menu" }),
    ).toBeVisible();
    await act(async () => {
      settle({ ok: true, value: { ok: true, version: 3 } });
    });
    await waitFor(() => expect(location()).toBe(HOME));
    expect(
      screen.queryByRole("dialog", { name: "Customize quick menu" }),
    ).not.toBeInTheDocument();
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
  });

  it("checks a retained save by receipt at the version limit without mutating", async () => {
    startAtHome();
    const pending = { ...command, expectedVersion: MAX_QUICK_MENU_VERSION - 1 };
    storeQuickMenuCommand(pending);
    mocks.current = current({ ...snapshot, version: MAX_QUICK_MENU_VERSION });
    mocks.verify.mockResolvedValue({
      ok: true,
      value: { status: "NOT_FOUND" },
    });
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Check save status" }),
    );
    expect(await within(editor).findByText(/still unconfirmed/)).toBeVisible();
    expect(mocks.verify).toHaveBeenCalledWith(expect.anything(), pending);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(
      within(editor).queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toEqual(pending);

    mocks.verify.mockResolvedValue({
      ok: true,
      value: { status: "CONFIRMED" },
    });
    fireEvent.click(
      within(editor).getByRole("button", { name: "Check save status" }),
    );
    await waitFor(() =>
      expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull(),
    );
  });

  it("keeps both the saved command and an independent draft when receipt access is denied", async () => {
    startAtHome();
    mocks.verify.mockResolvedValue({ ok: false });
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    );
    storeQuickMenuCommand(command);
    act(() => window.dispatchEvent(new StorageEvent("storage")));
    fireEvent.click(
      within(editor).getByRole("button", { name: "Check save status" }),
    );
    expect(
      await within(editor).findByText(
        "Couldn’t verify the save. You can check again.",
      ),
    ).toBeVisible();
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toEqual(command);
    expect(mocks.save).not.toHaveBeenCalled();

    mocks.verify.mockResolvedValue({
      ok: true,
      value: { status: "CONFIRMED" },
    });
    fireEvent.click(
      within(editor).getByRole("button", { name: "Check save status" }),
    );
    await waitFor(() =>
      expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull(),
    );
    expect(
      within(editor).getByRole("button", { name: "Pin Announcements" }),
    ).toBeVisible();
  });

  it.each([1, 3])(
    "loads saved version %i into a stale open editor after a missing receipt",
    async (version) => {
      startAtHome();
      mocks.verify.mockResolvedValue({
        ok: true,
        value: { status: "NOT_FOUND" },
      });
      const view = renderHome();
      const editor = await openEditor();
      fireEvent.click(
        within(editor).getByRole("button", { name: "Unpin Announcements" }),
      );
      storeQuickMenuCommand(command);
      act(() => window.dispatchEvent(new StorageEvent("storage")));
      mocks.current = current({
        ...snapshot,
        version,
        pinnedKeys: ["hr.announcements"],
      });
      view.rerender(ui());
      const useSaved = { name: "Discard my edits and use the saved menu" };
      expect(within(editor).queryByRole("button", useSaved)).toBeNull();
      fireEvent.click(
        within(editor).getByRole("button", { name: "Check save status" }),
      );
      fireEvent.click(await within(editor).findByRole("button", useSaved));
      expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
      expect(
        within(editor).getByRole("button", { name: "Unpin Announcements" }),
      ).toBeEnabled();
      expect(
        within(editor).getByRole("button", { name: "Pin Notifications" }),
      ).toBeEnabled();
      expect(
        within(editor).getByRole("button", { name: "Save" }),
      ).toBeDisabled();
      expect(mocks.save).not.toHaveBeenCalled();
      fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(location()).toBe(HOME));
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("removes only the damaged recovery record for the current account", async () => {
    startAtHome();
    storeQuickMenuCommand(command);
    const damaged = localStorage.key(0)!;
    localStorage.setItem(damaged, "{");
    const other = {
      ...command,
      expectedClerkScope: { ...clerkScope, clerkOrgId: "org-b" },
    };
    storeQuickMenuCommand(other);
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      await within(editor).findByRole("button", {
        name: "Remove damaged record",
      }),
    );
    expect(localStorage.getItem(damaged)).toBeNull();
    expect(readQuickMenuCommand(other.expectedClerkScope, actorUserId)).toEqual(
      other,
    );
    expect(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    ).toBeEnabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("releases the checked command when its retry loses a version race", async () => {
    startAtHome();
    storeQuickMenuCommand(command);
    mocks.verify.mockResolvedValue({
      ok: true,
      value: { status: "NOT_FOUND" },
    });
    mocks.save.mockResolvedValue({
      ok: true,
      value: { ok: false, code: "VERSION_STALE", currentVersion: 3 },
    });
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Check save status" }),
    );
    fireEvent.click(
      await within(editor).findByRole("button", {
        name: "Retry the same save",
      }),
    );
    await waitFor(() =>
      expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull(),
    );
    expect(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    ).toBeEnabled();
  });

  it("preserves a recovery record repaired by another tab before local reset", async () => {
    startAtHome();
    storeQuickMenuCommand(command);
    const key = localStorage.key(0)!;
    localStorage.setItem(key, "null");
    renderHome();
    const editor = await openEditor();
    const reset = await within(editor).findByRole("button", {
      name: "Remove damaged record",
    });
    storeQuickMenuCommand(command);
    fireEvent.click(reset);
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toEqual(command);
    expect(
      await within(editor).findByRole("button", { name: "Check save status" }),
    ).toBeEnabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("lets the member dismiss a conflicting receipt without sending a mutation", async () => {
    startAtHome();
    storeQuickMenuCommand(command);
    mocks.verify.mockResolvedValue({ ok: true, value: { status: "CONFLICT" } });
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Check save status" }),
    );
    fireEvent.click(
      await within(editor).findByRole("button", {
        name: "Use the current saved menu",
      }),
    );
    expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("uses the original command only after an explicit retry of an unconfirmed save", async () => {
    startAtHome();
    storeQuickMenuCommand(command);
    mocks.verify.mockResolvedValue({
      ok: true,
      value: { status: "NOT_FOUND" },
    });
    mocks.save.mockResolvedValue({ ok: true, value: { ok: true, version: 3 } });
    renderHome();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Check save status" }),
    );
    const resend = await within(editor).findByRole("button", {
      name: "Retry the same save",
    });
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(resend);
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledExactlyOnceWith({
        ...command,
        includePurchasing: true,
      }),
    );
    await waitFor(() =>
      expect(readQuickMenuCommand(clerkScope, actorUserId)).toBeNull(),
    );
  });

  it("suppresses preferences and badge results from the wrong active Clerk scope", () => {
    startAtHome();
    mocks.unread = unread(5, 5, { ...clerkScope, clerkOrgId: "wrong" });
    const view = renderHome();
    expect(screen.getByRole("link", { name: "Announcements" })).toBeVisible();
    mocks.activeOrg = "org-b";
    view.rerender(ui());
    expect(
      screen.queryByRole("link", { name: /announcements/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Customize" })).toBeDisabled();
  });

  it("emphasizes the first authorized pinned shortcut and keeps lead unread badges accessible", () => {
    startAtHome();
    mocks.current = current({
      ...snapshot,
      pinnedKeys: [
        "hr.payslips",
        "planner.finishedGoods",
        "hr.announcements",
        "hr.notifications",
      ],
    });
    const view = renderHome();
    const quickMenu = screen.getByRole("region", { name: "Quick menu" });
    const list = within(quickMenu).getByRole("list");
    expect(list).toHaveClass("grid-cols-2");
    expect(list).not.toHaveClass("sm:grid-cols-3");

    const finishedGoods = within(quickMenu).getByRole("link", {
      name: "Finished goods",
    });
    const announcements = within(quickMenu).getByRole("link", {
      name: "Announcements, 1 unread notification",
    });
    expect(finishedGoods).toHaveAttribute("data-lead", "");
    expect(announcements).not.toHaveAttribute("data-lead");

    const allMenus = within(quickMenu).getByRole("button", {
      name: "All menus",
    });
    expect(allMenus).not.toHaveClass("w-full");
    fireEvent.click(allMenus);
    expect(mocks.openMenus).toHaveBeenCalledOnce();

    mocks.current = current({
      ...snapshot,
      pinnedKeys: [
        "hr.announcements",
        "planner.finishedGoods",
        "hr.notifications",
      ],
    });
    view.rerender(ui());

    const leadAnnouncements = within(quickMenu).getByRole("link", {
      name: "Announcements, 1 unread notification",
    });
    expect(leadAnnouncements).toHaveAttribute("data-lead", "");
    expect(leadAnnouncements).toHaveAttribute("data-unread", "");
    expect(leadAnnouncements).toHaveTextContent("1");
    expect(
      within(quickMenu).getByRole("link", { name: "Finished goods" }),
    ).not.toHaveAttribute("data-lead");
  });

  it("retains empty, read error, and denied states in the Neon quick-menu layout", () => {
    startAtHome();
    mocks.current = current({ ...snapshot, pinnedKeys: [] });
    const view = renderHome();
    expect(screen.getByText("Pin shortcuts to keep them here.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Customize" })).toBeEnabled();

    mocks.current = { status: "error", error: new Error("Read failed") };
    view.rerender(ui());
    expect(screen.getByText("Couldn’t load quick menus.")).toBeVisible();
    const failedRead = mocks.calls.at(-1)?.args;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.calls.at(-1)?.args).not.toEqual(failedRead);

    mocks.current = { status: "success", data: { ok: false } };
    view.rerender(ui());
    expect(
      screen.getByText(
        "You don’t have access to quick menus in this organization.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Customize" })).toBeDisabled();
  });
});

describe("Dashboard quick menus before the live read settles", () => {
  const seeded = (initialQuickMenu: typeof snapshot) => (
    <NavigationGuardProvider>
      <DashboardScreen
        initialQuickMenu={initialQuickMenu as QuickMenuSnapshot}
      />
    </NavigationGuardProvider>
  );
  const renderSeeded = (initialQuickMenu = snapshot) =>
    renderWithIntl(seeded(initialQuickMenu), {
      locale: "en",
      environment: configuredEnvironment,
      workspace: false,
      preserveProviders: true,
    });
  const quickMenu = () => screen.getByRole("region", { name: "Quick menu" });

  it("paints the SSR tiles before Clerk and Convex auth settle, then hands over to the live read", async () => {
    startAtHome();
    mocks.clerkLoaded = false;
    mocks.convexAuthLoading = true;
    mocks.current = { status: "pending" };
    const view = renderSeeded();
    expect(
      within(quickMenu()).getByRole("link", { name: "Finished goods" }),
    ).toBeVisible();
    expect(
      within(quickMenu()).queryByText("Loading quick menus…"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Customize" })).toBeDisabled();

    mocks.clerkLoaded = true;
    view.rerender(seeded(snapshot));
    expect(
      within(quickMenu()).getByRole("link", { name: "Finished goods" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Customize" })).toBeDisabled();

    mocks.convexAuthLoading = false;
    mocks.current = current({
      ...snapshot,
      pinnedKeys: ["hr.announcements"],
    });
    view.rerender(seeded(snapshot));
    expect(
      within(quickMenu()).queryByRole("link", { name: "Finished goods" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Customize" })).toBeEnabled();

    // A later reread never brings the SSR tiles back.
    mocks.current = { status: "pending" };
    view.rerender(seeded(snapshot));
    expect(
      within(quickMenu()).queryByRole("link", { name: "Finished goods" }),
    ).not.toBeInTheDocument();
    expect(within(quickMenu()).getByRole("status")).toHaveTextContent(
      "Loading quick menus…",
    );
  });

  it("ignores SSR tiles read for another Clerk scope", () => {
    startAtHome();
    mocks.current = { status: "pending" };
    renderSeeded({
      ...snapshot,
      clerkScope: { ...clerkScope, clerkOrgId: "org-b" },
    });
    expect(
      within(quickMenu()).queryByRole("link", { name: "Finished goods" }),
    ).not.toBeInTheDocument();
    expect(quickMenu()).toHaveTextContent("Loading quick menus…");
  });

  it("retires the SSR tiles when the live read is denied or Clerk switches member", () => {
    startAtHome();
    mocks.clerkLoaded = false;
    mocks.current = { status: "pending" };
    const view = renderSeeded();
    expect(
      within(quickMenu()).getByRole("link", { name: "Finished goods" }),
    ).toBeVisible();

    mocks.clerkLoaded = true;
    mocks.current = { status: "success", data: { ok: false } };
    view.rerender(seeded(snapshot));
    expect(
      screen.getByText(
        "You don’t have access to quick menus in this organization.",
      ),
    ).toBeVisible();

    mocks.current = { status: "pending" };
    view.rerender(seeded(snapshot));
    expect(
      within(quickMenu()).queryByRole("link", { name: "Finished goods" }),
    ).not.toBeInTheDocument();

    cleanup();
    mocks.clerkLoaded = false;
    const next = renderSeeded();
    expect(
      within(quickMenu()).getByRole("link", { name: "Finished goods" }),
    ).toBeVisible();
    mocks.clerkLoaded = true;
    mocks.activeOrg = "org-b";
    next.rerender(seeded(snapshot));
    expect(
      within(quickMenu()).queryByRole("link", { name: "Finished goods" }),
    ).not.toBeInTheDocument();
  });

  it("loads the Customize editor only when it opens, then saves through it", async () => {
    startAtHome();
    mocks.save.mockResolvedValue({ ok: true, value: { ok: true } });
    renderHome();
    expect(
      screen.queryByRole("dialog", { name: "Customize quick menu" }),
    ).not.toBeInTheDocument();
    const editor = await openEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    );
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  });

  it("shows structured tile skeletons and a delayed visible loading cue", async () => {
    startAtHome();
    mocks.current = { status: "pending" };
    renderHome();
    const tiles = quickMenu().querySelectorAll("[data-quick-menu-skeleton]");
    expect(tiles).toHaveLength(6);
    for (const tile of tiles) {
      expect(tile.querySelectorAll("[data-slot='skeleton']")).toHaveLength(2);
    }
    expect(
      quickMenu().querySelector("[data-home-loading-cue]"),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        quickMenu().querySelector("[data-home-loading-cue]"),
      ).toBeInTheDocument(),
    );
  });

  it("shows the loading cue at once when motion is reduced", () => {
    startAtHome();
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query.includes("reduce"),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    mocks.current = { status: "pending" };
    renderHome();
    expect(
      quickMenu().querySelector("[data-home-loading-cue]"),
    ).toHaveTextContent("Loading quick menus…");
  });

  it("leaves out a switched-off place, and keeps it pinned for later", async () => {
    startAtHome();
    mocks.sheetsOff = true;
    mocks.recent = ["planner.jobScan"];
    mocks.current = current({
      ...snapshot,
      availableKeys: [...snapshot.availableKeys, "planner.jobScan"],
      pinnedKeys: [
        "planner.finishedGoods",
        "planner.jobScan",
        "hr.announcements",
      ],
    });
    mocks.save.mockResolvedValue({
      ok: true,
      value: { ok: true, version: 3 },
    });
    const view = renderHome();
    const scan = () => screen.queryByRole("link", { name: "Scan job tickets" });
    expect(scan()).not.toBeInTheDocument();
    const editor = await openEditor();
    expect(
      within(editor).queryByRole("button", { name: /Scan job tickets/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Unpin Announcements" }),
    );
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]![0]).toMatchObject({
      pinnedKeys: ["planner.finishedGoods", "planner.jobScan"],
    });
    // Switched on again, it is back where it was.
    mocks.sheetsOff = false;
    view.rerender(ui());
    expect(
      await screen.findByRole("link", { name: "Scan job tickets" }),
    ).toBeInTheDocument();
  });
});
