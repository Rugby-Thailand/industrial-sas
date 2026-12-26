import { expect, it } from "vitest";

import { namedFor } from "./entryNames";
import { DESKTOP_NAVIGATION } from "./navigation";

const items = DESKTOP_NAVIGATION.flatMap((section) => section.items);
const payroll = items.find((item) => item.key === "hr.payroll")!;

it("calls Payroll “Payslip files” for whoever may bring in files only", () => {
  expect(namedFor(payroll, ["hr.payslips.manage"])).toMatchObject({
    key: "hr.payroll",
    href: "/hr/payroll",
    labelKey: "hrPayslipFiles",
    barKey: "hr.payslipFiles",
  });
  for (const granted of [
    ["hr.payroll.read"],
    ["hr.payslips.manage", "hr.payroll.read"],
  ])
    expect(namedFor(payroll, granted)).toBe(payroll);
});

it("leaves every other entry its own name", () => {
  for (const item of items)
    if (item !== payroll) expect(namedFor(item, [])).toBe(item);
});
