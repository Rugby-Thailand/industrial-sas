import {
  server,
  nativeBack,
  publishQueries,
  READ,
  NOW,
} from "@tests/fixtures/inventory-ui";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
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

const CONFIGURE = "finishedGoods.dashboard.configure";

const editor = {
  layouts: null as unknown as Layouts,
  views: [] as Record<string, unknown>[],
  settingsVersion: 0,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  /** Mutation answers by name; the default saves. */
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};
const reads: Record<string, () => unknown> = {
  "dashboard/settings:get": () => ({
    settings: DEFAULT_DASHBOARD_SETTINGS,
    version: editor.settingsVersion,
    timezone: "Asia/Bangkok",
  }),
  "dashboard/layouts:get": () => editor.layouts,
  "dashboard/views:list": () => ({ views: editor.views }),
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

/**
 * The writes a test expects, so any other write fails it. Answers by name,
 * and the default saves.
 */
function expectWrites(...keys: (keyof typeof commandRefs)[]) {
  for (const ref of keys.map((key) => commandRefs[key]))
    registerTestMutation(ref, (args: Args) => {
      const name = getFunctionName(ref);
      editor.calls.push({ name, args });
      const answer = editor.answers[name];
      const value = answer
        ? answer(args)
        : { ok: true, replayed: false, version: 1, viewId: "view-new" };
      // As in Convex, reads show a write before its mutation answers.

      publishQueries();
      return { ok: true, requestId: "request-1", value };
    });
}

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);

  server.answers = reads;
  editor.layouts = {
    own: { tabs: null, version: 0 },
    warehouseDefault: { tabs: null, version: 0 },
  };
  editor.views = [];
  editor.settingsVersion = 0;
  editor.calls = [];
  editor.answers = {
    // A saved layout is what the next read returns.
    "dashboard/layouts:save": (args) => {
      editor.layouts.own = {
        tabs: args.tabs as DashboardLayoutTab[] | null,
        version: Number(args.expectedVersion) + 1,
      };
      return { ok: true, replayed: false, version: editor.layouts.own.version };
    },
    // Saved and deleted views are what the next list returns.
    "dashboard/views:save": (args) => {
      const id = (args.viewId as string | undefined) ?? `view-${args.name}`;
      const version = Number(args.expectedVersion) + 1;
      editor.views = [
        ...editor.views.filter((view) => view.id !== id),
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
      editor.views = editor.views.filter((view) => view.id !== args.viewId);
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
  editor.calls.filter((call) => call.name === name).map((call) => call.args);
const sheet = (name: string) => screen.getByRole("dialog", { name });
const historyIndex = () =>
  (history.state as { appNavigationIndex?: number } | null)?.appNavigationIndex;
async function customize() {
  press("Customize dashboard");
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
    editor.layouts = {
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
    editor.answers["dashboard/layouts:save"] = (args) =>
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

  it("still guards unsaved changes after tab changes, and Back then leaves the dashboard", async () => {
    // Reached from another page, so Back has somewhere to go.
    history.replaceState({ appNavigationIndex: 0 }, "", "/en/finished-goods");
    history.pushState(null, "", "/en/finished-goods/dashboard?other=keep#top");
    render();
    const page = historyIndex();
    fireEvent.click(await screen.findByRole("tab", { name: /^Delivery/ }));
    // A tab is not a step: it stays in the page's entry.
    expect(historyIndex()).toBe(page);
    await customize();
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Move .+ later$/ })[0]!,
    );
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
    expect(historyIndex()).toBe(page);
    expect(screen.getByRole("tab", { name: /^Delivery/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(location.search).toContain("other=keep");
    expect(location.hash).toBe("#top");

    await nativeBack();
    expect(location.pathname).toBe("/en/finished-goods");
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
    editor.answers["dashboard/layouts:save"] = (args) =>
      args.expectedVersion === 3
        ? { ok: true, replayed: false, version: 4 }
        : { ok: false, code: "VERSION_STALE", currentVersion: 3 };
    const user = userEvent.setup();
    render();
    const banner = () => screen.getByText(/^Customizing Today\./u);
    (
      await screen.findByRole("button", { name: "Customize dashboard" })
    ).focus();
    await user.keyboard("{Enter}");
    await screen.findByTestId("layout-editor");
    expect(banner()).toHaveFocus();
    // Cancel leaves through Back; focus returns to Customize.
    button("Cancel").focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByTestId("layout-editor")).toBeNull(),
    );
    await waitFor(() => expect(button("Customize dashboard")).toHaveFocus());
    // Returned focus must not pop a tooltip over the header on a phone: the
    // icon's hover text is its native title.
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(button("Customize dashboard")).toHaveAttribute(
      "title",
      "Customize dashboard",
    );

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
    await waitFor(() => expect(button("Customize dashboard")).toHaveFocus());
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
    await waitFor(() => expect(button("Customize dashboard")).toHaveFocus());
    expect(calls("dashboard/layouts:save")).toEqual([]);
  });

  it.each([
    { target: "widget", first: "Jobs in stock", last: "Shipped on time" },
    { target: "tab", first: "Delivery", last: "Stats" },
  ])(
    "keeps focus after moving or removing a $target",
    async ({ target, first, last }) => {
      const user = userEvent.setup();
      render();
      await customize();
      if (target === "tab") {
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
      }
      const root = target === "tab" ? sheet("Tabs") : document.body;
      const enter = async (label: string) => {
        button(label, root).focus();
        await user.keyboard("{Enter}");
      };
      await enter(`Move ${first} earlier`);
      expect(button(`Move ${first} earlier`, root)).toBeDisabled();
      expect(button(`Move ${first} later`, root)).toHaveFocus();
      await enter(`Move ${last} later`);
      expect(button(`Move ${last} earlier`, root)).toHaveFocus();
      if (target === "widget") {
        expect(editorKeys()).toEqual([
          "jobsInStock",
          "doNow",
          "spaceUsed",
          "daysInStock",
          "onTime",
        ]);
        // Hiding moves on to the next card, and after the last to Add widget.

        await enter("Hide Space used");
        expect(button("Hide Average days in stock")).toHaveFocus();
        await enter("Hide Shipped on time");
        expect(button("Add widget")).toHaveFocus();
        expect(editorKeys()).toEqual(["jobsInStock", "doNow", "daysInStock"]);
      } else {
        await enter("Remove Siam Steel");
        expect(
          within(root).getByRole("textbox", { name: "Name of Stats" }),
        ).toHaveFocus();
        expect(
          within(root).queryByRole("button", { name: "Remove Siam Steel" }),
        ).toBeNull();
      }
    },
  );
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
    editor.views = [
      view("Billing", { shared: true, mine: false, filters: {} }),
      view("Late only", {
        filters: { lateOnly: true },
        period: { mode: "cycle", year: 2026, month: 11 },
        version: 3,
      }),
    ];
    render();
    const start = historyIndex();
    // The bookmark names the view the page matches.
    const bookmark = await screen.findByRole("button", {
      name: "Saved views: Billing",
    });
    press("Saved views: Billing");
    let views = within(sheet("Saved views")).getByRole("group", {
      name: "Views",
    });
    expect(button("Billing, shared with the warehouse", views)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Back closes the sheet and changes nothing.
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Saved views" })).toBeNull(),
    );
    expect(historyIndex()).toBe(start);
    expect(location.search).toBe("");

    // A tap applies the view, gives back the sheet's entry and returns focus.
    press("Saved views: Billing");
    press("Late only", sheet("Saved views"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Saved views" })).toBeNull(),
    );
    expect(historyIndex()).toBe(start);
    expect(
      JSON.parse(new URLSearchParams(location.search).get("d")!),
    ).toMatchObject({
      lateOnly: true,
      period: { mode: "cycle", year: 2026, month: 11 },
    });
    expect(bookmark).toHaveAccessibleName("Saved views: Late only");
    await waitFor(() => expect(bookmark).toHaveFocus());

    // A filter no view holds offers to save it, from the sheet.
    press("Remove filter: Late");
    expect(bookmark).toHaveAccessibleName("Saved views");
    press("Saved views");
    expect(button("Late only", sheet("Saved views"))).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    press("Save view", sheet("Saved views"));
    const save = await screen.findByRole("dialog", { name: "Save view" });
    expect(screen.queryByRole("dialog", { name: "Saved views" })).toBeNull();
    // Only the Save view sheet holds an entry.
    expect(historyIndex()).toBe(start! + 1);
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
    // The sheet closes through its own history entry; focus is back on the
    // bookmark, which now names the new view.
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Save view" })).toBeNull(),
    );
    await waitFor(() => expect(historyIndex()).toBe(start));
    await waitFor(() => expect(bookmark).toHaveFocus());
    expect(bookmark).toHaveAccessibleName("Saved views: November cycle");

    press("Saved views: November cycle");
    views = within(sheet("Saved views")).getByRole("group", { name: "Views" });
    expect(button("November cycle", views)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The page already matches a view: nothing to save.
    expect(
      within(sheet("Saved views")).queryByRole("button", { name: "Save view" }),
    ).toBeNull();
    press("Manage", sheet("Saved views"));
    const manage = await screen.findByRole("dialog", { name: "Manage views" });
    expect(historyIndex()).toBe(start! + 1);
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
    // Deleting the last view you can change leaves the sheet open.
    press("Delete November cycle", manage);
    expect(
      await within(manage).findByText("No views left that you can change."),
    ).toBeVisible();
    await waitFor(() => expect(button("Done", manage)).toHaveFocus());
    press("Done", manage);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Manage views" })).toBeNull(),
    );
    await waitFor(() => expect(historyIndex()).toBe(start));
    await waitFor(() => expect(bookmark).toHaveFocus());
    // Nothing matches any more, so Save view is back and Manage is gone.
    expect(bookmark).toHaveAccessibleName("Saved views");
    press("Saved views");
    expect(button("Save view", sheet("Saved views"))).toBeVisible();
    expect(
      within(sheet("Saved views")).queryByRole("button", { name: "Manage" }),
    ).toBeNull();
  });

  it("lets Configure share a view with the warehouse", async () => {
    expectWrites("saveView");
    render([READ, CONFIGURE]);
    fireEvent.click(await screen.findByRole("button", { name: "Saved views" }));
    expect(
      within(sheet("Saved views")).getByText("No saved views yet."),
    ).toBeVisible();
    press("Save view", sheet("Saved views"));
    const save = await screen.findByRole("dialog", { name: "Save view" });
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
    editor.settingsVersion = 2;
    let saved = 0;
    editor.answers["dashboard/settings:save"] = (args) => {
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
    await screen.findByRole("button", { name: "Customize dashboard" });
    expect(screen.queryByRole("button", { name: "Alert limits" })).toBeNull();
  });
});
