import {
  pay,
  ready,
  refusedWith,
  renderPayOn,
  signInWith,
  written,
} from "@tests/fixtures/pay-screen";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { chooseOption, selectedLabel } from "@tests/fixtures/select-control";

import { payrollRefs } from "@/lib/convex/payrollApi";

import { HrPayrollSettingsScreen } from "./PayrollSettingsScreen";
import { rulesDraft, rulesFrom, type PaySettings } from "./payRules";

const renderPay = renderPayOn("payrollSettings");

const SETTINGS = {
  frequency: "ONCE",
  cutOffDay: 25,
  payDate: { rule: "LAST_WORKING_DAY" },
  monthDays: 30,
  hoursPerDay: 8,
  requireSeparateApprover: true,
  payslipRelease: "PAID",
  pvdEmployeeBasisPoints: 0,
  pvdEmployerBasisPoints: 0,
} as unknown as PaySettings;
/** The next pay as the server works it out for the answers in the form. */
let next: (calendar: unknown) => unknown;
const DECEMBER = {
  payMonth: "2026-12",
  after: "2026-11-25",
  payDate: "2026-12-31",
  parts: [{ from: "2026-11-26", to: "2026-12-25", days: 30, usual: 30 }],
};
const answer = (settings: object | null, workRulesFrom: string | null = null) =>
  pay.query.mockImplementation((name, args) => {
    if (name === "hr/payrollSettings:preview")
      return next((args as { calendar: unknown }).calendar);
    if (name !== "hr/payrollSettings:get")
      throw new Error(`Unexpected ${name}`);
    return ready({
      settings,
      version: settings === null ? 0 : 4,
      workRulesFrom,
    });
  });
const box = (label: string) =>
  screen.getByRole("textbox", {
    name: (name) => name.replace(/\s*\*$/, "") === label,
  });
