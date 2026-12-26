import { screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useContext } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

const SELF = "hr.self.access";
const REVIEW = "hr.team.review";
const state = vi.hoisted(() => ({
  pathname: "/hr/today",
  hr: {} as Record<string, unknown>,
  granted: [] as string[],
  answer: { status: "pending" } as unknown,
  asked: [] as unknown[],
}));

vi.mock("convex/react", () => ({
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    if (args === "skip") return { status: "pending" };
    state.asked.push([getFunctionName(query), args]);
    return state.answer;
  },
}));
vi.mock("@/i18n/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.hr,
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
  useWorkspace: () => ({ authenticated: false, permissionsReady: true }),
}));
vi.mock("@/components/providers/AiUsageAccessProvider", () => ({
  useAiUsageAccess: () => ({ status: "READY", permissions: [] }),
}));
vi.mock("@/components/providers/CustomerNavigationAccessProvider", () => ({
  useCustomerNavigationAccess: () => ({ loading: false }),
}));
vi.mock("@/features/purchasing/PurchasingGate", () => ({
  usePurchasingAccess: () => undefined,
}));
vi.mock("@/components/shell/search/useGrantedPermissions", () => ({
  useGrantedPermissions: () => state.granted,
}));

import { DESKTOP_NAVIGATION } from "@/lib/navigation";

import { ApprovalsCount } from "./ApprovalsCount";
import { StandsInForTime, useEntryCount } from "./entryCounts";
import { useVisibleNavigation } from "./useVisibleNavigation";

function Probe() {
  const { sections } = useVisibleNavigation();
  const hr = sections.find((section) => section.labelKey === "sectionHr");
  const standsIn = useContext(StandsInForTime);
  return (
    <>
      <output aria-label="number">
        {useEntryCount("hr.approvals") ?? "none"}
      </output>
      <output aria-label="menu">
        {hr?.items.map((item) => item.key).join(" ")}
      </output>
      <output aria-label="stands in">
        {standsIn === undefined ? "asking" : standsIn ? "yes" : "no"}
      </output>
    </>
  );
}
const waiting = (value: unknown) => ({
  status: "success",
  data: { ok: true, value: { ok: true, waiting: value } },
});
const as = (...codes: string[]) => {
  state.granted = codes;
  state.hr = {
    status: "READY",
    timezoneSupported: true,
    permissions: codes,
    today: "2026-12-23",
  };
};
const show = () =>
  renderWithIntl(
    <ApprovalsCount>
      <Probe />
    </ApprovalsCount>,
    { locale: "en", workspace: false },
  );
const number = () => screen.getByLabelText("number").textContent;
const menu = () => screen.getByLabelText("menu").textContent!.split(" ");

beforeEach(() => {
  Object.assign(state, {
    pathname: "/hr/today",
    answer: { status: "pending" },
    asked: [],
  });
  as(SELF, REVIEW);
});

describe("how many decisions wait", () => {
  it.each([
    ["a number", waiting(3), "3"],
    ["more than can be counted", waiting("MANY"), "99+"],
    ["nothing", waiting(0), "none"],
    ["not known", waiting("UNKNOWN"), "none"],
    ["still asking", { status: "pending" }, "none"],
    ["refused", { status: "success", data: { ok: false } }, "none"],
    ["failed", { status: "error", error: new Error("down") }, "none"],
  ])("%s", (_case, answer, shown) => {
    state.answer = answer;
    show();
    expect(number()).toBe(shown);
  });

  it("is asked for the organization's day, and only with HR access", () => {
    show().unmount();
    expect(new Set(state.asked.map((asked) => JSON.stringify(asked)))).toEqual(
      new Set([JSON.stringify(["hr/inbox:count", { today: "2026-12-23" }])]),
    );
    state.asked = [];
    as("inventory.read");
    show();
    expect(state.asked).toEqual([]);
  });
});

describe("Approvals in the menu", () => {
  it("is always there for a reviewer", () => {
    show();
    expect(menu()).toContain("hr.approvals");
  });

  it("comes for a stand-in while something waits, in its usual place", () => {
    as(SELF);
    const first = show();
    const before = menu();
    first.unmount();
    expect(before).not.toContain("hr.approvals");

    state.answer = waiting(1);
    show();
    expect(menu()).toEqual(
      DESKTOP_NAVIGATION.find((section) => section.labelKey === "sectionHr")!
        .items.map((item) => item.key)
        .filter((key) => key === "hr.approvals" || before.includes(key)),
    );
    expect(menu()).toContain("hr.approvals");
  });

  it("stays while a stand-in is on its page, after the last decision", () => {
    as(SELF);
    state.answer = waiting(0);
    state.pathname = "/hr/approvals";
    show();
    expect(menu()).toContain("hr.approvals");
    expect(number()).toBe("none");
  });

  it("does not come to somebody without HR", () => {
    as("inventory.read");
    state.answer = waiting(4);
    state.pathname = "/hr/approvals";
    show();
    expect(screen.getByLabelText("menu")).toBeEmptyDOMElement();
  });
});

describe("Team today in the menu", () => {
  const away = (standsInForTime?: true) => ({
    status: "success",
    data: {
      ok: true,
      value: {
        ok: true,
        waiting: 0,
        ...(standsInForTime && { standsInForTime }),
      },
    },
  });
  it("comes for a stand-in while they look after the team, in its usual place", () => {
    as(SELF);
    state.answer = away();
    const first = show();
    const before = menu();
    first.unmount();
    expect(before).not.toContain("hr.team");

    state.answer = away(true);
    show();
    expect(menu()).toEqual(
      DESKTOP_NAVIGATION.find((section) => section.labelKey === "sectionHr")!
        .items.map((item) => item.key)
        .filter((key) => key === "hr.team" || before.includes(key)),
    );
    expect(menu()).toContain("hr.team");
    // Nothing waits, so nothing else comes with it.
    expect(menu()).not.toContain("hr.approvals");
  });

  it.each([
    ["the server did not say yet", { status: "pending" }, "asking"],
    [
      "it could not be told",
      { status: "error", error: new Error("down") },
      "no",
    ],
    ["nobody left them a team", away(), "no"],
    ["somebody did", away(true), "yes"],
  ])("is known to a page: %s", (_case, answer, known) => {
    as(SELF);
    state.answer = answer;
    show();
    expect(screen.getByLabelText("stands in")).toHaveTextContent(known);
  });

  it("is a plain no for whoever is not asked about", () => {
    as("inventory.read");
    show();
    expect(screen.getByLabelText("stands in")).toHaveTextContent("no");
  });
});
