import { hrAnnouncementTables } from "./announcements";
import { hrAttendanceTables } from "./attendance";
import { hrEmployeeProfileTables } from "./employeeProfile";
import { hrExpenseTables } from "./expenses";
import { hrOrgTables } from "./org";
import { hrPayInputTables } from "./payInputs";
import { hrPayrollTables } from "./payroll";
import { hrPayslipTables } from "./payslip";
import { hrPolicyTables } from "./policy";
import { hrRequestTables } from "./requests";
import { hrRosterTables } from "./roster";

export const hrTables = {
  ...hrPolicyTables,
  ...hrOrgTables,
  ...hrEmployeeProfileTables,
  ...hrPayslipTables,
  ...hrAnnouncementTables,
  ...hrRosterTables,
  ...hrAttendanceTables,
  ...hrRequestTables,
  ...hrPayInputTables,
  ...hrPayrollTables,
  ...hrExpenseTables,
};
