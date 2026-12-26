import { api } from "../../../convex/_generated/api";

import { clientRef } from "./clientRef";

/**
 * Payroll. Queries answer states and counts; whatever answers an amount is an
 * audited command, called through `useFreshAccess` and never with a hook that
 * keeps its result.
 */
export const payrollRefs = Object.freeze({
  salaries: clientRef(api.hr.salary.list),
  employeePay: clientRef(api.hr.salary.employeePay),
  saveSalaries: clientRef(api.hr.salary.saveMany),
  removeSalary: clientRef(api.hr.salary.remove),
  savePayProfile: clientRef(api.hr.salary.saveProfile),
  importAmounts: clientRef(api.hr.payslips.importAmounts),
  payViews: clientRef(api.hr.payViews.list),
});
