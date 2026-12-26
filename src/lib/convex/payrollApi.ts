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
  payslipFiles: clientRef(api.hr.payslipOverview.overview),
  settings: clientRef(api.hr.payrollSettings.get),
  saveSettings: clientRef(api.hr.payrollSettings.save),
  proposal: clientRef(api.hr.payrollSettings.proposal),
  previewDates: clientRef(api.hr.payrollSettings.preview),
  month: clientRef(api.hr.payrollReads.month),
  totals: clientRef(api.hr.payrollReads.totals),
  changes: clientRef(api.hr.payrollReads.changes),
  rows: clientRef(api.hr.payrollReads.rows),
  unpaidDays: clientRef(api.hr.payrollUnpaid.list),
  settleDays: clientRef(api.hr.payrollUnpaid.settle),
  createRun: clientRef(api.hr.payrollRuns.create),
  updateRun: clientRef(api.hr.payrollRuns.update),
  calculateRun: clientRef(api.hr.payrollRuns.calculate),
  advanceRun: clientRef(api.hr.payrollRuns.advance),
  cancelRun: clientRef(api.hr.payrollRuns.cancel),
  confirmRun: clientRef(api.hr.payrollRuns.confirm),
  sendBackRun: clientRef(api.hr.payrollRuns.sendBack),
  reopenRun: clientRef(api.hr.payrollRuns.reopen),
  recordPayments: clientRef(api.hr.payrollPayments.record),
  changedAccounts: clientRef(api.hr.payrollBankFiles.accounts),
  approveAccounts: clientRef(api.hr.payrollBankFiles.approveAccounts),
  downloadFile: clientRef(api.hr.payrollFiles.download),
  ownSlips: clientRef(api.hr.payrollSlips.self),
  openSlip: clientRef(api.hr.payrollSlips.open),
});