const type = (label: string, value: string) =>
  fireEvent.change(box(label), { target: { value } });
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
  signInWith("hr.payroll.read", "hr.payroll.manage");
  next = () => ready(DECEMBER);
  answer(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("fills in nothing the company has not answered", () => {
  renderPay(<HrPayrollSettingsScreen />);
  for (const label of ["Pay", "Cut-off day", "Pay day", "Provident fund"])
    expect(selectedLabel(label)).toBe("Not set");
  for (const label of ["Days in a month of pay", "Hours in a day of pay"])
    expect(box(label)).toHaveValue("");
  expect(
    screen.getByText("Overtime and lateness").parentElement,
  ).toHaveTextContent("Not set");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("saves nothing until every question has an answer", async () => {
  const saved = registerTestMutation(
    payrollRefs.saveSettings,
    vi.fn(() => written({ version: 1 })),
  );
  renderPay(<HrPayrollSettingsScreen />);
  chooseOption("Pay", "Twice a month");
  save();
  expect(screen.getByText("Choose the cut-off day")).toBeInTheDocument();
  expect(saved).not.toHaveBeenCalled();
  chooseOption("Cut-off day", "Last day of the month");
  chooseOption("First half ends on", "Day 15");
  chooseOption("Pay day", "A day in the next month");
  type("Day", "5");
  type("Days in a month of pay", "30");
  type("Hours in a day of pay", "8");
  chooseOption("Provident fund", "Yes");
  type("Employee pays (%)", "3.5");
  type("Company adds (%)", "1");
  save();
  // A fund takes 2 to 15 percent from each side.
  expect(screen.getByText("Enter 2–15%")).toBeInTheDocument();
  expect(saved).not.toHaveBeenCalled();
  type("Company adds (%)", "5");
  save();
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(saved).toHaveBeenCalledWith({
    requestId: expect.any(String),
    expectedVersion: 0,
    settings: {
      frequency: "TWICE",
      cutOffDay: 31,
      midCutOffDay: 15,
      payDate: { rule: "DAY_NEXT_MONTH", day: 5 },
      monthDays: 30,
      hoursPerDay: 8,
      requireSeparateApprover: true,
      payslipRelease: "PAID",
      pvdEmployeeBasisPoints: 350,
      pvdEmployerBasisPoints: 500,
    },
  });
});

it("shows the days a new cut-off gives before it is saved", () => {
  answer(SETTINGS);
  const asked: unknown[] = [];
  next = (calendar) => {
    asked.push(calendar);
    return (calendar as { cutOffDay: number }).cutOffDay === 31
      ? ready({
          ...DECEMBER,
          parts: [
            { from: "2026-11-26", to: "2026-12-31", days: 36, usual: 31 },
          ],
        })
      : ready(DECEMBER);
  };
  renderPay(<HrPayrollSettingsScreen />);
  const shown = () => screen.getByTestId("hr-pay-next");
  expect(shown()).toHaveTextContent(/26 Nov.*25 Dec/);
  expect(screen.queryByTestId("hr-pay-days-note")).not.toBeInTheDocument();
  chooseOption("Cut-off day", "Last day of the month");
  expect(asked.at(-1)).toEqual({
    frequency: "ONCE",
    cutOffDay: 31,
    payDate: { rule: "LAST_WORKING_DAY" },
  });
  expect(shown()).toHaveTextContent(/December.*26 Nov.*31 Dec/);
  expect(shown()).toHaveTextContent("5 days more than usual");
  next = () => ({ ok: true, value: { ok: false, code: "PAY_DAYS_NONE" } });
  chooseOption("Cut-off day", "Day 1");
  expect(shown()).toHaveTextContent("leaves no days to pay");
  // An answer that is not complete yet asks nothing.
  const before = asked.length;
  chooseOption("Pay", "Twice a month");
  expect(screen.queryByTestId("hr-pay-next")).not.toBeInTheDocument();
  expect(asked).toHaveLength(before);
});

it("keeps what was typed when somebody else changed the settings first", async () => {
  answer(SETTINGS, "2026-03-01");
  registerTestMutation(payrollRefs.saveSettings, (args) => {
    expect(args).toMatchObject({ expectedVersion: 4 });
    return refusedWith("VERSION_CONFLICT");
  });
  renderPay(<HrPayrollSettingsScreen />);
  expect(screen.getByText(/^In use since .*1 Mar.* 2026$/)).toBeInTheDocument();
  type("Days in a month of pay", "26");
  save();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(box("Days in a month of pay")).toHaveValue("26");
});

it("shows a reader the same answers without a form", () => {
  signInWith("hr.payroll.read");
  answer(null);
  renderPay(<HrPayrollSettingsScreen />);
  expect(screen.queryByTestId("hr-pay-rules-form")).not.toBeInTheDocument();
  expect(screen.getByTestId("hr-pay-rules").textContent).toMatch(
    /PayNot set.*Cut-off dayNot set.*Pay dayNot set/,
  );
  cleanup();
  answer(SETTINGS);
  renderPay(<HrPayrollSettingsScreen />);
  expect(screen.getByTestId("hr-pay-rules")).toHaveTextContent("Day 25");
});

it("asks nothing of a member who may not read payroll", () => {
  signInWith("hr.payslips.manage");
  renderPay(<HrPayrollSettingsScreen />);
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
  expect(pay.query).not.toHaveBeenCalled();
});

it("reads saved answers back into the form and out again unchanged", () => {
  const twice = {
    ...SETTINGS,
    frequency: "TWICE",
    midCutOffDay: 10,
    payDate: { rule: "DAY_THIS_MONTH", day: 28 },
    pvdEmployeeBasisPoints: 250,
    pvdEmployerBasisPoints: 300,
  } as unknown as PaySettings;
  expect(rulesFrom(rulesDraft(SETTINGS))).toEqual({ settings: SETTINGS });
  expect(rulesFrom(rulesDraft(twice))).toEqual({ settings: twice });
  // The two halves would end on the same day.
  expect(rulesFrom({ ...rulesDraft(twice), midCutOffDay: "25" })).toEqual({
    missing: ["midCutOffDay"],
  });
});
