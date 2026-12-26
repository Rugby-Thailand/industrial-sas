import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { thailandDefaults } from "../../../convex/model/hr/policy";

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
import { HrPolicySettings } from "./HrPolicySettings";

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
  sources: [],
  blockers: [],
  employees: [],
});
let testActor = 0;
beforeEach(() => {
  // Recovery belongs to the actor across remounts. Separate cases represent
  // separate actors so an intentionally uncertain command cannot lock them.
  state.access.identityKey = `org:user-${++testActor}`;
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/settings");
  state.query.mockReset();
  state.mutation.mockReset();
  for (const ref of [
    hrRefs.savePolicyDraft,
    hrRefs.activatePolicy,
    hrRefs.confirmCarryover,
    hrRefs.reconcileLeaveOpening,
  ])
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

it("prefills Thai defaults but saving never activates a workflow", async () => {
  state.query.mockReturnValue(envelope(policy()));
  renderWithIntl(<HrPolicySettings />, { locale: "en" });
  expect(
    screen.getByLabelText(/Annual leave days per service year/),
  ).toHaveValue(6);
  expect(screen.getByLabelText(/Maternity days per pregnancy/)).toHaveValue(
    120,
  );
  expect(
    screen.getByRole("button", { name: "Activate saved draft" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]?.[0]).toBe("hr/policies:saveDraft");
  expect(state.mutation.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      capability: "LEAVE",
      expectedVersion: 0,
      config: expect.objectContaining({
        annualDays: 6,
        maternityDays: 120,
        maternityPaidDays: 60,
      }),
    }),
  );
  expect(
    screen.getByRole("button", { name: "Activate saved draft" }),
  ).toBeDisabled();
});
it("rejects below-minimum values before sending a draft", async () => {
  state.query.mockReturnValue(envelope(policy()));
  renderWithIntl(<HrPolicySettings />, { locale: "en" });
  fireEvent.change(
    screen.getByLabelText(/Annual leave days per service year/),
    { target: { value: "5" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(
    screen.getByText(
      "Check required dates, whole-day values and the legal minimums.",
    ),
  ).toBeInTheDocument();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("requires explicit opening usage instead of assuming an unused balance", () => {
  const value = policy();
  const employee = {
    id: "employee",
    code: "EMP-1",
    displayName: "Employee One",
    warehouseId: "site",
    employmentStartDate: "2024-10-12",
    accounts: [],
  };
  state.query.mockReturnValue(
    envelope({
      ...value,
      employees: [employee],
      blockers: ["OPENING_REQUIRED:EMP-1:ANNUAL"],
    }),
  );
  renderWithIntl(<HrPolicySettings />, { locale: "en" });
  const disclosure = screen.getByText("Reconcile opening leave balances");
  fireEvent.click(disclosure);
  expect(screen.getByLabelText(/Granted days/)).toHaveValue(null);
  expect(screen.getByLabelText(/Used days/)).toHaveValue(null);
  expect(screen.getByLabelText(/Pending reserved days/)).toHaveValue(null);
  fireEvent.click(
    screen.getByRole("button", { name: "Save reconciled balance" }),
  );
  expect(state.mutation).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Activate saved draft" }),
  ).toBeDisabled();
});
it("activates only a saved draft after HR confirms coverage and benefits", async () => {
  state.query.mockReturnValue(
    envelope({ ...policy(), draft: { ...policy().draft, version: 2 } }),
  );
  renderWithIntl(<HrPolicySettings />, { locale: "en" });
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
it("loads the selected opening date before choosing a later hire and never carries the earlier account version", async () => {
  const asOf = "2028-01-02";
  state.query.mockImplementation((_name, args) =>
    envelope({
      ...policy(),
      employees:
        args?.readinessAsOf === asOf
          ? [
              {
                id: "later",
                code: "NEW",
                displayName: "Later hire",
                accounts: [],
              },
            ]
          : [
              {
                id: "original",
                code: "EMP",
                displayName: "Original hire",
                accounts: [
                  {
                    type: "ANNUAL",
                    asOf: "2026-10-12",
                    granted: 9,
                    baseGrant: 6,
                    used: 1,
                    reserved: 0,
                    paidUsed: 1,
                    paidReserved: 0,
                    sourceReference: "Earlier signed account",
                    version: 7,
                  },
                ],
              },
            ],
    }),
  );
  state.mutation.mockResolvedValue(envelope({ written: true, version: 1 }));
  renderWithIntl(<HrPolicySettings />, { locale: "en" });
  fireEvent.click(screen.getByText("Reconcile opening leave balances"));
  expect(screen.getByLabelText(/Granted days/)).toHaveValue(9);
  fireEvent.change(screen.getByLabelText(/Reconciled through/), {
    target: { value: asOf },
  });
  expect(screen.getByText(/NEW · Later hire/)).toBeInTheDocument();
  expect(screen.getByLabelText(/Granted days/)).toHaveValue(null);
  for (const [label, value] of [
    [/Granted days/, "6"],
    [/Used days/, "0"],
    [/Pending reserved days/, "0"],
    [/Paid days already used/, "0"],
    [/Paid days reserved/, "0"],
    [/Annual days granted for this service year/, "6"],
    [/Source \/ HR record reference/, "Signed new period"],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(
    screen.getByRole("button", { name: "Save reconciled balance" }),
  );
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith(
      "hr/policies:reconcileOpening",
      expect.objectContaining({
        employeeId: "later",
        expectedVersion: 0,
        asOf,
      }),
    ),
  );
  expect(state.query).toHaveBeenCalledWith("hr/policies:current", {
    capability: "LEAVE",
    readinessAsOf: asOf,
  });
});

it("shows both annual periods and requires HR to choose how the signed opening treats carryover", async () => {
  state.query.mockImplementation((name: string, args) =>
    name === "hr/policies:carryoverReview"
      ? envelope({
          ok: true,
          review: {
            accountId: "annual27",
            previousId: "annual26",
            version: 2,
            previousVersion: 3,
            currentStart: "2027-01-01",
            previousStart: "2026-01-01",
            currentGranted: 12,
            unused: 6,
            source: "Signed register",
            canConfirmIncluded: true,
          },
        })
      : envelope({
          ...policy(),
          employees: [
            {
              id: "employee-1",
              code: "E1",
              displayName: "Employee",
              accounts: [
                {
                  _id: args?.readinessAsOf ? "annual27" : "annual26",
                  type: "ANNUAL",
                  granted: 12,
                  baseGrant: 6,
                  used: 0,
                  reserved: 0,
                  paidUsed: 0,
                  paidReserved: 0,
                  version: 2,
                  sourceReference: "Signed register",
                },
              ],
            },
          ],
        }),
  );
  renderWithIntl(<HrPolicySettings />, { locale: "en" });
  fireEvent.click(
    screen.getByRole("button", { name: "Reconcile opening leave balances" }),
  );
  expect(screen.queryByText(/The year starting 2026-01-01/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Reconciled through/), {
    target: { value: "2027-01-01" },
  });
  expect(screen.getByText(/The year starting 2026-01-01/)).toHaveTextContent(
    "2027-01-01",
  );
  expect(state.mutation).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Confirm the opening already includes 6 days",
    }),
  );
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith(
      "hr/policies:confirmCarryover",
      expect.objectContaining({
        included: true,
        expectedVersion: 2,
        expectedPreviousVersion: 3,
      }),
    ),
  );
});
