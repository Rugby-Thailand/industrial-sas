import {
  ACCESS_PERMISSION,
  HR_PERMISSION,
} from "../../convex/model/authorization/navigationPermissions";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import type { StaticDestination } from "./navigation";

/** What a person may do in HR, one name per area. */
export const HR_CODES = Object.freeze({
  self: HR_PERMISSION.selfAccess,
  review: HR_PERMISSION.teamReview,
  close: HR_PERMISSION.periodClose,
  export: HR_PERMISSION.periodExport,
  peopleRead: HR_PERMISSION.peopleRead,
  peopleManage: HR_PERMISSION.peopleManage,
  privateRead: HR_PERMISSION.privateRead,
  privateManage: HR_PERMISSION.privateManage,
  requests: HR_PERMISSION.requestsManage,
  schedule: HR_PERMISSION.scheduleManage,
  warnings: HR_PERMISSION.warningsManage,
  announcements: HR_PERMISSION.announcementsManage,
  payslips: HR_PERMISSION.payslipsManage,
  rules: HR_PERMISSION.rulesManage,
  /** Give Staff and Team lead from HR settings. */
  basicRoles: ACCESS_PERMISSION.basicRolesAssign,
} as const);

/**
 * Who reads, prepares, approves and pays payroll. Kept out of `HR_CODES`:
 * no other HR area gives any of them.
 */
export const PAYROLL_CODES = Object.freeze({
  read: CODE.hrPayroll.read,
  manage: CODE.hrPayroll.update,
  approve: CODE.hrPayroll.approve,
  pay: CODE.hrPayroll.recordPayment,
} as const);

/**
 * These travel with the grants, as `SHEETS_OFF` does, while a payslip page has
 * nothing for this person: no payslip of their own, no files and no way to
 * bring one in, and so nothing at all behind Payroll. They are not
 * permissions, and a link to the page still opens it.
 */
const PAYSLIPS_OFF = Object.freeze({
  own: "hr.payslips.own.off",
  files: "hr.payslips.files.off",
  payroll: "hr.payroll.off",
} as const);
export function payslipsOff(
  permissions: readonly string[],
  payslips: { readonly own: boolean; readonly files: boolean } | undefined,
): readonly string[] {
  if (payslips === undefined) return [];
  return [
    ...(payslips.own ? [] : [PAYSLIPS_OFF.own]),
    ...(payslips.files ? [] : [PAYSLIPS_OFF.files]),
    ...(payslips.files || permissions.includes(PAYROLL_CODES.read)
      ? []
      : [PAYSLIPS_OFF.payroll]),
  ];
}

/** Any one of these opens HR settings, which shows each its own sections. */
export const HR_SETTINGS_CODES: readonly string[] = Object.freeze([
  HR_CODES.rules,
  HR_CODES.schedule,
]);

/**
 * Any one of these opens the attendance periods. Export alone sees only what
 * is closed.
 */
export const HR_PERIOD_CODES: readonly string[] = Object.freeze([
  HR_CODES.close,
  HR_CODES.export,
]);

/** HR pages the search assistant does not know by name. */
export type HrPageKey =
  "hr.team" | "hr.approvals" | "hr.shifts" | "hr.payroll" | "hr.salaries";

/** Every HR page's address; `ROUTES` includes them. */
export const HR_ROUTES = Object.freeze({
  hrToday: "/hr/today",
  hrTime: "/hr/time",
  hrRequests: "/hr/requests",
  hrHolidays: "/hr/holidays",
  hrProfile: "/hr/profile",
  hrLeave: "/hr/leave",
  hrLeaveReview: "/hr/leave/review",
  hrAnnouncements: "/hr/announcements",
  hrAnnouncementsManage: "/hr/announcements/manage",
  hrNotifications: "/hr/notifications",
  hrPayslips: "/hr/payslips",
  hrPayslipImport: "/hr/payslips/import",
  hrPayroll: "/hr/payroll",
  hrSalaries: "/hr/payroll/salaries",
  hrPayrollSettings: "/hr/payroll/settings",
  hrFrozenPeriods: "/hr/time/periods",
  hrTeam: "/hr/team",
  hrApprovals: "/hr/approvals",
  hrReview: "/hr/review",
  hrEmployees: "/hr/employees",
  hrPeriods: "/hr/periods",
  hrSettings: "/hr/settings",
  hrShifts: "/hr/shifts",
  hrRoster: "/hr/roster",
} as const);

