import {
  pay,
  ready,
  refusedWith,
  renderPayOn,
  signInWith,
  written,
} from "@tests/fixtures/pay-screen";
import {
  liveMonth,
  monthWith,
  openedRun,
  PLACES,
  RUN,
  SETTINGS,
} from "@tests/fixtures/pay-run";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { registerTestMutation } from "@tests/fixtures/convex-mutation";

import { payrollRefs } from "@/lib/convex/payrollApi";

import { HrPayrollScreen } from "./PayrollScreen";

const renderPay = renderPayOn("payroll");

/** What live queries answer; a case replaces what it is about. */
let live: Record<string, unknown>;
const month = (...runs: object[]) => monthWith(runs);
const signIn = async () => {
  fireEvent.click(screen.getByTestId("hr-pay-open"));
  return await screen.findByTestId("hr-pay-amounts");
};
const blockedRow = () => screen.getByTestId("hr-pay-blocked").closest("li")!;
const names = () => pay.opened.mock.calls.map(([name]) => name);

beforeEach(() => {
  signInWith("hr.payroll.read", "hr.payroll.manage");
  window.history.replaceState({}, "", "/hr/payroll");
  live = liveMonth(month(RUN));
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

it("shows where the run stands and asks for no amount before a sign-in", () => {
  renderPay(<HrPayrollScreen />);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
    "December",
  );
  const steps = screen.getByRole("list", { name: "Pay run steps" });
  expect(within(steps).getByText("Check").closest("li")).toHaveAttribute(
    "aria-current",
    "step",
  );
  expect(screen.getByText("Sign in again to see amounts")).toBeInTheDocument();
  // Neither a name nor an amount, and not even that somebody is blocked.
  expect(document.body.textContent).not.toMatch(/฿|Anan|Somchai|Suda/);
  expect(pay.opened).not.toHaveBeenCalled();
});

it("opens the half that is not finished, and no half an approved month never had", () => {
  live = liveMonth(
    monthWith([
      { ...RUN, parts: 2, status: "CONFIRMED", confirmedBy: "Anong Suk" },
    ]),
  );
  renderPay(<HrPayrollScreen />);
  // Nobody is paid from here, so approved is as far as the first half goes.
  expect(screen.getByRole("radio", { name: "Second half" })).toBeChecked();
  expect(screen.getByTestId("hr-pay-calculate")).toBeInTheDocument();
  cleanup();
  live = {
    ...liveMonth(monthWith([{ ...RUN, status: "CONFIRMED" }])),
    "hr/payrollSettings:get": ready({
      settings: { ...SETTINGS, frequency: "TWICE" },
      version: 2,
      workRulesFrom: null,
    }),
  };
  renderPay(<HrPayrollScreen />);
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

it("shows whose pay changed, why, and one person’s amounts as bars", async () => {
  renderPay(<HrPayrollScreen />);
  const amounts = await signIn();
  expect(amounts).toHaveTextContent("฿61,000");
  const people = within(
    screen.getByRole("group", { name: "People whose pay changed since Nov" }),
  ).getAllByRole("button");
  expect(people.map((one) => one.textContent)).toEqual([
    "+1,125Somchai J. OT",
    "NewThana K. Started 16 Dec",
    "2 peoplesame as Nov",
  ]);
  const bars = screen.getByRole("list", { name: "Pay of Somchai Jaidee" });
  expect(
    within(bars)
      .getAllByRole("listitem")
      .map((one) => one.textContent),
  ).toEqual([
    "Salary18,000",
    "Overtime 10 h1,125",
    "Social security−875",
    "Net pay18,250",
  ]);
  // Whoever did not change stays a number, on the page and on the wire.
  expect(names()).toEqual([
    "hr/payrollReads:totals",
    "hr/payrollReads:changes",
  ]);
  expect(amounts).not.toHaveTextContent("Mali");
  fireEvent.click(people[2]!);
  expect(await screen.findByText("Mali Saelim")).toBeInTheDocument();
  expect(names()).toHaveLength(3);
});

it("names who cannot be paid, with the reason and where to put it right", async () => {
  renderPay(<HrPayrollScreen />);
  await signIn();
  const blocked = blockedRow();
  expect(blocked).toHaveTextContent("Anan Deemakno salary set");
  expect(
    within(blocked).getByRole("link", { name: "Fix Anan Deemak" }),
  ).toHaveAttribute("href", "/hr/payroll/salaries");
  expect(
    screen.getByRole("region", { name: "Paid in Nov, not in this run" }),
  ).toHaveTextContent("Suda M.");
});

it("says how many more there are than it names", async () => {
  const person = { employeeId: "e8", code: "E8", name: "Prasit Noi" };
  live["hr/payrollReads:month"] = month({
    ...RUN,
    changes: { ...RUN.changes, goneMore: 305 },
    owing: { people: [person], more: 404 },
  });
  renderPay(<HrPayrollScreen />);
  await signIn();
  expect(
    screen.getByRole("region", { name: "Paid in Nov, not in this run" }),
  ).toHaveTextContent("Suda M.305 more");
  expect(
    screen.getByRole("region", { name: /^Still owe money/ }),
  ).toHaveTextContent("Prasit N.404 more");
});

it("says who was paid past their last day, in days and without an amount", () => {
  const person = { employeeId: "e8", code: "E8", name: "Prasit Noi", days: 6 };
  live["hr/payrollReads:month"] = month({
    ...RUN,
    paidPastEnd: { people: [person], more: 2 },
  });
  renderPay(<HrPayrollScreen />);
  // Before anybody signed in again: the page still holds no amount.
  expect(
    screen.getByRole("region", {
      name: "Paid past their last day by an earlier run",
    }),
  ).toHaveTextContent("Prasit N. 6 days2 moreNothing is taken back by itself");
  expect(document.body).not.toHaveTextContent("฿");
  expect(names()).toEqual([]);
});

it("leaves somebody out and works the run out again", async () => {
  const sent: [string, unknown][] = [];
  const answer = (name: string, value: object) => (args: unknown) => {
    sent.push([name, args]);
    return written({ documentId: "run-dec", version: 4, ...value });
  };
  registerTestMutation(payrollRefs.updateRun, answer("update", { work: null }));
  registerTestMutation(
    payrollRefs.calculateRun,
    answer("calculate", { work: { kind: "CALCULATING", step: 1 } }),
  );
  registerTestMutation(
    payrollRefs.advanceRun,
    answer("advance", { work: null }),
  );
  renderPay(<HrPayrollScreen />);
  await signIn();
  fireEvent.click(
    screen.getByRole("button", { name: "Leave Anan Deemak out of this run" }),
  );
  await waitFor(() => expect(sent.at(-1)?.[0]).toBe("advance"));
  expect(sent.map(([name]) => name)).toEqual([
    "update",
    "calculate",
    "advance",
  ]);
  expect(sent[0]![1]).toMatchObject({
    expectedVersion: 3,
    excludedEmployeeIds: ["e1"],
  });
  expect(sent[2]![1]).toMatchObject({ runId: "run-dec", step: 1 });
});

it("calculates the same run again on the new dates after a cut-off change", async () => {
  live["hr/payrollSettings:proposal"] = ready({
    ...PLACES,
    to: "2026-12-31",
    days: 36,
    usual: 31,
  });
  const sent = registerTestMutation(
    payrollRefs.calculateRun,
    vi.fn(() => written({ documentId: "run-dec", work: null })),
  );
  renderPay(<HrPayrollScreen />);
  expect(screen.getByText(/^The cut-off changed/)).toHaveTextContent(
    /26 Nov.*31 Dec/,
  );
  // The run stays, and with it whoever was left out of it.
  fireEvent.click(screen.getByTestId("hr-pay-again"));
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent).toHaveBeenCalledWith({
    requestId: expect.any(String),
    runId: "run-dec",
  });
  // The dates are asked for this run: some have their own.
  expect(pay.query).toHaveBeenCalledWith("hr/payrollSettings:proposal", {
    payMonth: "2026-12",
    part: 1,
    runId: "run-dec",
  });
  expect(screen.queryByText(/^The pay day changed/)).not.toBeInTheDocument();
});

it("says that the company's pay day changed since the run was calculated", () => {
  live["hr/payrollSettings:proposal"] = ready({
    ...PLACES,
    payDate: "2027-01-05",
  });
  renderPay(<HrPayrollScreen />);
  expect(screen.getByTestId("hr-pay-day")).toHaveTextContent("Pays 31 Dec");
  expect(screen.getByText(/^The pay day changed/)).toHaveTextContent("5 Jan");
  expect(screen.queryByText(/^The cut-off changed/)).not.toBeInTheDocument();
});

it("sets the day a calculated run pays, and works the amounts out again", async () => {
  const sent = registerTestMutation(
    payrollRefs.updateRun,
    vi.fn(() => written({ documentId: "run-dec", work: null })),
  );
  const again = registerTestMutation(
    payrollRefs.calculateRun,
    vi.fn(() => written({ documentId: "run-dec", work: null })),
  );
  renderPay(<HrPayrollScreen />);
  fireEvent.click(screen.getByRole("button", { name: "Change the pay day" }));
  const field = screen.getByLabelText(/^Pay day/);
  expect(field).toHaveFocus();
  const save = screen.getByRole("button", { name: "Save" });
  fireEvent.change(field, { target: { value: "2026-11-30" } });
  fireEvent.click(save);
  expect(
    screen.getByText("Choose a day this month or in the next 2 months"),
  ).toBeInTheDocument();
  expect(sent).not.toHaveBeenCalled();
  // Paid in January, so taxed in the new year: said before it is saved.
  fireEvent.change(field, { target: { value: "2027-01-04" } });
  expect(screen.getByText("Tax counts in 2027")).toBeInTheDocument();
  fireEvent.click(save);
  await waitFor(() => expect(again).toHaveBeenCalledOnce());
  expect(sent).toHaveBeenCalledWith({
    requestId: expect.any(String),
    runId: "run-dec",
    expectedVersion: 3,
    payDate: "2027-01-04",
  });
  await waitFor(() =>
    expect(screen.queryByTestId("hr-pay-day-form")).not.toBeInTheDocument(),
  );
});

it("makes the run with the day somebody sets before anything is calculated", async () => {
  live["hr/payrollReads:month"] = month();
  const sent = registerTestMutation(
    payrollRefs.createRun,
    vi.fn(() => written({ documentId: "run-dec", work: null })),
  );
  renderPay(<HrPayrollScreen />);
  fireEvent.click(screen.getByRole("button", { name: "Change the pay day" }));
  // One thing at a time: nothing calculates while the day is open.
  expect(screen.queryByTestId("hr-pay-calculate")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^Pay day/), {
    target: { value: "2026-12-29" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent).toHaveBeenCalledWith(
    expect.objectContaining({ payMonth: "2026-12", payDate: "2026-12-29" }),
  );
});

it("shows the pay day without a way to change it once somebody approved, or to a reader", () => {
  live["hr/payrollReads:month"] = month({ ...RUN, status: "CONFIRMED" });
  renderPay(<HrPayrollScreen />);
  expect(screen.getByTestId("hr-pay-day")).toHaveTextContent("Pays 31 Dec");
  const change = { name: "Change the pay day" };
  expect(screen.queryByRole("button", change)).not.toBeInTheDocument();
  cleanup();
  pay.access.permissions = ["hr.payroll.read"];
  live["hr/payrollReads:month"] = month(RUN);
  renderPay(<HrPayrollScreen />);
  expect(screen.getByTestId("hr-pay-day")).toBeInTheDocument();
  expect(screen.queryByRole("button", change)).not.toBeInTheDocument();
});

it("gives a reader of pay no way to change the run", async () => {
  pay.access.permissions = ["hr.payroll.read"];
  renderPay(<HrPayrollScreen />);
  await signIn();
  expect(screen.queryByTestId("hr-pay-again")).not.toBeInTheDocument();
  const blocked = blockedRow();
  expect(within(blocked).queryByRole("button")).not.toBeInTheDocument();
  expect(within(blocked).queryByRole("link")).not.toBeInTheDocument();
});

it("lists everybody in the first month, when nobody can be compared", async () => {
  const { changes: _, ...first } = RUN;
  live["hr/payrollReads:month"] = month(first);
  renderPay(<HrPayrollScreen />);
  const amounts = await signIn();
  expect(names()).toEqual(["hr/payrollReads:totals", "hr/payrollReads:rows"]);
  expect(screen.queryByRole("group")).not.toBeInTheDocument();
  expect(within(amounts).getAllByTestId("hr-pay-person")).toHaveLength(4);
});

it("creates and calculates a month, step by step, until nothing is left", async () => {
  live["hr/payrollReads:month"] = month();
  const steps: unknown[] = [];
  registerTestMutation(payrollRefs.createRun, (args) => {
    expect(args).toMatchObject({
      kind: "REGULAR",
      payMonth: "2026-12",
      payType: "ALL",
      part: 1,
    });
    return written({ documentId: "run-dec", work: null });
  });
  registerTestMutation(payrollRefs.calculateRun, () =>
    written({ documentId: "run-dec", work: { kind: "CALCULATING", step: 1 } }),
  );
  registerTestMutation(payrollRefs.advanceRun, (args) => {
    steps.push((args as { step: number }).step);
    return steps.length < 3
      ? written({
          documentId: "run-dec",
          work: { kind: "CALCULATING", step: steps.length + 1 },
        })
      : written({ documentId: "run-dec", work: null });
  });
  renderPay(<HrPayrollScreen />);
  const row = screen.getByText("Bang Na").closest("li")!;
  expect(row).toHaveTextContent("Closed");
  fireEvent.click(screen.getByTestId("hr-pay-calculate"));
  await waitFor(() => expect(steps).toEqual([1, 2, 3]));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("stops without an error when another tab took the next step", async () => {
  live["hr/payrollReads:month"] = month({
    ...RUN,
    status: "DRAFT",
    work: { kind: "CALCULATING", step: 2 },
  });
  const advance = registerTestMutation(
    payrollRefs.advanceRun,
    vi
      .fn<(args: unknown) => unknown>()
      .mockReturnValueOnce(
        written({
          documentId: "run-dec",
          work: { kind: "CALCULATING", step: 3 },
        }),
      )
      .mockReturnValueOnce(refusedWith("PAYROLL_STEP_STALE")),
  );
  renderPay(<HrPayrollScreen />);
  fireEvent.click(screen.getByTestId("hr-pay-go-on"));
  await waitFor(() => expect(advance).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("asks for the company’s answers first and calculates nothing without them", () => {
  live["hr/payrollReads:month"] = month();
  live["hr/payrollSettings:get"] = ready({
    settings: null,
    version: 0,
    workRulesFrom: null,
  });
  live["hr/payrollSettings:proposal"] = {
    ok: true,
    value: { ok: false, code: "PAYROLL_SETTINGS_REQUIRED" },
  };
  renderPay(<HrPayrollScreen />);
  expect(screen.getByText("How you pay is not set yet")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Set it up" })).toHaveAttribute(
    "href",
    "/hr/payroll/settings",
  );
  expect(screen.queryByTestId("hr-pay-calculate")).not.toBeInTheDocument();
});

it("says that overtime and lateness have no rules, and which place is open", () => {
  live["hr/payrollReads:month"] = month();
  live["hr/payrollSettings:get"] = ready({
    settings: SETTINGS,
    version: 1,
    workRulesFrom: null,
  });
  live["hr/payrollSettings:proposal"] = ready({
    ...PLACES,
    sites: [{ ...PLACES.sites[0], periods: [] }],
  });
  renderPay(<HrPayrollScreen />);
  expect(
    screen.getByText("Overtime and lateness rules are not set"),
  ).toBeInTheDocument();
  expect(screen.getByText("Bang Na").closest("li")).toHaveTextContent(
    "Not closed yet",
  );
});

/** Months of payslip files, and where the next ones start. */
const fileMonths = (
  months: Record<string, [sent: number, waiting: number]>,
  before: string | null = null,
) =>
  ready({
    months: Object.entries(months).map(([payMonth, [sent, waiting]]) => ({
      payMonth,
      sent,
      waiting,
      more: false,
    })),
    before,
    advances: { people: 3, more: false },
  });

it("shows only the payslip files to whoever may bring those in", () => {
  pay.access.permissions = ["hr.payslips.manage"];
  live = {
    "hr/payslipOverview:overview": fileMonths({
      "2026-11": [64, 5],
      "2026-10": [60, 0],
    }),
  };
  renderPay(<HrPayrollScreen />);
  expect(
    screen.getByRole("heading", { level: 1, name: "Payslip files" }),
  ).toBeInTheDocument();
  // What waits stands beside what was sent.
  const row = (name: string) => screen.getByText(name).closest("li");
  expect(row("November")).toHaveTextContent("64 sent");
  expect(row("November")).toHaveTextContent("5 not sent");
  expect(row("October")).not.toHaveTextContent("not sent");
  expect(row("December")).toHaveTextContent("Not imported");
  expect(screen.getByText("3 people")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Earlier months" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByTestId("hr-pay-open")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Employee salaries" })).toBeNull();
  // Not one question about payroll itself leaves the browser.
  expect(new Set(pay.query.mock.calls.map(([name]) => name))).toEqual(
    new Set(["hr/payslipOverview:overview"]),
  );
});

it("adds the months before when asked", () => {
  pay.access.permissions = ["hr.payslips.manage"];
  live = {};
  pay.query.mockImplementation((name, args) =>
    name === "hr/payslipOverview:overview"
      ? (args as { before?: string }).before === "2026-11"
        ? fileMonths({ "2026-10": [60, 0] })
        : fileMonths({ "2026-11": [64, 0] }, "2026-11")
      : undefined,
  );
  renderPay(<HrPayrollScreen />);
  expect(screen.queryByText("October")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Earlier months" }));
  expect(screen.getByText("November")).toBeInTheDocument();
  expect(screen.getByText("October").closest("li")).toHaveTextContent(
    "60 sent",
  );
  expect(
    screen.queryByRole("button", { name: "Earlier months" }),
  ).not.toBeInTheDocument();
});

it("asks nothing of a member with neither permission", () => {
  pay.access.permissions = ["hr.self.access"];
  renderPay(<HrPayrollScreen />);
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
  expect(pay.opened).not.toHaveBeenCalled();
  expect(
    pay.query.mock.calls.filter(([name]) => name.includes("payroll")),
  ).toEqual([]);
});
