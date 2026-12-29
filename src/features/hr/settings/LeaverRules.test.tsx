import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  policy: {} as Record<string, unknown>,
  save: vi.fn(),
  can: false,
}));
vi.mock("convex/react", () => ({
  useQuery: () => ({ ok: true, requestId: "q", value: state.policy }),
  useMutation: getTestMutation,
}));
vi.mock("@/hooks/useCan", () => ({ useCan: () => state.can }));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org-a:user-a",
    today: "2026-12-26",
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { LeaverRules } from "./LeaverRules";

const others = {
  probationDays: 119,
  maleRetirementAge: 60,
  femaleRetirementAge: 55,
  socialSecurityAge: 60,
  noticeDays: 30,
};
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <LeaverRules />
    </NavigationGuardProvider>,
    { locale: "en", preserveProviders: true },
  );
const slider = () =>
  screen.getByRole("slider", { name: "Access closes after the last day" });
const save = () => screen.getByRole("button", { name: "Save" });

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.savePeoplePolicy, state.save);
  sessionStorage.clear();
  state.can = false;
  state.policy = {
    ...others,
    leaverAccessDays: 0,
    leaverAccessFrom: null,
    version: 0,
  };
  state.save.mockResolvedValue({
    ok: true,
    value: { written: true, documentId: "p" },
  });
});

it("closes access by itself, and only asks after how many days", async () => {
  show();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(slider()).toHaveAttribute("aria-valuetext", "Same day");
  expect(save()).toHaveAccessibleDescription("Nothing changed yet");
  fireEvent.change(slider(), { target: { value: "7" } });
  expect(slider()).toHaveAttribute("aria-valuetext", "7 days");
  fireEvent.click(save());
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toEqual({
    requestId: expect.any(String),
    expectedVersion: 0,
    ...others,
    leaverAccessDays: 7,
  });
});

it("keeps the date chosen before, for people who left then", async () => {
  state.policy = {
    ...others,
    leaverAccessDays: 45,
    leaverAccessFrom: "2026-10-01",
    version: 6,
  };
  show();
  expect(slider()).toHaveAttribute("aria-valuetext", "45 days");
  fireEvent.change(slider(), { target: { value: "0" } });
  fireEvent.click(save());
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toEqual({
    requestId: expect.any(String),
    expectedVersion: 6,
    ...others,
    leaverAccessDays: 0,
    leaverAccessFrom: "2026-10-01",
  });
});

it("opens the Access page only for somebody who may see it", () => {
  const view = show();
  expect(screen.queryByRole("link")).toBeNull();
  view.unmount();
  state.can = true;
  show();
  expect(
    screen.getByRole("link", { name: /Remove others on the Access page/ }),
  ).toHaveAttribute("href", "/access");
});
