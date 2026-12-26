import {
  pay,
  ready,
  refusedWith,
  renderPayOn,
  signInWith,
  written,
} from "@tests/fixtures/pay-screen";
import { liveMonth, monthWith, openedRun, RUN } from "@tests/fixtures/pay-run";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { registerTestMutation } from "@tests/fixtures/convex-mutation";

import { payrollRefs } from "@/lib/convex/payrollApi";

import { HrPayrollScreen } from "./PayrollScreen";

const renderPay = renderPayOn("payroll");

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const DAYS = {
  id: "days-1",
  employeeId: "e1",
  name: "Anan Deemak",
  from: "2026-11-16",
  to: "2026-11-25",
  days: 10,
  status: "OPEN",
  reason: null,
  by: null,
  at: null,
  own: [],
};
const OTHER = { ...DAYS, id: "days-2", employeeId: "e2", name: "Mali Saelim" };
/** Nobody is blocked: only the days keep the run from being approved. */
const WAITING = {
  ...RUN,
  daysOpen: true,
  calculatedByMe: false,
  totals: { employees: 4, blocked: 0, warned: 0, paid: 0 },
};
const OWN = {
  ...WAITING,
  _id: "run-own",
  payMonth: "2026-11",
  from: "2026-10-26",
  to: "2026-11-25",
  daysOpen: false,
  status: "DRAFT",
  chosen: 1,
  people: [{ employeeId: "e1", code: "E1", name: "Anan Deemak" }],
};

let live: Record<string, unknown>;
const show = (run: object, items: readonly object[], own: object[] = []) => {
  live = {
    ...liveMonth(monthWith([run], { own })),
    "hr/payrollUnpaid:list": ready({ items, nextCursor: null }),
  };
  renderPay(<HrPayrollScreen />);
};
const rows = () => screen.getAllByTestId("hr-pay-unpaid-row");
const settling = () => {
  const sent: Record<string, unknown>[] = [];
  registerTestMutation(payrollRefs.settleDays, (args) => {
    sent.push(args as Record<string, unknown>);
    return written({ documentId: "run-dec", work: null });
  });
  return sent;
};

beforeEach(() => {
  signInWith("hr.payroll.read", "hr.payroll.manage");
  window.history.replaceState({}, "", "/hr/payroll");
  pay.query.mockImplementation((name) => {
    if (!(name in live)) throw new Error(`Unexpected ${name}`);
    return live[name];
  });
  pay.opened.mockImplementation(openedRun);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("names whose days nobody paid, and pays them in this run", async () => {
  const sent = settling();
  show(WAITING, [DAYS, OTHER]);
  const section = screen.getByRole("region", {
    name: "Earlier days not paid yet",
  });
  expect(section).toHaveTextContent("Anan Deemak16 – 25 Nov · 10 days");
  // Still to be checked, so nobody waits for the approver.
  expect(screen.queryByTestId("hr-pay-waiting")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Pay Anan Deemak’s unpaid days in this run",
    }),
  );
  await vi.waitFor(() =>
    expect(sent).toEqual([
      {
        requestId: expect.any(String),
        runId: "run-dec",
        expectedVersion: 3,
        choice: "HERE",
        employeeIds: ["e1"],
      },
    ]),
  );
  await vi.waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Pay everybody here" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Pay everybody here" }));
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).not.toHaveProperty("employeeIds");
});

it("asks why before it says that nothing is owed", async () => {
  const sent = settling();
  const user = userEvent.setup();
  show(WAITING, [DAYS]);
  await user.click(
    screen.getByRole("button", { name: "Other choices for Anan Deemak" }),
  );
  await user.click(screen.getByRole("menuitem", { name: "Nothing owed" }));
  const form = await screen.findByTestId("hr-pay-reason");
  await user.click(within(form).getByRole("button", { name: "Nothing owed" }));
  expect(form).toHaveTextContent("Write at least 3 characters");
  expect(sent).toEqual([]);
  await user.type(within(form).getByRole("textbox"), "Unpaid trial");
  await user.click(within(form).getByRole("button", { name: "Nothing owed" }));
  await vi.waitFor(() =>
    expect(sent).toMatchObject([
      { choice: "NOTHING", employeeIds: ["e1"], reason: "Unpaid trial" },
    ]),
  );
});

