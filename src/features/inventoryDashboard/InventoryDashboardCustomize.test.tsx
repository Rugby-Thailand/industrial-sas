import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { getFunctionName } from "convex/server";
import {
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { trackAppHistory } from "@/lib/browser/appHistory";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import {
  finishedGoodsWorkspace,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import type { DashboardLayoutTab } from "../../../convex/model/dashboard/layout";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../convex/model/dashboard/settings";
import { commandRefs } from "./dashboardApi";
import { InventoryDashboardScreen } from "./InventoryDashboardScreen";

type Args = Record<string, unknown>;
type Layouts = {
  own: { tabs: DashboardLayoutTab[] | null; version: number };
  warehouseDefault: { tabs: DashboardLayoutTab[] | null; version: number };
};

/** 10:00 on 12 December 2026 in Bangkok. */
const NOW = Date.UTC(2026, 11, 12, 3);
const READ = "finishedGoods.dashboard.read";
const CONFIGURE = "finishedGoods.dashboard.configure";

const server = vi.hoisted(() => ({
  layouts: null as unknown as Layouts,
  views: [] as Record<string, unknown>[],
  settingsVersion: 0,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  /** Mutation answers by name; the default saves. */
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  /** Like a Convex subscription: reads render again after a write. */
  revision: 0,
  listeners: new Set<() => void>(),
}));
const subscribe = (listener: () => void) => {
  server.listeners.add(listener);
  return () => void server.listeners.delete(listener);
};

const reads: Record<string, () => unknown> = {
  "dashboard/settings:get": () => ({
    settings: DEFAULT_DASHBOARD_SETTINGS,
    version: server.settingsVersion,
    timezone: "Asia/Bangkok",
  }),
  "dashboard/layouts:get": () => server.layouts,
  "dashboard/views:list": () => ({ views: server.views }),
  "dashboard/space:zones": () => ({
    ok: true,
    period: { from: "2026-12-01", to: "2026-12-12" },
    zoneFullPct: 95,
    occupancyReady: true,
    historyStartedOn: null,
    historyCapped: false,
    unappliedFilters: [],
    hasPlacements: true,
    buildings: [],
    floors: [],
    zones: [],
  }),
};

vi.mock("convex/react", () => ({
  // Widget reads stay loading; the page itself needs only these.
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    useSyncExternalStore(subscribe, () => server.revision);
    if (args === "skip") return undefined;
    const read = reads[getFunctionName(ref)];
    return read ? querySuccess(read()) : undefined;
  },
  useMutation: getTestMutation,
}));

/**
 * The writes a test expects, so any other write fails it. Answers by name,
 * and the default saves.
 */
function expectWrites(...keys: (keyof typeof commandRefs)[]) {
  for (const ref of keys.map((key) => commandRefs[key]))
    registerTestMutation(ref, (args: Args) => {
      const name = getFunctionName(ref);
      server.calls.push({ name, args });
      const answer = server.answers[name];
      const value = answer
        ? answer(args)
        : { ok: true, replayed: false, version: 1, viewId: "view-new" };
      // As in Convex, reads show a write before its mutation answers.
      server.revision += 1;
      for (const listener of server.listeners) listener();
      return { ok: true, requestId: "request-1", value };
    });
}
vi.mock("@clerk/nextjs", async (original) => ({
  ...(await original<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: "user-a" }),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => finishedGoodsWorkspace,
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    back: () => window.history.back(),
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.layouts = {
    own: { tabs: null, version: 0 },
    warehouseDefault: { tabs: null, version: 0 },
  };
  server.views = [];
  server.settingsVersion = 0;
  server.calls = [];
  server.answers = {
    // A saved layout is what the next read returns.
    "dashboard/layouts:save": (args) => {
      server.layouts.own = {
        tabs: args.tabs as DashboardLayoutTab[] | null,
        version: Number(args.expectedVersion) + 1,
      };
      return { ok: true, replayed: false, version: server.layouts.own.version };
    },
    // Saved and deleted views are what the next list returns.
    "dashboard/views:save": (args) => {
      const id = (args.viewId as string | undefined) ?? `view-${args.name}`;
      const version = Number(args.expectedVersion) + 1;
      server.views = [
        ...server.views.filter((view) => view.id !== id),
        {
          id,
          name: args.name,
          shared: args.shared,
          mine: true,
          filters: args.filters,
          period: args.period ?? null,
          version,
        },
      ];
      return { ok: true, replayed: false, viewId: id, version };
    },
    "dashboard/views:remove": (args) => {
      server.views = server.views.filter((view) => view.id !== args.viewId);
      return { ok: true, replayed: false };
    },
  };
  localStorage.clear();
  history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/dashboard",
  );
  stop = trackAppHistory();
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  stop?.();
});

