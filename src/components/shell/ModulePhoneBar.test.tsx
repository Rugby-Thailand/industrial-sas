import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as Navigation from "@/lib/navigation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  mobile: true,
  settled: true,
  keyboard: false,
  pathname: "/hr/today",
  search: "",
  granted: [] as string[],
  standsIn: false,
}));

vi.mock("@/components/ui/sidebar", () => ({
  useSidebar: () => ({ isMobile: state.mobile }),
}));
vi.mock("@/hooks/useKeyboardOpen", () => ({
  useKeyboardOpen: () => state.keyboard,
}));
vi.mock("@/lib/deepLink", () => ({
  useQueryParams: () => new URLSearchParams(state.search),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => state.pathname,
  Link: ({ href, ...props }: { readonly href: string }) => (
    <a {...props} href={href} />
  ),
}));
vi.mock("@/components/shell/useVisibleNavigation", async () => {
  const navigation =
    await vi.importActual<typeof Navigation>("@/lib/navigation");
  return {
    useVisibleNavigation: () => ({
      settled: state.settled,
      showHome: true,
      sections: [
        ...navigation.visibleDesktopNavigation(state.granted).map((section) =>
          // `useVisibleNavigation` adds it while something waits for them.
          state.standsIn && section.labelKey === "sectionHr"
            ? {
                ...section,
                items: navigation.DESKTOP_NAVIGATION.flatMap((all) =>
                  all.items.filter(
                    (item) =>
                      item.key === "hr.approvals" ||
                      section.items.includes(item),
                  ),
                ),
              }
            : section,
        ),
        {
          ...navigation.PURCHASING_NAVIGATION,
          items: navigation.PURCHASING_NAVIGATION.items.filter((item) =>
            navigation.hasNavigationPermission(
              item.permissionCodes,
              state.granted,
              item.permissionMode,
            ),
          ),
        },
      ],
    }),
  };
});

import { EntryCounts } from "./entryCounts";
import { ModulePhoneBar } from "./ModulePhoneBar";

const HR = ["hr.self.access", "hr.team.review"];
const PURCHASING = ["procurement.request.own", "procurement.approval.decide"];

function show(counts: Readonly<Record<string, number>> = {}) {
  return renderWithIntl(
    <EntryCounts.Provider value={counts}>
      <ModulePhoneBar />
    </EntryCounts.Provider>,
    { locale: "en", workspace: false },
  );
}
const bar = () => screen.queryByRole("navigation");
const row = () => document.querySelector("[data-module-bar]");
const names = () =>
  within(bar()!)
    .getAllByRole("link")
    .map((link) => link.textContent);
const current = () =>
  within(bar()!)
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent);

beforeEach(() => {
  Object.assign(state, {
    mobile: true,
    settled: true,
    keyboard: false,
    pathname: "/hr/today",
    search: "",
    granted: [...HR, ...PURCHASING],
    standsIn: false,
  });
});
afterEach(() => vi.restoreAllMocks());

describe("the phone's bottom bar", () => {
  it("changes with the module and names it", () => {
    const first = show();
    expect(bar()).toHaveAccessibleName("HR menu");
    expect(names()).toEqual(["Today", "Team", "Approvals", "Requests", "Me"]);
    expect(current()).toEqual(["Today"]);
    first.unmount();

    state.pathname = "/purchasing";
    show();
    expect(bar()).toHaveAccessibleName("Purchasing menu");
    expect(names()).toEqual(["Requests", "Approvals"]);
    expect(current()).toEqual(["Requests"]);
  });

  it("slides the mark on arrival and clears it when the keyboard opens", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({ matches: query.includes("no-preference") }) as MediaQueryList,
    );
    const view = renderWithIntl(<ModulePhoneBar />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    const links = within(bar()!).getAllByRole("link");
    links.forEach((link, index) => {
      Object.assign(link.firstElementChild!, {
        animate,
        getBoundingClientRect: () => ({ left: index * 78, width: 28 }),
      });
    });
    state.pathname = "/hr/leave/request-1";
    view.rerender(<ModulePhoneBar />);
    expect(current()).toEqual(["Requests"]);
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [{ transform: "translateX(-234px) scaleX(1)" }, { transform: "none" }],
      expect.any(Object),
    );
    state.keyboard = true;
    view.rerender(<ModulePhoneBar />);
    expect(cancel).toHaveBeenCalledOnce();
    expect(bar()).toBeNull();
  });

  it("marks the place the page belongs to, by its queue or the entry that covers it", () => {
    state.pathname = "/hr/leave/request-1";
    const first = show();
    expect(current()).toEqual(["Requests"]);
    first.unmount();

    state.pathname = "/purchasing/orders/order-1";
    state.search = "view=approvals";
    const second = show();
    expect(current()).toEqual([]);
    second.unmount();

    state.pathname = "/purchasing";
    show();
    expect(current()).toEqual(["Approvals"]);
  });

  it.each([
    ["Home", { pathname: "/dashboard" }],
    [
      "a module with one place",
      { pathname: "/purchasing", granted: ["procurement.request.own"] },
    ],
    ["the keyboard", { keyboard: true }],
  ])("leaves the page the whole height for %s", (_case, overrides) => {
    Object.assign(state, overrides);
    show();
    expect(row()).toBeNull();
  });

  it.each([
    ["while access loads", { settled: false }],
    ["until the screen's width is known", { mobile: false }],
  ])("holds its place, empty, %s", (_case, overrides) => {
    Object.assign(state, overrides);
    show();
    expect(bar()).toBeNull();
    expect(row()).toHaveAttribute("aria-hidden", "true");
    expect(row()).toHaveClass("lg:hidden");
  });

  it("draws a waiting number beside its icon and says it", () => {
    show({ "hr.approvals": 3, "hr.team": 0, "hr.requests": 250 });
    expect(names()).toEqual([
      "Today",
      "Team",
      "3Approvals 3 waiting",
      "99+Requests 99+ waiting",
      "Me",
    ]);
    expect(
      screen.getByRole("link", { name: /^Approvals/ }),
    ).toHaveAccessibleName("Approvals 3 waiting");
  });

  it("gives staff who decide for somebody else a place for it", () => {
    state.granted = ["hr.self.access"];
    state.standsIn = true;
    show({ "hr.approvals": 1 });
    expect(names()).toEqual([
      "Today",
      "1Approvals 1 waiting",
      "Requests",
      "Pay",
      "Me",
    ]);
  });

  it("draws no number while nothing supplies one", () => {
    act(() => {
      renderWithIntl(<ModulePhoneBar />, { locale: "en", workspace: false });
    });
    expect(names().join("")).not.toMatch(/\d/);
  });
});
