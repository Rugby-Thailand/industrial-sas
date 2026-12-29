import { hrAnnouncementTables } from "./announcements";
import { hrAttendanceTables } from "./attendance";
import { hrClockTables } from "./clock";
import { hrEmployeeProfileTables } from "./employeeProfile";
import { hrExpenseTables } from "./expenses";
import { hrHolidayCalendarTables } from "./holidayCalendars";
import { hrInvitationTables } from "./invitations";
import { hrOrgTables } from "./org";
import { hrPayInputTables } from "./payInputs";
import { hrPayrollTables } from "./payroll";
import { hrPayslipTables } from "./payslip";
import { hrPayViewTables } from "./payViews";
import { hrPeopleTables } from "./people";
import { hrPolicyTables } from "./policy";
import { hrRequestTables } from "./requests";
import { hrRequestSettingTables } from "./requestSettings";
import { hrRosterTables } from "./roster";
import { hrWorkRuleTables } from "./workRules";

export const hrTables = {
  ...hrPolicyTables,
  ...hrOrgTables,
  ...hrEmployeeProfileTables,
  ...hrPayslipTables,
  ...hrAnnouncementTables,
  ...hrRosterTables,
  ...hrAttendanceTables,
  ...hrWorkRuleTables,
  ...hrClockTables,
  ...hrHolidayCalendarTables,
  ...hrRequestTables,
  ...hrPayInputTables,
  ...hrPayrollTables,
  ...hrPayViewTables,
  ...hrExpenseTables,
  ...hrRequestSettingTables,
  ...hrPeopleTables,
  ...hrInvitationTables,
};
