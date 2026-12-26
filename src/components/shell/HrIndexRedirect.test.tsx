import { screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import type * as Navigation from "@/lib/navigation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  granted: [] as string[],
  settled: true,
  replace: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("@/components/shell/useVisibleNavigation", async () => {
  const { visibleDesktopNavigation } =
    await vi.importActual<typeof Navigation>("@/lib/navigation");
  return {
    useVisibleNavigation: () => ({
      sections: visibleDesktopNavigation(state.granted),
      settled: state.settled,
    }),
  };
});

import { HrIndexRedirect } from "./HrIndexRedirect";

const show = () =>
  renderWithIntl(<HrIndexRedirect />, { locale: "en", workspace: false });

beforeEach(() => {
  state.granted = [];
  state.settled = true;
  state.replace.mockReset();
});

it.each([
  ["staff", ["hr.self.access"]],
  [
    "an HR manager",
    ["hr.self.access", "hr.people.read", "hr.rules.manage", "hr.period.close"],
  ],
])("opens HR on Today for %s", (_who, granted) => {
  state.granted = granted;
  // Other modules' access may still be loading.
  state.settled = false;
  show();
  expect(state.replace).toHaveBeenCalledExactlyOnceWith("/hr/today");
});

it("sends somebody without their own HR pages to the first entry they have", () => {
  state.granted = ["access.roles.read"];
  show();
  expect(state.replace).toHaveBeenCalledExactlyOnceWith("/access");
});

it("waits for access before it decides", () => {
  state.settled = false;
  show();
  expect(state.replace).not.toHaveBeenCalled();
  expect(screen.getByTestId("route-loading")).toBeInTheDocument();
});