function render(grants: readonly string[] = [READ]) {
  return renderWithIntl(
    <NavigationGuardProvider>
      <EffectiveGrantsProvider value={{ ready: true, grantedCodes: grants }}>
        <InventoryDashboardScreen />
      </EffectiveGrantsProvider>
    </NavigationGuardProvider>,
    {
      finishedGoodsWorkflow: "inventoryDashboard",
      locale: "en",
      workspace: false,
      preserveProviders: true,
    },
  );
}

const button = (name: string | RegExp, root: HTMLElement = document.body) =>
  within(root).getByRole("button", { name });
const press = (name: string | RegExp, root?: HTMLElement) =>
  fireEvent.click(button(name, root));
const editorKeys = () =>
  within(screen.getByRole("list", { name: /^Widgets on / }))
    .getAllByRole("listitem")
    .map((item) => item.getAttribute("data-widget-key"));
const calls = (name: string) =>
  server.calls.filter((call) => call.name === name).map((call) => call.args);
const sheet = (name: string) => screen.getByRole("dialog", { name });
const historyIndex = () =>
  (history.state as { appNavigationIndex?: number } | null)?.appNavigationIndex;
async function nativeBack() {
  await act(async () => {
    history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
async function customize() {
  press("Customize");
  await screen.findByTestId("layout-editor");
  expect(new URLSearchParams(location.search).get("customize")).toBe("1");
}

describe("customize mode", () => {
  it("reorders with ↑/↓, changes width, hides and adds widgets, then saves your layout", async () => {
    expectWrites("saveLayout");
    render();
    await customize();
    expect(editorKeys()).toEqual([
      "doNow",
      "jobsInStock",
      "spaceUsed",
      "onTime",
      "daysInStock",
    ]);
    // Drag starts only from the handle, which opts out of touch scrolling.
    expect(button("Drag Do now to move it")).toHaveClass("touch-none");
    expect(button("Move Do now earlier")).toBeDisabled();
    press("Move Jobs in stock earlier");
    press("Make Jobs in stock full width");
    press("Hide Average days in stock");
    expect(editorKeys()).toEqual([
      "jobsInStock",
      "doNow",
      "spaceUsed",
      "onTime",
    ]);
    // Do now has one width only.
    expect(
      screen.queryByRole("button", { name: "Make Do now half width" }),
    ).toBeNull();

    press("Add widget");
    const add = sheet("Add a widget to Today");
    expect(button("Do now is on this tab", add)).toBeDisabled();
    press("Add Late jobs", add);
    await waitFor(() => expect(editorKeys().at(-1)).toBe("lateList"));
    expect(screen.queryByRole("dialog", { name: /Add a widget/ })).toBeNull();

    press("Save");
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    const [saved] = calls("dashboard/layouts:save");
    expect(saved).toMatchObject({
      warehouseId: "warehouse-a",
      expectedVersion: 0,
      requestId: expect.stringMatching(/^[A-Za-z0-9_-]{8,}$/u),
    });
    expect((saved!.tabs as DashboardLayoutTab[])[0]).toEqual({
      id: "today",
      hidden: false,
      widgets: [
        { key: "jobsInStock", size: "full" },
        { key: "doNow", size: "full" },
        { key: "spaceUsed", size: "half" },
        { key: "onTime", size: "half" },
        { key: "lateList", size: "full" },
      ],
    });
    expect(new URLSearchParams(location.search).has("customize")).toBe(false);
    // The page shows the saved arrangement.
    expect(screen.getByRole("region", { name: "Late jobs" })).toBeVisible();
  });

  it("manages tabs: reorder, rename, hide and add your own", async () => {
    expectWrites("saveLayout");
    render();
    await customize();
    press("Tabs…");
    const tabs = sheet("Tabs");
    press("Move Delivery earlier", tabs);
    fireEvent.change(
      within(tabs).getByRole("textbox", { name: "Name of Today" }),
      { target: { value: "Now" } },
    );
    fireEvent.click(within(tabs).getByRole("checkbox", { name: "Show Stats" }));
    fireEvent.change(
      within(tabs).getByRole("textbox", { name: "New tab name" }),
      { target: { value: "Siam Steel" } },
    );
    press("Add tab", tabs);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Tabs" })).toBeNull(),
    );
    // The new tab is the one being customized, and it starts empty. It is
    // applied once the sheet has closed.
    expect(
      await screen.findByRole("tab", { name: "Siam Steel" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByText("This tab is empty. Add widgets below."),
    ).toBeVisible();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Delivery",
      "Now",
      "Space",
      "Siam Steel",
    ]);
    press("Save");
    await waitFor(() =>
      expect(calls("dashboard/layouts:save")).toHaveLength(1),
    );
    const tabsSaved = calls("dashboard/layouts:save")[0]!
      .tabs as DashboardLayoutTab[];
    expect(
      tabsSaved.map(({ id, name, hidden }) => ({ id, name, hidden })),
    ).toEqual([
      { id: "delivery", name: undefined, hidden: false },
      { id: "today", name: "Now", hidden: false },
      { id: "space", name: undefined, hidden: false },
      { id: "stats", name: undefined, hidden: true },
      { id: expect.stringMatching(/^t-/u), name: "Siam Steel", hidden: false },
    ]);
  });

  it("resets to the warehouse default and saves that you follow it", async () => {
    expectWrites("saveLayout");
    server.layouts = {
      own: {
        tabs: [
          {
            id: "today",
            hidden: false,
            widgets: [{ key: "flow", size: "full" }],
          },
        ],
        version: 4,
      },
      warehouseDefault: {
        tabs: [
          {
            id: "today",
            hidden: false,
            widgets: [{ key: "lateList", size: "full" }],
          },
          { id: "stats", hidden: false, widgets: [] },
        ],
        version: 2,
      },
    };
    render();
    await customize();
    expect(editorKeys()).toEqual(["flow"]);
    press("Reset to warehouse default");
    expect(editorKeys()).toEqual(["lateList"]);
    expect(
      screen.getByText(/You're using the warehouse default/u),
    ).toBeVisible();
    press("Save");
    await waitFor(() =>
      expect(calls("dashboard/layouts:save")).toEqual([
        expect.objectContaining({ expectedVersion: 4, tabs: null }),
      ]),
    );
  });

  it("offers to load or save over a layout saved elsewhere", async () => {
    expectWrites("saveLayout");
    server.answers["dashboard/layouts:save"] = (args) =>
      args.expectedVersion === 3
        ? { ok: true, replayed: false, version: 4 }
        : { ok: false, code: "VERSION_STALE", currentVersion: 3 };
    render();
    await customize();
    press("Move Jobs in stock earlier");
    press("Save");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This layout changed somewhere else");
    // Still customizing, with the draft kept.
    expect(editorKeys()[0]).toBe("jobsInStock");
    press("Save mine over it");
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    expect(
      calls("dashboard/layouts:save").map((args) => args.expectedVersion),
    ).toEqual([0, 3]);
  });

  it("asks before Back drops unsaved changes, and leaves at once when there are none", async () => {
    render();
    await customize();
    await nativeBack();
    expect(screen.queryByTestId("layout-editor")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    await customize();
    press("Move Jobs in stock earlier");
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Save changes before leaving?",
    });
    press("Keep editing", guard);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(editorKeys()[0]).toBe("jobsInStock");

    await nativeBack();
    press(
      "Discard changes",
      await screen.findByRole("dialog", {
        name: "Save changes before leaving?",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    expect(calls("dashboard/layouts:save")).toEqual([]);
    expect(new URLSearchParams(location.search).has("customize")).toBe(false);
  });

  it("lets Configure change the warehouse default, and only Configure", async () => {
    expectWrites("saveDefaultLayout");
    render([READ, CONFIGURE]);
    await customize();
    press("Warehouse default");
    expect(
      screen.getByText(/Customizing the warehouse default/u),
    ).toBeVisible();
    press("Move Jobs in stock earlier");
    // Switching is locked while there are unsaved changes.
    expect(button("My dashboard")).toBeDisabled();
    press("Save");
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    expect(calls("dashboard/layouts:saveDefault")).toEqual([
      expect.objectContaining({ expectedVersion: 0 }),
    ]);
    expect(calls("dashboard/layouts:save")).toEqual([]);
  });

  it("does not offer the warehouse default without Configure", async () => {
    render([READ]);
    await customize();
    expect(
      screen.queryByRole("button", { name: "Warehouse default" }),
    ).toBeNull();
  });

  it("moves keyboard focus into customize mode and back to Customize when it ends", async () => {
    expectWrites("saveLayout");
    server.answers["dashboard/layouts:save"] = (args) =>
      args.expectedVersion === 3
        ? { ok: true, replayed: false, version: 4 }
        : { ok: false, code: "VERSION_STALE", currentVersion: 3 };
    const user = userEvent.setup();
    render();
    const banner = () => screen.getByText(/^Customizing Today\./u);
    (await screen.findByRole("button", { name: "Customize" })).focus();
    await user.keyboard("{Enter}");
    await screen.findByTestId("layout-editor");
    expect(banner()).toHaveFocus();
    // Cancel leaves through Back; focus returns to Customize.
    button("Cancel").focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    await waitFor(() => expect(button("Customize")).toHaveFocus());

    await user.keyboard("{Enter}");
    await screen.findByTestId("layout-editor");
    press("Move Jobs in stock earlier");
    button("Save").focus();
    await user.keyboard("{Enter}");
    // Loading the saved layout drops the notice: focus the editor's start.
    button("Load saved").focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(banner()).toHaveFocus();
    // Done (nothing unsaved) leaves too.
    button("Done").focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    await waitFor(() => expect(button("Customize")).toHaveFocus());
  });

  it("returns focus to Customize when the unsaved-changes question closes after its exit animation", async () => {
    // Computed styles are live in a browser: keep the closing dialog mounted,
    // with focus on its button, until its exit animation ends.
    const computedStyle = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((node, pseudo) => {
      const style = computedStyle(node, pseudo);
      if (node.getAttribute("data-slot") !== "dialog-content") return style;
      return new Proxy(style, {
        get(target, key) {
          if (key === "animationName")
            return node.getAttribute("data-state") === "closed"
              ? "dialog-exit"
              : "none";
          return Reflect.get(target, key);
        },
      });
    });
    const user = userEvent.setup();
    render();
    await customize();
    press("Move Jobs in stock earlier");
    button("Cancel").focus();
    await user.keyboard("{Enter}");
    const guard = await screen.findByRole("dialog", {
      name: "Save changes before leaving?",
    });
    button("Discard changes", guard).focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    await waitFor(() => expect(guard).toHaveAttribute("data-state", "closed"));
    expect(button("Discard changes", guard)).toHaveFocus();
    const end = new Event("animationend", { bubbles: true });
    Object.defineProperty(end, "animationName", { value: "dialog-exit" });
    fireEvent(guard, end);
    await waitFor(() => expect(guard).not.toBeInTheDocument());
    await waitFor(() => expect(button("Customize")).toHaveFocus());
    expect(calls("dashboard/layouts:save")).toEqual([]);
  });

  it("keeps keyboard focus on a card when a move or hide turns its control off", async () => {
    const user = userEvent.setup();
    render();
    await customize();
    button("Move Jobs in stock earlier").focus();
    await user.keyboard("{Enter}");
    // First now: ↑ is off, so focus is on ↓.
    expect(button("Move Jobs in stock earlier")).toBeDisabled();
    expect(button("Move Jobs in stock later")).toHaveFocus();
    button("Move Shipped on time later").focus();
    await user.keyboard("{Enter}");
    expect(button("Move Shipped on time earlier")).toHaveFocus();
    expect(editorKeys()).toEqual([
      "jobsInStock",
      "doNow",
      "spaceUsed",
      "daysInStock",
      "onTime",
    ]);
    // Hiding moves on to the next card, and after the last to Add widget.
    button("Hide Space used").focus();
    await user.keyboard("{Enter}");
    expect(button("Hide Average days in stock")).toHaveFocus();
    button("Hide Shipped on time").focus();
    await user.keyboard("{Enter}");
    expect(button("Add widget")).toHaveFocus();
    expect(editorKeys()).toEqual(["jobsInStock", "doNow", "daysInStock"]);
  });

  it("keeps keyboard focus in the Tabs sheet when a move or removal turns a control off", async () => {
    const user = userEvent.setup();
    render();
    await customize();
    press("Tabs…");
    fireEvent.change(
      within(sheet("Tabs")).getByRole("textbox", { name: "New tab name" }),
      { target: { value: "Siam Steel" } },
    );
    press("Add tab", sheet("Tabs"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Tabs" })).toBeNull(),
    );
    await screen.findByRole("tab", { name: "Siam Steel" });
    press("Tabs…");
    const tabs = sheet("Tabs");
    button("Move Delivery earlier", tabs).focus();
    await user.keyboard("{Enter}");
    expect(button("Move Delivery earlier", tabs)).toBeDisabled();
    expect(button("Move Delivery later", tabs)).toHaveFocus();
    button("Move Stats later", tabs).focus();
    await user.keyboard("{Enter}");
    expect(button("Move Stats earlier", tabs)).toHaveFocus();
    // Order: Delivery, Today, Space, Siam Steel, Stats.
    button("Remove Siam Steel", tabs).focus();
    await user.keyboard("{Enter}");
    expect(
      within(tabs).getByRole("textbox", { name: "Name of Stats" }),
    ).toHaveFocus();
    expect(
      within(tabs).queryByRole("button", { name: "Remove Siam Steel" }),
    ).toBeNull();
  });
});

describe("saved views", () => {
  const view = (id: string, extra: Record<string, unknown>) => ({
    id,
    name: id,
    shared: false,
    mine: true,
    filters: {},
    period: null,
    version: 1,
    ...extra,
  });

  it("applies a view, saves the current filters under a name and deletes your own", async () => {
    expectWrites("saveView", "removeView");
    server.views = [
      view("Billing", { shared: true, mine: false, filters: {} }),
      view("Late only", {
        filters: { lateOnly: true },
        period: { mode: "cycle", year: 2026, month: 11 },
        version: 3,
      }),
    ];
    render();
    const views = await screen.findByRole("group", { name: "Views" });
    expect(button("Billing, shared with the warehouse", views)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    press("Late only", views);
    expect(
      JSON.parse(new URLSearchParams(location.search).get("d")!),
    ).toMatchObject({
      lateOnly: true,
      period: { mode: "cycle", year: 2026, month: 11 },
    });
    expect(button("Late only", views)).toHaveAttribute("aria-pressed", "true");

    // A filter no view holds offers to save it.
    press("Remove filter: Late jobs only");
    const index = historyIndex();
    press("Save view");
    const save = sheet("Save view");
    expect(within(save).queryByRole("checkbox")).toBeNull();
    fireEvent.change(within(save).getByRole("textbox", { name: "Name" }), {
      target: { value: "  " },
    });
    press("Save", save);
    expect(within(save).getByRole("alert")).toHaveTextContent("Enter a name.");
    fireEvent.change(within(save).getByRole("textbox", { name: "Name" }), {
      target: { value: "November cycle" },
    });
    press("Save", save);
    await waitFor(() => expect(calls("dashboard/views:save")).toHaveLength(1));
    expect(calls("dashboard/views:save")[0]).toMatchObject({
      expectedVersion: 0,
      name: "November cycle",
      shared: false,
      filters: {},
      period: { mode: "cycle", year: 2026, month: 11 },
    });

    // The new view now matches, which hides Save view: the sheet still
    // closes through its own history entry, and focus lands on the view.
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Save view" })).toBeNull(),
    );
    await waitFor(() => expect(historyIndex()).toBe(index));
    const saved = button("November cycle", views);
    expect(saved).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(saved).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Save view" })).toBeNull();

    press("Manage");
    const manage = sheet("Manage views");
    // Someone else's shared view is not yours to delete.
    expect(
      within(manage).queryByRole("button", { name: "Delete Billing" }),
    ).toBeNull();
    press("Delete Late only", manage);
    await waitFor(() =>
      expect(calls("dashboard/views:remove")).toEqual([
        expect.objectContaining({ viewId: "Late only", expectedVersion: 3 }),
      ]),
    );
    await waitFor(() =>
      expect(button("Delete November cycle", manage)).toHaveFocus(),
    );
    // Deleting the last view you can change hides Manage; the sheet stays.
    press("Delete November cycle", manage);
    expect(
      await within(manage).findByText("No views left that you can change."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Manage" })).toBeNull();
    await waitFor(() => expect(button("Done", manage)).toHaveFocus());
    press("Done", manage);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Manage views" })).toBeNull(),
    );
    await waitFor(() => expect(historyIndex()).toBe(index));
    await waitFor(() =>
      expect(button("Billing, shared with the warehouse", views)).toHaveFocus(),
    );
    // Nothing matches any more, so Save view is back.
    expect(button("Save view", views)).toBeVisible();
  });

  it("lets Configure share a view with the warehouse", async () => {
    expectWrites("saveView");
    render([READ, CONFIGURE]);
    fireEvent.click(await screen.findByRole("button", { name: "Save view" }));
    const save = sheet("Save view");
    fireEvent.change(within(save).getByRole("textbox", { name: "Name" }), {
      target: { value: "Billing" },
    });
    fireEvent.click(
      within(save).getByRole("checkbox", { name: /Share with the warehouse/u }),
    );
    press("Save", save);
    await waitFor(() =>
      expect(calls("dashboard/views:save")).toEqual([
        expect.objectContaining({ name: "Billing", shared: true }),
      ]),
    );
  });
});

describe("alert limits", () => {
  it("are edited by Configure with the expected version and conflict copy", async () => {
    expectWrites("saveSettings");
    server.settingsVersion = 2;
    let saved = 0;
    server.answers["dashboard/settings:save"] = (args) => {
      saved += 1;
      return saved === 1
        ? {
            ok: false,
            code: "STALE_VERSION",
            version: 3,
            settings: { ...DEFAULT_DASHBOARD_SETTINGS, soonDays: 7 },
          }
        : {
            ok: true,
            version: Number(args.expectedVersion) + 1,
            changed: true,
          };
    };
    render([READ, CONFIGURE]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Alert limits" }),
    );
    const limits = sheet("Alert limits and cut-off day");
    const soon = within(limits).getByRole("spinbutton", {
      name: "Ship soon within (days)",
    });
    fireEvent.change(soon, { target: { value: "5" } });
    press("Save", limits);
    expect(await within(limits).findByRole("alert")).toHaveTextContent(
      "Someone else saved these settings",
    );
    // Their values are loaded, at their version.
    expect(soon).toHaveValue(7);
    fireEvent.change(soon, { target: { value: "5" } });
    press("Save", limits);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Alert limits and cut-off day" }),
      ).toBeNull(),
    );
    expect(calls("dashboard/settings:save")).toEqual([
      {
        warehouseId: "warehouse-a",
        expectedVersion: 2,
        settings: { ...DEFAULT_DASHBOARD_SETTINGS, soonDays: 5 },
      },
      {
        warehouseId: "warehouse-a",
        expectedVersion: 3,
        settings: { ...DEFAULT_DASHBOARD_SETTINGS, soonDays: 5 },
      },
    ]);
  });

  it("are not offered without Configure", async () => {
    render([READ]);
    await screen.findByRole("button", { name: "Customize" });
    expect(screen.queryByRole("button", { name: "Alert limits" })).toBeNull();
  });
});
