import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { thailandDefaults } from "../../../../convex/model/hr/policy";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  access: {
    status: "READY",
    permissions: ["hr.self.access", "hr.team.review", "hr.requests.manage"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-10-12",
    identityKey: "org:user",
    sites: [],
  },
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : state.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/settings",
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import { hrRefs } from "@/lib/convex/hrApi";
import { PayslipSettings } from "./PayslipSettings";

const envelope = (value: unknown) => ({ ok: true, value });
const policy = () => ({
  ok: true,
  draft: {
    config: thailandDefaults(),
    effectiveDate: "2026-10-12",
    version: 0,
    preset: "TH_LPA_MINIMUM_2026_10_11",
  },
  active: null,
  blockers: [],
});
let testActor = 0;
beforeEach(() => {
  // Recovery belongs to the actor across remounts. Separate cases represent
  // separate actors so an intentionally uncertain command cannot lock them.
  state.access.identityKey = `org:user-${++testActor}`;
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/settings");
  state.query.mockReset();
  state.mutation.mockReset();
  for (const ref of [hrRefs.savePolicyDraft, hrRefs.activatePolicy])
    registerTestMutation(ref, (args) =>
      state.mutation(getFunctionName(ref), args),
    );
  state.access.permissions = [
    "hr.self.access",
    "hr.team.review",
    "hr.requests.manage",
  ];
  state.mutation.mockResolvedValue(envelope({ written: true, version: 1 }));
});
afterEach(cleanup);

it("saves a draft without turning payslips on", async () => {
  state.query.mockReturnValue(envelope(policy()));
  renderWithIntl(<PayslipSettings />, { locale: "en" });
  const minutes = screen.getByLabelText(/Fresh verification window/);
  expect(minutes).toHaveValue(5);
  expect(
    screen.getByRole("button", { name: "Activate saved draft" }),
  ).toBeDisabled();
  fireEvent.change(minutes, { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(state.mutation).not.toHaveBeenCalled();
  fireEvent.change(minutes, { target: { value: "10" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation).toHaveBeenCalledWith(
    "hr/policies:saveDraft",
    expect.objectContaining({
      capability: "PAYSLIPS",
      expectedVersion: 0,
      config: expect.objectContaining({ verificationMinutes: 10 }),
    }),
  );
});
it("activates only a saved draft after HR confirms coverage and benefits", async () => {
  state.query.mockReturnValue(
    envelope({ ...policy(), draft: { ...policy().draft, version: 2 } }),
  );
  renderWithIntl(<PayslipSettings />, { locale: "en" });
  const activate = screen.getByRole("button", { name: "Activate saved draft" });
  expect(activate).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I confirmed this policy applies/));
  expect(activate).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I reviewed existing benefits/));
  expect(activate).toBeEnabled();
  fireEvent.click(activate);
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]?.[0]).toBe("hr/policies:activate");
  expect(state.mutation.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      expectedVersion: 2,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    }),
  );
});
