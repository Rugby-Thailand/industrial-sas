import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { guardedNavigate } from "@/lib/navigationGuard";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { thailandDefaults } from "../../../convex/model/hr/policy";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  preview: vi.fn(),
  access: {
    status: "READY",
    permissions: ["hr.self.access", "hr.team.review", "hr.admin.manage"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-10-12",
    identityKey: "org:user",
    sites: [],
  },
}));
vi.mock("convex/react", () => ({
  useConvex: () => ({
    query: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      state.preview(getFunctionName(ref), args),
  }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : state.query(getFunctionName(ref), args),
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
      state.mutation(getFunctionName(ref), args),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/leave",
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import { HrPolicySettings } from "./HrPolicySettings";
import { HrLeaveScreen } from "./LeaveScreen";
import { HrLeaveDetailScreen } from "./LeaveDetailScreen";
import {
  HrLeaveReviewScreen,
  HrLeaveReviewDetailScreen,
} from "./LeaveReviewScreen";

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
const leave = () => ({
  ok: true,
  employeeId: "employee-1",
  today: "2026-10-12",
  active: null,
  accounts: [],
  requests: [],
  requestsComplete: true,
  gate: "POLICY_NOT_ACTIVE",
  types: ["ANNUAL", "SICK", "PERSONAL"],
});
const request = (type = "ANNUAL") => ({
  _id: "request-1",
  employeeId: "employee-1",
  type,
  from: "2026-10-20",
  to: "2026-10-20",
  days: 1,
  paidDays: 1,
  payPercent: 100,
  reason: "Family appointment",
  status: "PENDING",
  version: 1,
  evidence: "",
  history: [],
  dates: ["2026-10-20"],
  employeeName: "Employee One",
  employeeCode: "EMP-1",
});
let testActor = 0;
beforeEach(() => {
  // Recovery belongs to the actor across remounts. Separate cases represent
  // separate actors so an intentionally uncertain command cannot lock them.
  state.access.identityKey = `org:user-${++testActor}`;
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/leave");
  state.query.mockReset();
  state.mutation.mockReset();
  state.preview.mockReset();
  state.preview.mockResolvedValue(envelope(chargePreview()));
  state.access.permissions = [
    "hr.self.access",
    "hr.team.review",
    "hr.admin.manage",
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
it("keeps leave requests gated and displays no synthetic balances", () => {
  state.query.mockReturnValue(envelope(leave()));
  renderWithIntl(<HrLeaveScreen />, { locale: "en" });
  expect(screen.getByTestId("hr-leave-gate")).toBeInTheDocument();
  expect(
    screen.getByText("HR has not reconciled your leave accounts."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Submit request" }),
  ).not.toBeInTheDocument();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("preserves the Thai leave timeline order, saved instants and fallback status", () => {
  const instant = "2026-12-31T18:30:00.000Z";
  const at = Date.parse(instant);
  state.query.mockReturnValue(
    envelope({
      ...leave(),
      requests: [
        {
          ...request(),
          history: [
            { action: "SUBMITTED", at },
            { action: "LEGACY_EVENT", at, reason: "บันทึกเดิม" },
          ],
        },
      ],
    }),
  );
  renderWithIntl(<HrLeaveScreen />, { locale: "th" });
  const summary = screen.getByText("ประวัติคำขอ", { selector: "summary" });
  fireEvent.click(summary);
  const list = within(summary.closest("details")!).getByRole("list");
  const [submitted, legacy] = within(list).getAllByRole("listitem");
  expect(submitted).toHaveTextContent("ส่งคำขอ");
  expect(submitted?.querySelector("time")).toHaveAttribute("datetime", instant);
  expect(legacy).toHaveTextContent("รอตรวจ");
  expect(legacy).toHaveTextContent("บันทึกเดิม");
});

it("shows exhausted sick pay separately while keeping sick requests available", () => {
  const account = {
    type: "SICK",
    granted: 30,
    used: 32,
    reserved: 1,
    paidUsed: 30,
    paidReserved: 0,
    available: 0,
    paidAvailable: 0,
  };
  state.query.mockReturnValue(
    envelope({
      ...leave(),
      gate: null,
      active: { version: 1 },
      accounts: [account],
    }),
  );
  renderWithIntl(<HrLeaveScreen />, { locale: "en" });
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Preview leave charges" }),
  ).toBeEnabled();
  const card = screen
    .getByRole("heading", { name: "Sick leave" })
    .closest("section");
  expect(card).not.toBeNull();
  expect(
    within(card!).getByText("Paid days remaining").nextElementSibling,
  ).toHaveTextContent("0");
});
it("retries a lost leave submission with the same request ID and payload", async () => {
  state.query.mockReturnValue(
    envelope({ ...leave(), gate: null, active: { version: 1 } }),
  );
  state.mutation.mockRejectedValueOnce(new Error("Lost response"));
  renderWithIntl(<HrLeaveScreen />, { locale: "en" });
  fireEvent.change(screen.getByLabelText(/Start date/), {
    target: { value: "2026-10-20" },
  });
  fireEvent.change(screen.getByLabelText(/End date/), {
    target: { value: "2026-10-20" },
  });
  fireEvent.change(screen.getByLabelText(/Reason/), {
    target: { value: "Family appointment" },
  });
  await previewAndConfirm();
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  await waitFor(() => expect(screen.getByLabelText(/Reason/)).toBeDisabled());
  const command = state.mutation.mock.calls[0];
  const uncertain = await screen.findByTestId("hr-write-uncertain");
  fireEvent.click(within(uncertain).getByRole("button"));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  expect(state.mutation.mock.calls[1]).toEqual(command);
  await waitFor(() => expect(screen.getByLabelText(/Reason/)).toHaveValue(""));
});
/** One ready page of the paged leave review queue. */
const queuePage = (page: readonly unknown[]) => ({
  ok: true,
  status: "ready",
  page,
  isDone: true,
  continueCursor: "",
  scanned: page.length,
});
it("requires a reason for a returned annual request and cannot return statutory sick leave", () => {
  state.query.mockReturnValue(envelope(queuePage([request()])));
  const view = renderWithIntl(<HrLeaveReviewScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(
    screen.getByRole("button", { name: "Return with reason" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Decision reason/), {
    target: { value: "Please select scheduled days" },
  });
  expect(
    screen.getByRole("button", { name: "Return with reason" }),
  ).toBeEnabled();
  state.query.mockReturnValue(envelope(queuePage([request("SICK")])));
  view.rerender(<HrLeaveReviewScreen />);
  expect(
    screen.getByRole("button", { name: "Return with reason" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
});
it("does not query employee leave without self-service access", () => {
  state.access.permissions = [];
  renderWithIntl(<HrLeaveScreen />, { locale: "th" });
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
  expect(state.query).not.toHaveBeenCalled();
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
function reviewDetail(item: ReturnType<typeof request>) {
  return envelope({
    ok: true,
    request: item,
    employeeName: item.employeeName,
    employeeCode: item.employeeCode,
    canAdjust: false,
  });
}

it("opens the selected record through the review route without a self-service link", () => {
  const item = request();
  state.query.mockReturnValue(envelope(queuePage([item])));
  const queue = renderWithIntl(<HrLeaveReviewScreen />, { locale: "en" });
  expect(
    screen.getByRole("link", { name: "Open complete record" }),
  ).toHaveAttribute("href", "/hr/leave/review/request-1");
  expect(
    screen.queryByRole("link", { name: "View request and history" }),
  ).not.toBeInTheDocument();
  queue.unmount();

  state.query.mockReturnValue(reviewDetail(item));
  renderWithIntl(<HrLeaveReviewDetailScreen requestId={item._id} />, {
    locale: "en",
  });
  expect(
    screen.queryByRole("link", { name: "View request and history" }),
  ).not.toBeInTheDocument();
});

it("keeps decision feedback after approval and requires a fresh reason for keeping the leave", async () => {
  const item = request();
  state.query.mockReturnValue(reviewDetail(item));
  const view = renderWithIntl(
    <HrLeaveReviewDetailScreen requestId={item._id} />,
    {
      locale: "en",
      preserveProviders: true,
    },
  );
  fireEvent.change(screen.getByLabelText(/Decision reason/), {
    target: { value: "Approved by supervisor" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(await screen.findByText("Saved")).toBeInTheDocument();

  state.query.mockReturnValue(
    reviewDetail({ ...item, status: "APPROVED", version: 2 }),
  );
  view.rerender(<HrLeaveReviewDetailScreen requestId={item._id} />);
  expect(screen.getByText("Approved", { exact: true })).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Approve" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Saved")).toBeInTheDocument();

  state.query.mockReturnValue(
    reviewDetail({ ...item, status: "CANCELLATION_REQUESTED", version: 3 }),
  );
  view.rerender(<HrLeaveReviewDetailScreen requestId={item._id} />);
  expect(screen.getByLabelText(/Decision reason/)).toHaveValue("");
  expect(
    screen.getByRole("button", { name: "Keep approved leave" }),
  ).toBeDisabled();
});

it("does not carry a decision draft to a different selected leave request", async () => {
  const first = request();
  const second = { ...request(), _id: "request-2", version: 7 };
  state.query.mockReturnValue(reviewDetail(first));
  const view = renderWithIntl(
    <HrLeaveReviewDetailScreen requestId={first._id} />,
    {
      locale: "en",
      preserveProviders: true,
    },
  );
  fireEvent.change(screen.getByLabelText(/Decision reason/), {
    target: { value: "Draft for the first employee" },
  });
  state.query.mockReturnValue(reviewDetail(second));
  view.rerender(<HrLeaveReviewDetailScreen requestId={second._id} />);
  expect(screen.getByLabelText(/Decision reason/)).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(await screen.findByText("Saved")).toBeInTheDocument();
  expect(state.mutation).toHaveBeenCalledWith("hr/leave:decide", {
    requestId: expect.any(String),
    leaveRequestId: second._id,
    expectedVersion: 7,
    decision: "APPROVE",
  });
});

it("restores only explicitly selected approved dates through the audited HR API", async () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      request: {
        ...request(),
        status: "APPROVED",
        dates: ["2026-10-20", "2026-10-21"],
        to: "2026-10-21",
        days: 2,
        paidDays: 2,
      },
      employeeName: "Employee One",
      employeeCode: "EMP-1",
      canAdjust: true,
    }),
  );
  renderWithIntl(<HrLeaveReviewDetailScreen requestId="request-1" />, {
    locale: "en",
  });
  expect(
    screen.queryByRole("button", { name: "Approve" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("checkbox")[0]!);
  fireEvent.change(screen.getByLabelText(/Decision reason/), {
    target: { value: "Employee returned to work" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save audited adjustment" }),
  );
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]?.[0]).toBe("hr/leave:adjust");
  expect(state.mutation.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      leaveRequestId: "request-1",
      expectedVersion: 1,
      restoreDates: ["2026-10-20"],
      reason: "Employee returned to work",
    }),
  );
});

function chargePreview(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    previewHash: "preview-1",
    type: "ANNUAL",
    dates: ["2026-10-20"],
    days: 1,
    paidDays: 1,
    payPercent: 100,
    daySnapshots: [],
    policyVersionId: "policy-1",
    ...overrides,
  };
}
function fillLeave() {
  fireEvent.change(screen.getByLabelText(/Start date/), {
    target: { value: "2026-10-20" },
  });
  fireEvent.change(screen.getByLabelText(/End date/), {
    target: { value: "2026-10-20" },
  });
  fireEvent.change(screen.getByLabelText(/Reason/), {
    target: { value: "Family appointment" },
  });
}
async function previewAndConfirm() {
  fireEvent.click(
    screen.getByRole("button", { name: "Preview leave charges" }),
  );
  const confirm = await screen.findByLabelText(
    "I checked the charged dates and pay.",
  );
  fireEvent.click(confirm);
}
function openLeave() {
  state.query.mockReturnValue(
    envelope({ ...leave(), gate: null, active: { version: 1 } }),
  );
  renderWithIntl(<HrLeaveScreen />, { locale: "en" });
  fillLeave();
}
it("requires an explicit server charge preview and confirmation before reserving leave", async () => {
  openLeave();
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
  expect(state.mutation).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Preview leave charges" }),
  );
  const confirm = await screen.findByLabelText(
    "I checked the charged dates and pay.",
  );
  expect(state.preview).toHaveBeenCalledWith("hr/leave:preview", {
    type: "ANNUAL",
    from: "2026-10-20",
    to: "2026-10-20",
    reason: "Family appointment",
  });
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
  expect(
    within(screen.getByTestId("hr-leave-preview")).getByText("2026-10-20"),
  ).toBeInTheDocument();
  fireEvent.click(confirm);
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith(
      "hr/leave:submit",
      expect.objectContaining({ expectedPreviewHash: "preview-1" }),
    ),
  );
});
it("discards a confirmed preview after any draft change", async () => {
  openLeave();
  await previewAndConfirm();
  expect(screen.getByRole("button", { name: "Submit request" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText(/Evidence \/ medical explanation/), {
    target: { value: "Updated explanation" },
  });
  expect(screen.queryByTestId("hr-leave-preview")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("ignores a late preview for an older draft", async () => {
  let resolve!: (value: unknown) => void;
  state.preview.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  openLeave();
  fireEvent.click(
    screen.getByRole("button", { name: "Preview leave charges" }),
  );
  fireEvent.change(screen.getByLabelText(/Reason/), {
    target: { value: "Changed appointment" },
  });
  resolve(envelope(chargePreview()));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Preview leave charges" }),
    ).toBeEnabled(),
  );
  expect(screen.queryByTestId("hr-leave-preview")).not.toBeInTheDocument();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("requires a new preview after the server refuses stale calculated charges", async () => {
  openLeave();
  state.mutation.mockResolvedValueOnce(
    envelope({ written: false, error: { code: "LEAVE_PREVIEW_STALE" } }),
  );
  await previewAndConfirm();
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  await screen.findByText(
    "Your policy, balance or schedule changed. Preview again before submitting.",
  );
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
  expect(screen.queryByTestId("hr-leave-preview")).not.toBeInTheDocument();
});
it("prepares the allowance for the selected leave date and keeps the draft for another preview", async () => {
  openLeave();
  state.preview.mockResolvedValueOnce(
    envelope({ ok: false, code: "OPENING_BALANCE_REQUIRED" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Preview leave charges" }),
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Prepare allowance for 2026-10-20",
    }),
  );
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith(
      "hr/leave:renewEntitlements",
      expect.objectContaining({ asOf: "2026-10-20" }),
    ),
  );
  expect(screen.getByLabelText(/Start date/)).toHaveValue("2026-10-20");
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
});
it("shows the split-period refusal without sending a mutation", async () => {
  openLeave();
  state.preview.mockResolvedValueOnce(
    envelope({ ok: false, code: "LEAVE_SPLIT_PERIOD_REQUIRED" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Preview leave charges" }),
  );
  await screen.findByText(
    "These dates cross a leave entitlement period. Split them into separate requests.",
  );
  expect(state.mutation).not.toHaveBeenCalled();
});
it("resubmits a returned request with its original ID, version and exact uncertain command", async () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      item: { ...request(), status: "RETURNED", version: 4 },
      today: "2026-10-12",
      revisions: [],
    }),
  );
  state.mutation.mockRejectedValueOnce(new Error("Lost response"));
  renderWithIntl(<HrLeaveDetailScreen requestId="request-1" />, {
    locale: "en",
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Edit returned request" }),
  );
  expect(screen.getByLabelText(/Reason/)).toHaveValue("Family appointment");
  await previewAndConfirm();
  expect(state.preview).toHaveBeenCalledWith(
    "hr/leave:preview",
    expect.objectContaining({
      leaveRequestId: "request-1",
      expectedVersion: 4,
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Resubmit returned request" }),
  );
  const uncertain = await screen.findByTestId("hr-write-uncertain");
  const command = state.mutation.mock.calls[0];
  expect(command).toEqual([
    "hr/leave:resubmit",
    expect.objectContaining({
      leaveRequestId: "request-1",
      expectedVersion: 4,
      expectedPreviewHash: "preview-1",
    }),
  ]);
  expect(screen.getByLabelText(/Reason/)).toBeDisabled();
  fireEvent.click(within(uncertain).getByRole("button"));
  await waitFor(() => expect(state.mutation.mock.calls[1]).toEqual(command));
});
it("loads an exact retained employee request and previous submitted snapshot independently of active policy", () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      item: request(),
      today: "2026-10-12",
      revisions: [
        {
          version: 1,
          archivedAt: 1,
          snapshot: {
            ...request(),
            reason: "Original submission",
            status: "RETURNED",
          },
        },
      ],
    }),
  );
  renderWithIntl(<HrLeaveDetailScreen requestId="request-1" />, {
    locale: "en",
  });
  expect(state.query).toHaveBeenCalledWith("hr/leave:selfDetail", {
    leaveRequestId: "request-1",
  });
  expect(screen.getByText("Original submission")).toBeInTheDocument();
  expect(screen.getByText("Version 1")).toBeInTheDocument();
  expect(
    state.query.mock.calls.every(([name]) => name !== "hr/policies:current"),
  ).toBe(true);
});
it("shows loading and refused exact-detail states and does not query when denied", () => {
  state.query.mockReturnValue(undefined);
  const view = renderWithIntl(<HrLeaveDetailScreen requestId="request-1" />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.queryByText("Family appointment")).not.toBeInTheDocument();
  state.query.mockReturnValue(envelope({ ok: false, code: "NOT_FOUND" }));
  view.rerender(<HrLeaveDetailScreen requestId="request-1" />);
  expect(screen.getByTestId("hr-error")).toBeInTheDocument();
  state.query.mockClear();
  state.access.permissions = [];
  view.rerender(<HrLeaveDetailScreen requestId="request-1" />);
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
  expect(state.query).not.toHaveBeenCalled();
});

it.each(["first submission", "returned resubmission"])(
  "blocks in-flight navigation but releases uncertain %s without discarding its retry",
  async (mode) => {
    let reject!: (error: Error) => void;
    state.mutation.mockReturnValueOnce(
      new Promise((_resolve, refuse) => {
        reject = refuse;
      }),
    );
    const returned = mode === "returned resubmission";
    state.query.mockReturnValue(
      returned
        ? envelope({
            ok: true,
            item: { ...request(), status: "RETURNED", version: 4 },
            today: "2026-10-12",
            revisions: [],
          })
        : envelope({ ...leave(), gate: null, active: { version: 1 } }),
    );
    renderWithIntl(
      <NavigationGuardProvider>
        {returned ? (
          <HrLeaveDetailScreen requestId="request-1" />
        ) : (
          <HrLeaveScreen />
        )}
      </NavigationGuardProvider>,
      { locale: "en" },
    );
    if (returned)
      fireEvent.click(
        screen.getByRole("button", { name: "Edit returned request" }),
      );
    else fillLeave();
    await previewAndConfirm();
    fireEvent.click(
      screen.getByRole("button", {
        name: returned ? "Resubmit returned request" : "Submit request",
      }),
    );
    await waitFor(() => expect(state.mutation).toHaveBeenCalledOnce());
    const leavePage = vi.fn();
    act(() => guardedNavigate(leavePage));
    expect(screen.getByTestId("navigation-guard-pending")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    const command = state.mutation.mock.calls[0];
    reject(new Error("Lost response"));
    const uncertain = await screen.findByTestId("hr-write-uncertain");
    // The uncertain draft no longer blocks leaving; its retry stays pinned.
    act(() => guardedNavigate(leavePage));
    await waitFor(() => expect(leavePage).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Reason/)).toBeDisabled();
    fireEvent.click(within(uncertain).getByRole("button"));
    await waitFor(() => expect(state.mutation.mock.calls[1]).toEqual(command));
  },
);

it("drops a confirmed preview and draft when the canonical employee link changes", async () => {
  state.query.mockReturnValue(
    envelope({ ...leave(), gate: null, active: { version: 1 } }),
  );
  const view = renderWithIntl(<HrLeaveScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  fillLeave();
  await previewAndConfirm();
  expect(screen.getByRole("button", { name: "Submit request" })).toBeEnabled();
  state.query.mockReturnValue(
    envelope({
      ...leave(),
      employeeId: "employee-2",
      gate: null,
      active: { version: 1 },
    }),
  );
  view.rerender(<HrLeaveScreen />);
  expect(screen.getByLabelText(/Reason/)).toHaveValue("");
  expect(screen.queryByTestId("hr-leave-preview")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("never reuses an uncertain request ID or receipt on a newly linked employee", async () => {
  state.query.mockReturnValue(
    envelope({ ...leave(), gate: null, active: { version: 1 } }),
  );
  state.mutation.mockRejectedValueOnce(new Error("Lost original response"));
  const view = renderWithIntl(<HrLeaveScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  fillLeave();
  await previewAndConfirm();
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  await screen.findByTestId("hr-write-uncertain");
  const oldId = state.mutation.mock.calls[0]?.[1].requestId;
  state.query.mockReturnValue(
    envelope({
      ...leave(),
      employeeId: "employee-2",
      gate: null,
      active: { version: 1 },
    }),
  );
  view.rerender(<HrLeaveScreen />);
  expect(screen.queryByTestId("hr-write-uncertain")).not.toBeInTheDocument();
  expect(screen.queryByTestId("hr-write-saved")).not.toBeInTheDocument();
  expect(screen.getByLabelText(/Reason/)).toHaveValue("");
  expect(screen.getByLabelText(/Reason/)).toBeEnabled();
  fillLeave();
  await previewAndConfirm();
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  expect(state.mutation.mock.calls[1]?.[1].requestId).not.toBe(oldId);
});

it("native Back protects returned-leave editing and consumes it after explicit discard before restoring the caller", async () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      item: { ...request(), status: "RETURNED", version: 4 },
      today: "2026-10-12",
      revisions: [],
    }),
  );
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/hr/leave?status=returned#list",
  );
  const stop = trackAppHistory();
  try {
    window.history.pushState({}, "", "/en/hr/leave/request-1?kept=yes#request");
    renderWithIntl(
      <NavigationGuardProvider>
        <HrLeaveDetailScreen requestId="request-1" />
      </NavigationGuardProvider>,
      { locale: "en" },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit returned request" }),
    );
    expect(screen.getByLabelText(/Reason/)).toHaveValue("Family appointment");
    await act(async () => {
      window.history.back();
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByLabelText(/Reason/)).toHaveValue("Family appointment");
    await act(async () => {
      window.history.back();
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(screen.queryByLabelText(/Reason/)).toBeNull());
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/hr/leave/request-1?kept=yes#request");
    await act(async () => {
      window.history.back();
    });
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/th/hr/leave?status=returned#list"),
    );
  } finally {
    stop();
  }
});

it.each(["native", "explicit"] as const)(
  "%s leave-history close retains the unsent request and the next Back protects that draft",
  async (method) => {
    state.query.mockImplementation((name: string) =>
      name === "hr/leave:history"
        ? envelope({ ok: true, page: [], isDone: true, continueCursor: "" })
        : envelope({ ...leave(), gate: null, requestsComplete: false }),
    );
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/hr/today?q=kept#origin",
    );
    const stop = trackAppHistory();
    try {
      window.history.pushState({}, "", "/en/hr/leave?kept=yes#form");
      renderWithIntl(
        <NavigationGuardProvider>
          <HrLeaveScreen />
        </NavigationGuardProvider>,
        { locale: "en" },
      );
      fireEvent.change(screen.getByLabelText(/Reason/), {
        target: { value: "Retained request" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Browse all leave requests" }),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      await act(async () => {
        if (method === "native") window.history.back();
        else
          fireEvent.click(
            screen.getByRole("button", { name: "Return to recent requests" }),
          );
      });
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Return to recent requests" }),
        ).toBeNull(),
      );
      expect(screen.getByLabelText(/Reason/)).toHaveValue("Retained request");
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/hr/leave?kept=yes#form");
      await act(async () => {
        window.history.back();
      });
      expect(
        await screen.findByRole("button", { name: "Keep editing" }),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Reason/)).toHaveValue("Retained request");
    } finally {
      stop();
    }
  },
);

it("Browse reuses the live first leave page and reads history only after Next", async () => {
  let self = {
    ...leave(),
    gate: null,
    requests: [{ ...request(), _id: "first-1", reason: "First page leave" }],
    requestsComplete: false,
    requestsCursor: "after-first",
  };
  state.query.mockImplementation((name: string, args) => {
    if (name !== "hr/leave:history") return envelope(self);
    const cursor = args.paginationOpts.cursor;
    return envelope({
      ok: true,
      page: [{ ...request(), reason: `Older leave ${cursor}` }],
      isDone: cursor === "third",
      continueCursor: "third",
    });
  });
  const historyReads = () =>
    state.query.mock.calls.filter(([name]) => name === "hr/leave:history");
  const stop = trackAppHistory();
  try {
    window.history.pushState({}, "", "/en/hr/leave");
    const screenTree = () => (
      <NavigationGuardProvider>
        <HrLeaveScreen />
      </NavigationGuardProvider>
    );
    const { rerender } = renderWithIntl(screenTree(), {
      locale: "en",
      preserveProviders: true,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Browse all leave requests" }),
    );
    expect(
      await screen.findByRole("button", { name: "Return to recent requests" }),
    ).toBeInTheDocument();
    expect(screen.getByText("First page leave")).toBeInTheDocument();
    expect(historyReads()).toEqual([]);
    // A live summary change updates the reused page and its continuation.
    self = {
      ...self,
      requests: [
        { ...request(), _id: "new-1", reason: "Newest leave" },
        ...self.requests,
      ],
      requestsCursor: "after-new",
    };
    rerender(screenTree());
    expect(await screen.findByText("Newest leave")).toBeInTheDocument();
    expect(historyReads()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(
      await screen.findByText("Older leave after-new"),
    ).toBeInTheDocument();
    expect(historyReads().at(-1)?.[1]).toEqual({
      paginationOpts: { numItems: 50, cursor: "after-new" },
    });
    expect(screen.queryByText("Newest leave")).toBeNull();
    // A new submission pushes the former last row onto the page being read.
    self = {
      ...self,
      requests: [
        { ...request(), _id: "shifted-tail", reason: "Updated first page" },
      ],
      requestsCursor: "shifted-boundary",
    };
    rerender(screenTree());
    expect(
      await screen.findByText("Older leave shifted-boundary"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Older leave third")).toBeInTheDocument();

    // A later move invalidates every older continuation. Resume at the new
    // second page instead of following the stale third-page token.
    self = {
      ...self,
      requests: [
        { ...request(), _id: "latest-tail", reason: "Updated first page" },
      ],
      requestsCursor: "latest-boundary",
    };
    rerender(screenTree());
    expect(
      await screen.findByText("Older leave latest-boundary"),
    ).toBeInTheDocument();
    // Paging replaces the Browse entry: Previous returns to the reused page.
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(await screen.findByText("Updated first page")).toBeInTheDocument();
    expect(screen.queryByText("Older leave latest-boundary")).toBeNull();
    // Back then closes Browse onto the same live summary.
    await act(async () => {
      window.history.back();
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Return to recent requests" }),
      ).toBeNull(),
    );
    expect(screen.getByText("Updated first page")).toBeInTheDocument();
    // No first-page history read happened at any point.
    expect(
      historyReads().filter(
        ([, args]) =>
          (args as { paginationOpts: { cursor: unknown } }).paginationOpts
            .cursor === null,
      ),
    ).toEqual([]);
  } finally {
    stop();
  }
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
    screen.getByText("Reconcile opening leave balances", {
      selector: "summary",
    }),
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