/** The HR module root; every HR page lives under it. */
export const HR_ROOT = "/hr";

/** A locale-free pathname at or below the HR module root. */
export function isHrPath(pathname: string): boolean {
  return pathname === HR_ROOT || pathname.startsWith(`${HR_ROOT}/`);
}

export const hrDayPath = (businessDate: string) =>
  `${HR_ROUTES.hrTime}/${encodeURIComponent(businessDate)}`;
export const hrPeriodPath = (periodId: string) =>
  `${HR_ROUTES.hrPeriods}/${encodeURIComponent(periodId)}`;

/** The parts of a person's page; each opens only with its own permission. */
export const PERSON_TABS = [
  "job",
  "shift",
  "private",
  "files",
  "warnings",
  "pay",
  "access",
] as const;
export type PersonTab = (typeof PERSON_TABS)[number];
/** A person's page. It opens on their job unless a link names another part. */
export const hrPersonPath = (employeeId: string, tab: PersonTab = "job") =>
  `${HR_ROUTES.hrEmployees}/${encodeURIComponent(employeeId)}${tab === "job" ? "" : `?tab=${tab}`}`;

/** What a page address is read from. */
export interface ParamReader {
  get(name: string): string | null;
}
/**
 * A record identifier safe to place in a URL. The server still resolves it
 * through the tenant boundary; this only refuses shapes no ID can have.
 */
export const isRecordId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_;-]{1,64}$/.test(value);

type EmployeesUrlState =
  | { readonly mode: "LIST"; readonly invalid: boolean }
  | { readonly mode: "NEW" }
  | { readonly mode: "FILE" };

export function readEmployeesUrl(params: ParamReader): EmployeesUrlState {
  const mode = params.get("mode");
  if (mode === "new") return { mode: "NEW" };
  if (mode === "file") return { mode: "FILE" };
  return {
    mode: "LIST",
    invalid: mode !== null || params.get("employee") !== null,
  };
}

/** Where a link from before people had a page of their own leads now. */
export function movedEmployeeLink(params: ParamReader): string | null {
  const employeeId = params.get("employee");
  return params.get("mode") === "edit" && isRecordId(employeeId)
    ? hrPersonPath(
        employeeId,
        params.get("focus") === "schedule" ? "shift" : "job",
      )
    : null;
}

/** The month view on the last days up to today, with who has one to fix. */
export const pastDaysPath = `${HR_ROUTES.hrTeam}?view=days`;
/** A month of one's team, or the days gone by that are still to fix. */
export const isTeamMonth = (view: string | null): boolean =>
  view === "month" || view === "days";
/** What only the month is narrowed by; the site is Team's own. */
export const TEAM_MONTH_KEYS = [
  "from",
  "to",
  "q",
  "show",
  "department",
] as const;
const OLD_REVIEW_KEYS = ["tab", "from", "to", "q"] as const;

/**
 * Where a link to the old review list leads now, with what it asked for left
 * in `query`: a range, a name or a tab is about the month, else it is Team
 * today. One day of one person still opens at the old address.
 */
export function movedReviewList(query: URLSearchParams): string {
  for (const key of ["employee", "date", "focus"]) query.delete(key);
  if (OLD_REVIEW_KEYS.some((key) => query.has(key))) {
    const certified = query.get("tab")?.toLowerCase() === "certified";
    query.set("view", certified ? "month" : "days");
    query.delete("tab");
  }
  return HR_ROUTES.hrTeam;
}

/** Parts of Me that open in its place, with an address of their own. */
const ME_VIEWS = ["details", "documents", "letters"] as const;
export type MeView = (typeof ME_VIEWS)[number];
export const mePath = (view: MeView) => `${HR_ROUTES.hrProfile}?view=${view}`;
export const readMeView = (params: ParamReader): MeView | null =>
  ME_VIEWS.find((view) => view === params.get("view")) ?? null;
/** One warning letter to the reader, inside their list of letters. */
export const myLetterPath = (id: string) =>
  `${mePath("letters")}&letter=${encodeURIComponent(id)}`;

