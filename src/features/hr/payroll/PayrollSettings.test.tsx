import {
  pay,
  ready,
  refusedWith,
  renderPay,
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
const answer = (settings: object | null, workRulesFrom: string | null = null) =>
  pay.query.mockImplementation((name) => {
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
