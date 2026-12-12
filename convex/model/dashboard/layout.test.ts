import { describe, expect, it } from "vitest";
import {
  DASHBOARD_WIDGET_KEYS,
  MAX_DASHBOARD_NAME,
  MAX_DASHBOARD_TABS,
  MAX_TAB_WIDGETS,
  cleanDashboardLayout,
  dashboardLayoutProblem,
  dashboardNameProblem,
  knownDashboardLayout,
  sameDashboardLayout,
  type DashboardLayoutTab,
} from "./layout";

const tab = (
  id: string,
  widgets: readonly string[] = ["doNow"],
  extra: Partial<DashboardLayoutTab> = {},
): DashboardLayoutTab => ({
  id,
  hidden: false,
  widgets: widgets.map((key) => ({ key, size: "full" as const })),
  ...extra,
});

describe("dashboard names", () => {
  it("counts characters after trimming, so Thai fits the same limit", () => {
    expect(dashboardNameProblem("  ")).toBe("NAME_REQUIRED");
    expect(dashboardNameProblem("ส".repeat(MAX_DASHBOARD_NAME))).toBeNull();
    expect(
      dashboardNameProblem(` ${"a".repeat(MAX_DASHBOARD_NAME)} `),
    ).toBeNull();
    expect(dashboardNameProblem("a".repeat(MAX_DASHBOARD_NAME + 1))).toBe(
      "NAME_TOO_LONG",
    );
    // Emoji are one character each, not two UTF-16 units.
    expect(dashboardNameProblem("📦".repeat(MAX_DASHBOARD_NAME))).toBeNull();
  });
});

describe("dashboard layout validation", () => {
  it("accepts the built-in tabs without names and your own with one", () => {
    expect(
      dashboardLayoutProblem([
        tab("today"),
        tab("delivery", ["lateList", "doNow"]),
        tab("t-abc123", ["doNow"], { name: "Siam Steel" }),
        tab("stats", [], { hidden: true }),
      ]),
    ).toBeNull();
  });

  it("refuses an empty, all-hidden or too-long tab list", () => {
    expect(dashboardLayoutProblem([])).toEqual({ code: "NO_TABS" });
    expect(
      dashboardLayoutProblem([tab("today", [], { hidden: true })]),
    ).toEqual({ code: "NO_VISIBLE_TAB" });
    expect(
      dashboardLayoutProblem(
        Array.from({ length: MAX_DASHBOARD_TABS + 1 }, (_, index) =>
          tab(`t-${index}`, [], { name: `Tab ${index}` }),
        ),
      ),
    ).toEqual({ code: "TOO_MANY_TABS" });
  });

  it("refuses bad or repeated tab IDs and names over the limit", () => {
    expect(dashboardLayoutProblem([tab("Today!")])).toEqual({
      code: "TAB_ID_INVALID",
      tabId: "Today!",
    });
    expect(dashboardLayoutProblem([tab("today"), tab("today")])).toEqual({
      code: "TAB_ID_DUPLICATE",
      tabId: "today",
    });
    expect(dashboardLayoutProblem([tab("t-mine")])).toEqual({
      code: "NAME_REQUIRED",
      tabId: "t-mine",
    });
    expect(
      dashboardLayoutProblem([
        tab("today", [], { name: "x".repeat(MAX_DASHBOARD_NAME + 1) }),
      ]),
    ).toEqual({ code: "NAME_TOO_LONG", tabId: "today" });
  });

  it("allows any registry widget once per tab, up to the limit", () => {
    expect(dashboardLayoutProblem([tab("today", ["notAWidget"])])).toEqual({
      code: "WIDGET_UNKNOWN",
      tabId: "today",
      key: "notAWidget",
    });
    expect(dashboardLayoutProblem([tab("today", ["doNow", "doNow"])])).toEqual({
      code: "WIDGET_DUPLICATE",
      tabId: "today",
      key: "doNow",
    });
    // The same widget may sit on two tabs.
    expect(
      dashboardLayoutProblem([
        tab("today", ["doNow"]),
        tab("stats", ["doNow"]),
      ]),
    ).toBeNull();
    const tooMany = Array.from(
      { length: MAX_TAB_WIDGETS + 1 },
      (_, index) =>
        DASHBOARD_WIDGET_KEYS[index % DASHBOARD_WIDGET_KEYS.length]!,
    );
    expect(dashboardLayoutProblem([tab("today", tooMany)])).toEqual({
      code: "TOO_MANY_WIDGETS",
      tabId: "today",
    });
  });

  it("stores cleaned names and drops widgets the registry no longer has", () => {
    const stored = cleanDashboardLayout([
      tab("t-mine", ["doNow"], { name: "  Siam   Steel " }),
    ]);
    expect(stored[0]!.name).toBe("Siam Steel");
    expect(
      sameDashboardLayout(stored, [
        tab("t-mine", ["doNow"], { name: "Siam Steel" }),
      ]),
    ).toBe(true);
    expect(
      knownDashboardLayout([
        tab("today", ["doNow", "retiredWidget"]),
        tab("Bad Id"),
      ]),
    ).toEqual([tab("today", ["doNow"])]);
  });
});