it("says what was decided, by whom and why, and lets it be taken back", async () => {
  const sent = settling();
  show({ ...WAITING, daysOpen: false, status: "DRAFT" }, [
    { ...DAYS, status: "HERE", by: "Wipa Kanda" },
    { ...OTHER, status: "NOTHING", by: "Wipa Kanda", reason: "Unpaid trial" },
  ]);
  expect(rows()[0]).toHaveTextContent("Paid here");
  expect(rows()[1]).toHaveTextContent("Unpaid trialWipa KandaNothing owed");
  fireEvent.click(
    screen.getByRole("button", { name: "Choose again for Mali Saelim" }),
  );
  await vi.waitFor(() =>
    expect(sent).toMatchObject([{ choice: "ASK", employeeIds: ["e2"] }]),
  );
});

it("shows an approver the days and no way to settle or approve them", async () => {
  pay.access.permissions = ["hr.payroll.read", "hr.payroll.approve"];
  show(WAITING, [DAYS]);
  expect(rows()[0]).toHaveTextContent("Anan Deemak");
  expect(within(rows()[0]!).queryByRole("button")).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId("hr-pay-open"));
  await screen.findByTestId("hr-pay-amounts");
  expect(screen.queryByTestId("hr-pay-approve")).not.toBeInTheDocument();
});

it("leads to the run that pays only them, which can be dropped again", async () => {
  show(
    WAITING,
    [{ ...DAYS, own: [{ runId: "run-own", payMonth: "2026-11" }] }],
    [OWN],
  );
  const href = "/hr/payroll?month=2026-11&run=run-own";
  expect(rows()[0]).toHaveAttribute("href", href);
  const listed = screen.getByRole("region", { name: "Separate runs" });
  expect(within(listed).getByRole("link")).toHaveAttribute("href", href);
  expect(listed).toHaveTextContent("Anan D.For NovNot calculated yet");
  cleanup();

  const dropped = vi.fn(() => written({ documentId: "run-own", work: null }));
  registerTestMutation(payrollRefs.cancelRun, dropped);
  window.history.replaceState({}, "", href);
  live["hr/payrollReads:month"] = monthWith([], {
    payMonth: "2026-11",
    own: [OWN],
  });
  live["hr/payrollUnpaid:list"] = ready({ items: [], nextCursor: null });
  renderPay(<HrPayrollScreen />);
  expect(screen.getByText("Only Anan D.")).toBeInTheDocument();
  // Its own dates, not those the settings give the month.
  expect(pay.query).toHaveBeenCalledWith("hr/payrollSettings:proposal", {
    payMonth: "2026-11",
    part: 1,
    runId: "run-own",
  });
  fireEvent.click(screen.getByTestId("hr-pay-drop"));
  expect(dropped).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("hr-pay-drop-yes"));
  await vi.waitFor(() =>
    expect(dropped).toHaveBeenCalledWith({
      requestId: expect.any(String),
      runId: "run-own",
      expectedVersion: 3,
    }),
  );
  await vi.waitFor(() => expect(window.location.search).toBe("?month=2026-11"));
});

it("says why the server refused a choice", async () => {
  registerTestMutation(payrollRefs.settleDays, () =>
    refusedWith("PAYROLL_DAYS_MANY"),
  );
  show(WAITING, [DAYS]);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Pay Anan Deemak’s unpaid days in this run",
    }),
  );
  expect(
    await screen.findByText("More than 93 days. Use a separate run"),
  ).toBeInTheDocument();
});
