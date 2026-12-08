import { hrAnnouncementTables } from "./announcements";
import { hrAttendanceTables } from "./attendance";
import { hrEmployeeProfileTables } from "./employeeProfile";
import { hrOrgTables } from "./org";
import { hrPayslipTables } from "./payslip";
import { hrPolicyTables } from "./policy";
import { hrRosterTables } from "./roster";

export const hrTables = {
  ...hrPolicyTables,
  ...hrOrgTables,
  ...hrEmployeeProfileTables,
  ...hrPayslipTables,
  ...hrAnnouncementTables,
  ...hrRosterTables,
  ...hrAttendanceTables,
};