/**
 * Menu entries whose own page is not built yet, and the page that stands in
 * for each. Whoever builds the page changes its line here to the new address
 * and permissions; the menu, the bottom bar, Home and search follow. The old
 * page's address keeps working either way.
 */
const STAND_INS = Object.freeze({
  // Shown to somebody who looks after another's team too, while that person is
  // away (`useVisibleNavigation`).
  "hr.team": {
    href: HR_ROUTES.hrTeam,
    labelKey: "hrTeam",
    permissionCodes: [HR_CODES.review],
  },
  // Shown to stand-ins and named approvers too, while something waits for
  // them (`useVisibleNavigation`).
  "hr.approvals": {
    href: HR_ROUTES.hrApprovals,
    labelKey: "hrApprovals",
    permissionCodes: [HR_CODES.review, HR_CODES.requests],
    permissionMode: "ANY",
  },
} as const);

/**
 * HR's part of the destination registry (see `STATIC_DESTINATIONS`). The menu
 * entries come first, in menu order; pages reached from another page and the
 * jobs to do on them follow.
 */
export const HR_DESTINATIONS: readonly StaticDestination[] = Object.freeze([
  {
    key: "hr.today",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrToday,
    labelKey: "hrToday",
    aliases: ["วันนี้", "ลงเวลาวันนี้", "today", "attendance today"],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.requests",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrRequests,
    labelKey: "hrRequests",
    menuLabelKey: "menu.requests",
    covers: [HR_ROUTES.hrLeave],
    aliases: [
      "คำขอของฉัน",
      "คำขอแก้ไขเวลา",
      "my requests",
      "attendance requests",
    ],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.payslips",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrPayslips,
    labelKey: "hrPayslips",
    unless: PAYSLIPS_OFF.own,
    menuLabelKey: "menu.pay",
    aliases: ["payslips", "pay", "สลิปเงินเดือน"],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.profile",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrProfile,
    labelKey: "hrProfile",
    menuLabelKey: "menu.me",
    covers: [HR_ROUTES.hrTime, HR_ROUTES.hrHolidays],
    aliases: [
      "โปรไฟล์",
      "ข้อมูลของฉัน",
      "ตารางงานของฉัน",
      "profile",
      "my schedule",
      "my shift",
    ],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.team",
    kind: "PAGE",
    module: "hr",
    ...STAND_INS["hr.team"],
    covers: [HR_ROUTES.hrReview],
    aliases: ["ทีม", "ทีมวันนี้", "ลูกทีม", "team", "team today", "my team"],
    menu: true,
  },
  {
    key: "hr.approvals",
    kind: "PAGE",
    module: "hr",
    ...STAND_INS["hr.approvals"],
    covers: [HR_ROUTES.hrLeaveReview],
    menuLabelKey: "menu.approvals",
    aliases: [
      "รออนุมัติ",
      "อนุมัติ",
      "ตรวจคำขอลา",
      "approvals",
      "approve",
      "leave review",
    ],
    menu: true,
  },
  {
    key: "hr.employees",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrEmployees,
    labelKey: "hrEmployees",
    aliases: [
      "พนักงาน",
      "รายชื่อพนักงาน",
      "ทะเบียนพนักงาน",
      "employees",
      "staff",
      "people",
    ],
    permissionCodes: [HR_CODES.peopleRead],
    menu: true,
  },
  {
    key: "hr.shifts",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrShifts,
    labelKey: "hrShifts",
    covers: [HR_ROUTES.hrRoster],
    aliases: [
      "กะ",
      "กะการทำงาน",
      "ตารางกะ",
      "จัดกะ",
      "shifts",
      "roster",
      "rota",
    ],
    permissionCodes: [HR_CODES.schedule],
    menu: true,
  },
  {
    key: "hr.announcements",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrAnnouncements,
    labelKey: "hrAnnouncements",
    menuLabelKey: "menu.news",
    aliases: [
      "announcements",
      "news",
      "ประกาศ",
      "ข่าว",
      "manage announcements",
      "จัดการประกาศ",
    ],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.periods",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrPeriods,
    labelKey: "hrPeriods",
    aliases: [
      "งวด",
      "ปิดงวด",
      "งวดเวลา",
      "month end",
      "periods",
      "close period",
      "pay period",
    ],
    permissionCodes: HR_PERIOD_CODES,
    permissionMode: "ANY",
    menu: true,
  },
  {
    key: "hr.payroll",
    kind: "PAGE",
    module: "hr",
    // "Payslip files" for whoever may not read pay: `entryNames.ts`.
    href: HR_ROUTES.hrPayroll,
    labelKey: "hrPayroll",
    unless: PAYSLIPS_OFF.payroll,
    covers: [HR_ROUTES.hrPayslipImport],
    aliases: [
      "เงินเดือน",
      "ทำเงินเดือน",
      "ไฟล์สลิป",
      "payroll",
      "pay run",
      "payslip files",
    ],
    permissionCodes: [PAYROLL_CODES.read, HR_CODES.payslips],
    permissionMode: "ANY",
    menu: true,
  },
  {
    key: "hr.settings",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrSettings,
    labelKey: "hrSettings",
    menuLabelKey: "menu.settings",
    aliases: ["ตั้งค่า hr", "ตั้งค่าบุคคล", "hr settings", "settings"],
    permissionCodes: HR_SETTINGS_CODES,
    permissionMode: "ANY",
    menu: true,
  },
  {
    key: "hr.task.clock",
    kind: "TASK",
    module: "hr",
    href: HR_ROUTES.hrToday,
    labelKey: "taskClock",
    parent: "hr.today",
    aliases: [
      "ลงเวลา",
      "เข้างาน",
      "ออกงาน",
      "ตอกบัตร",
      "สแกนนิ้ว",
      "clock in",
      "clock out",
      "punch",
      "check in",
      "check out",
    ],
    permissionCodes: [HR_CODES.self],
  },
  {
    key: "hr.time",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrTime,
    labelKey: "hrTime",
    aliases: [
      "ประวัติเวลา",
      "เวลาทำงาน",
      "time history",
      "attendance history",
      "timesheet",
    ],
    permissionCodes: [HR_CODES.self],
  },
  {
    key: "hr.task.correction",
    kind: "TASK",
    module: "hr",
    href: HR_ROUTES.hrTime,
    labelKey: "taskCorrection",
    parent: "hr.time",
    aliases: [
      "แก้เวลา",
      "ขอแก้เวลา",
      "ลืมลงเวลา",
      "ลืมตอกบัตร",
      "ลืมเข้างาน",
      "ลืมออกงาน",
      "คำขอแก้เวลา",
      "correction",
      "fix time",
      "forgot to clock",
      "missed punch",
      "time correction",
    ],
    permissionCodes: [HR_CODES.self],
    needs: "DATE",
  },
  {
    key: "hr.frozenPeriods",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrFrozenPeriods,
    labelKey: "hrFrozenPeriods",
    aliases: ["closed attendance periods", "งวดเวลาที่ปิดแล้ว"],
    permissionCodes: [HR_CODES.self],
  },
  {
    key: "hr.leave",
    kind: "PAGE",
    module: "hr",
    href: `${HR_ROUTES.hrRequests}?kind=leave`,
    labelKey: "hrLeave",
    aliases: ["leave", "การลา"],
    permissionCodes: [HR_CODES.self],
  },
  {
    key: "hr.holidays",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrHolidays,
    labelKey: "hrHolidays",
    aliases: [
      "วันหยุดของฉัน",
      "วันหยุดบริษัท",
      "company holidays",
      "my holidays",
    ],
    permissionCodes: [HR_CODES.self],
  },
  {
    key: "hr.notifications",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrNotifications,
    labelKey: "hrNotifications",
    aliases: ["notifications", "การแจ้งเตือน"],
    permissionCodes: [HR_CODES.self],
  },
  {
    key: "hr.review",
    kind: "PAGE",
    module: "hr",
    href: pastDaysPath,
    labelKey: "hrReview",
    aliases: [
      "ตรวจ",
      "ตรวจคำขอ",
      "อนุมัติเวลา",
      "รับรองเวลา",
      "ข้อยกเว้น",
      "review",
      "approve time",
      "exceptions",
      "queue",
      "certify",
    ],
    permissionCodes: [HR_CODES.review],
  },
  {
    key: "hr.task.reviewDay",
    kind: "TASK",
    module: "hr",
    href: pastDaysPath,
    labelKey: "taskReviewDay",
    parent: "hr.review",
    aliases: [
      "ตรวจวัน",
      "ตรวจคำขอแก้เวลา",
      "รับรองวัน",
      "review day",
      "review employee day",
      "review request",
    ],
    permissionCodes: [HR_CODES.review],
    needs: "EMPLOYEE_DATE",
  },
  {
    key: "hr.payslipImport",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrPayslipImport,
    labelKey: "hrPayslipImport",
    unless: PAYSLIPS_OFF.files,
    aliases: ["import payslips", "นำเข้าสลิปเงินเดือน"],
    permissionCodes: [HR_CODES.payslips],
  },
  {
    key: "hr.salaries",
    kind: "PAGE",
    module: "hr",
    href: HR_ROUTES.hrSalaries,
    labelKey: "hrSalaries",
    aliases: ["เงินเดือน", "ฐานเงินเดือน", "salaries", "salary", "wages"],
    permissionCodes: [PAYROLL_CODES.read],
  },
  {
    key: "hr.newEmployee",
    kind: "TASK",
    module: "hr",
    href: `${HR_ROUTES.hrEmployees}?mode=new`,
    labelKey: "newEmployee",
    parent: "hr.employees",
    aliases: [
      "เพิ่มพนักงาน",
      "พนักงานใหม่",
      "add employee",
      "new employee",
      "new hire",
    ],
    permissionCodes: [HR_CODES.peopleManage],
  },
  {
    key: "hr.task.editSchedule",
    kind: "TASK",
    module: "hr",
    href: HR_ROUTES.hrEmployees,
    labelKey: "taskEditSchedule",
    parent: "hr.employees",
    aliases: [
      "แก้ตารางงาน",
      "ตารางงาน",
      "กะงาน",
      "เวลาเข้างาน",
      "edit schedule",
      "work schedule",
      "shift",
    ],
    // The usual week is part of the employee's record.
    permissionCodes: [HR_CODES.peopleManage],
    needs: "EMPLOYEE",
  },
  {
    key: "hr.task.exportPeriod",
    kind: "TASK",
    module: "hr",
    href: HR_ROUTES.hrPeriods,
    labelKey: "taskExportPeriod",
    parent: "hr.periods",
    aliases: [
      "ส่งออก",
      "ส่งออกงวด",
      "ดาวน์โหลด",
      "csv",
      "export",
      "export period",
      "download",
    ],
    permissionCodes: [HR_CODES.export],
    needs: "DATE_RANGE",
  },
  {
    key: "hr.settings.holidays",
    kind: "SECTION",
    module: "hr",
    href: `${HR_ROUTES.hrSettings}?section=holidays`,
    labelKey: "settingsHolidays",
    parent: "hr.settings",
    aliases: [
      "วันหยุด",
      "ตั้งวันหยุด",
      "วันหยุดนักขัตฤกษ์",
      "holidays",
      "holiday",
      "public holiday",
    ],
    permissionCodes: [CODE.companyHolidays.read],
  },
  {
    key: "hr.settings.access",
    kind: "SECTION",
    module: "hr",
    href: `${HR_ROUTES.hrSettings}?section=access`,
    labelKey: "settingsAccess",
    parent: "hr.settings",
    aliases: [
      "สิทธิ์",
      "สิทธิ์ hr",
      "หัวหน้างาน",
      "ให้สิทธิ์",
      "access",
      "permissions",
      "supervisor role",
    ],
    // The address leads to the Access page, or to the people for somebody
    // who gives Staff and Team lead only.
    permissionCodes: [CODE.accessAdministration.read, HR_CODES.basicRoles],
    permissionMode: "ANY",
  },
  {
    key: "hr.settings.policy",
    kind: "SECTION",
    module: "hr",
    href: `${HR_ROUTES.hrSettings}?section=policy`,
    labelKey: "settingsPolicy",
    parent: "hr.settings",
    aliases: [
      "นโยบาย",
      "กฎการลงเวลา",
      "คอลัมน์ csv",
      "policy",
      "rules",
      "csv columns",
    ],
    permissionCodes: [HR_CODES.rules],
  },
] satisfies readonly StaticDestination[]);
