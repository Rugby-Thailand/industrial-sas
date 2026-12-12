import { describe, expect, it } from "vitest";
import { DASHBOARD_WIDGET_KEYS } from "../../../convex/model/dashboard/layout";
import {
  decodeDashboardState,
  serializeDashboardState,
} from "./dashboardState";
import {
  addTab,
  addWidget,
  effectiveLayout,
  fromStored,
  moveTab,
  moveWidget,
  registryLayout,
  removeTab,
  renameTab,
  shownTabs,
  toStored,
  toggleTab,
  toggleWidth,
  type SavedLayouts,
} from "./layout";
import { INITIAL_STATE } from "./dashboardState";
import { WIDGETS } from "./widgets/registry";

const unset: SavedLayouts = {
  own: { tabs: null, version: 0 },
  warehouseDefault: { tabs: null, version: 0 },
};
const mine = [
  {
    id: "today",
    hidden: false,
    widgets: [{ key: "doNow", size: "full" as const }],
  },
];

describe("dashboard layout", () => {
  it("lists exactly the widget keys the server accepts", () => {
    expect(Object.keys(WIDGETS).sort()).toEqual(
      [...DASHBOARD_WIDGET_KEYS].sort(),
    );
  });

  it("uses yours, then the warehouse default, then the registry", () => {
    expect(effectiveLayout(unset, false)).toEqual({
      tabs: registryLayout(false),
      source: "registry",
    });
    expect(
      effectiveLayout(
        { ...unset, warehouseDefault: { tabs: mine, version: 2 } },
        true,
      ),
    ).toEqual({ tabs: fromStored(mine), source: "default" });
    expect(
      effectiveLayout(
        {
          own: { tabs: [{ ...mine[0]!, name: "Mine" }], version: 1 },
          warehouseDefault: { tabs: mine, version: 2 },
        },
        true,
      ).source,
    ).toBe("own");
  });

  it("drops unknown widgets and sizes a widget no longer supports", () => {
    expect(
      fromStored([
        {
          id: "today",
          hidden: false,
          widgets: [
            { key: "doNow", size: "half" },
            { key: "retired", size: "full" },
          ],
        },
      ]),
    ).toEqual([
      { id: "today", hidden: false, widgets: [{ key: "doNow", size: "full" }] },
      ...["delivery", "space", "stats"].map((id) =>
        expect.objectContaining({ id, hidden: true }),
      ),
    ]);
  });

  it("keeps every built-in tab, so Space can be shown again after a save without placements", () => {
    const standard = registryLayout(false);
    expect(standard.map(({ id, hidden }) => ({ id, hidden }))).toEqual([
      { id: "today", hidden: false },
      { id: "delivery", hidden: false },
      { id: "space", hidden: true },
      { id: "stats", hidden: false },
    ]);
    expect(standard.find((tab) => tab.id === "space")!.widgets).toEqual(
      registryLayout(true).find((tab) => tab.id === "space")!.widgets,
    );
    // Saved without placements, then read back: Space is still there to show.
    const saved = fromStored(toStored(standard));
    expect(saved).toEqual(standard);
    expect(
      toggleTab(saved, "space").find((tab) => tab.id === "space")!.hidden,
    ).toBe(false);
    // A stored layout that lacks built-in tabs gets them back, hidden, last.
    expect(fromStored(mine).map(({ id, hidden }) => ({ id, hidden }))).toEqual([
      { id: "today", hidden: false },
      { id: "delivery", hidden: true },
      { id: "space", hidden: true },
      { id: "stats", hidden: true },
    ]);
  });

  it("still opens a linked built-in tab the layout hides", () => {
    const layout = registryLayout(false);
    expect(shownTabs(layout, null).map((tab) => tab.id)).toEqual([
      "today",
      "delivery",
      "stats",
    ]);
    expect(shownTabs(layout, "space").map((tab) => tab.id)).toEqual([
      "today",
      "delivery",
      "space",
      "stats",
    ]);
    // Someone else's own tab is not in this layout: the first tab shows.
    expect(shownTabs(layout, "t-theirs").map((tab) => tab.id)).toEqual([
      "today",
      "delivery",
      "stats",
    ]);
  });

  it("carries your own tab in the page link", () => {
    const encoded = serializeDashboardState({
      ...INITIAL_STATE,
      tab: "t-ab12",
    });
    expect(decodeDashboardState(encoded).tab).toBe("t-ab12");
  });

  it("moves, resizes and adds widgets once per tab", () => {
    let layout = registryLayout(true);
    layout = moveWidget(layout, "today", "jobsInStock", -1);
    expect(layout[0]!.widgets.slice(0, 2).map((w) => w.key)).toEqual([
      "jobsInStock",
      "doNow",
    ]);
    layout = toggleWidth(layout, "today", "jobsInStock");
    expect(layout[0]!.widgets[0]).toEqual({ key: "jobsInStock", size: "full" });
    // A full-only widget keeps its width.
    expect(toggleWidth(layout, "today", "doNow")).toEqual(layout);
    expect(addWidget(layout, "today", "doNow")).toEqual(layout);
    expect(addWidget(layout, "today", "flow")[0]!.widgets.at(-1)).toEqual({
      key: "flow",
      size: "full",
    });
  });

  it("manages tabs without hiding or removing the last one shown", () => {
    let layout = registryLayout(false);
    const added = addTab(layout, "Siam Steel");
    layout = added.layout;
    expect(added.id).toMatch(/^t-[a-z0-9]+$/u);
    expect(layout.at(-1)).toEqual({
      id: added.id,
      name: "Siam Steel",
      hidden: false,
      widgets: [],
    });
    layout = moveTab(layout, added.id, -1);
    expect(layout.map((tab) => tab.id).at(-2)).toBe(added.id);
    // A built-in tab goes back to its own name when the name is cleared.
    expect(
      renameTab(renameTab(layout, "today", "Now"), "today", "")[0],
    ).toEqual(layout[0]);
    expect(removeTab(layout, "today")).toEqual(layout);
    let hidden = layout;
    for (const tab of layout) hidden = toggleTab(hidden, tab.id);
    expect(hidden.filter((tab) => !tab.hidden)).toHaveLength(1);
  });
});
