import { addDays, isIsoDate } from "./calendar";
import { validateWorkRules, type WorkRules } from "./workRules";

export const POLICY_PRESET = "TH_LPA_MINIMUM_2026_10_11";
export type PolicyCapability = "LEAVE" | "ANNOUNCEMENTS" | "PAYSLIPS";
export type PolicyConfig = {
  annualDays: number;
  firstYearAnnualDays: number;
  sickPaidDays: number;
  personalDays: number;
  maternityDays: number;
  maternityPaidDays: number;
  spouseDays: number;
  newbornCareDays: number;
  newbornCarePayPercent: number;
  militaryPaidDays: number;
  announcementAudience: "ORGANIZATION" | "SITE";
  announcementAcknowledgment: boolean;
  verificationMinutes: number;
  downloadSeconds: number;
  requireFileHash: boolean;
  hashAlgorithm: "SHA256";
  workRules?: WorkRules;
};
/** Statutory leave floors only; work rules never receive defaults. */
type LegacyPolicyConfig = Omit<PolicyConfig, "workRules">;
export const thailandDefaults = (): LegacyPolicyConfig => ({
  annualDays: 6,
  firstYearAnnualDays: 0,
  sickPaidDays: 30,
  personalDays: 3,
  maternityDays: 120,
  maternityPaidDays: 60,
  spouseDays: 15,
  newbornCareDays: 15,
  newbornCarePayPercent: 50,
  militaryPaidDays: 60,
  announcementAudience: "ORGANIZATION",
  announcementAcknowledgment: false,
  verificationMinutes: 5,
  downloadSeconds: 60,
  requireFileHash: true,
  hashAlgorithm: "SHA256",
});
export const POLICY_SOURCES = [
  {
    title: "Thai employee rights / Labour Protection Act",
    url: "https://www.mol.go.th/employee/สิทธิหน้าที่นายจ้าง-ลูกจ้าง",
  },
  {
    title: "Labour Protection Act No. 7 (personal leave)",
    url: "https://www.mol.go.th/wp-content/uploads/sites/2/2019/07/labour_2541_7.pdf",
  },
  {
    title: "Labour Protection Act No. 9; effective 7 December 2025",
    url: "https://ratchakitcha.soc.go.th/documents/89818.pdf",
  },
];
const floors: Partial<Record<keyof PolicyConfig, number>> = {
  annualDays: 6,
  firstYearAnnualDays: 0,
  sickPaidDays: 30,
  personalDays: 3,
  maternityDays: 120,
  maternityPaidDays: 60,
  spouseDays: 15,
  newbornCareDays: 15,
  newbornCarePayPercent: 50,
  militaryPaidDays: 60,
};
/** Paid caps are independent from statutory leave duration (sick/military are unlimited). */
export function validatePolicy(
  config: PolicyConfig,
  previous?: PolicyConfig,
): string | null {
  for (const [field, minimum] of Object.entries(floors)) {
    const value = config[field as keyof PolicyConfig];
    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < minimum ||
      value > 366
    )
      return field;
    const old = previous?.[field as keyof PolicyConfig];
    if (typeof old === "number" && value < old)
      return `HIGHER_BENEFIT:${field}`;
  }
  if (config.maternityPaidDays > config.maternityDays)
    return "maternityPaidDays";
  if (config.newbornCarePayPercent > 100) return "newbornCarePayPercent";
  if (
    !Number.isInteger(config.verificationMinutes) ||
    config.verificationMinutes < 2 ||
    config.verificationMinutes > 15
  )
    return "verificationMinutes";
  if (
    !Number.isInteger(config.downloadSeconds) ||
    config.downloadSeconds < 1 ||
    config.downloadSeconds > 60
  )
    return "downloadSeconds";
  return validateWorkRules(config.workRules);
}
/** Work rules belong to the attendance/leave policy record only. */
export function validatePolicyCapability(
  capability: PolicyCapability,
  config: PolicyConfig,
): string | null {
  return config.workRules !== undefined && capability !== "LEAVE"
    ? "workRules:CAPABILITY"
    : null;
}
/** Leap-day anniversaries mature on the last day of February in non-leap years. */
export function anniversary(startDate: string, year: number): string {
  const candidate = `${year}${startDate.slice(4)}`;
  return isIsoDate(candidate) ? candidate : `${year}-02-28`;
}
export function annualPeriod(startDate: string, date: string) {
  const year = Number(date.slice(0, 4));
  let start = anniversary(startDate, year);
  if (start > date) start = anniversary(startDate, year - 1);
  if (start < startDate) start = startDate;
  return {
    start,
    end: addDays(anniversary(startDate, Number(start.slice(0, 4)) + 1), -1),
    eligible: date >= anniversary(startDate, Number(startDate.slice(0, 4)) + 1),
  };
}
/** Leave an employer may offer beyond the law; off until HR enables it. */
export const OPTIONAL_LEAVE_TYPES = [
  "UNPAID_PERSONAL",
  "UNPAID_SICK",
  "UNPAID_MATERNITY",
  "ORDINATION",
] as const;
export const LEAVE_TYPES = [
  "ANNUAL",
  "SICK",
  "PERSONAL",
  "MATERNITY",
  "SPOUSE",
  "NEWBORN_CARE",
  "STERILIZATION",
  "MILITARY",
  "TRAINING",
  ...OPTIONAL_LEAVE_TYPES,
] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
/** Reviewers may decline these; statutory notices only on a conflict. */
export const DISCRETIONARY_LEAVE_TYPES: ReadonlySet<string> = new Set([
  "ANNUAL",
  "PERSONAL",
  "TRAINING",
  ...OPTIONAL_LEAVE_TYPES,
]);
/** Maternity runs over every calendar day, workday or not. */
export const coversEveryDate = (type: LeaveType) =>
  type === "MATERNITY" || type === "UNPAID_MATERNITY";
/**
 * The share of a planned day an hourly leave uses, rounded down to 1/1024.
 * Binary fractions add and subtract exactly, so a balance never drifts.
 */
export const partialDays = (minutes: number, plannedMinutes: number) =>
  Math.floor((Math.min(minutes, plannedMinutes) * 1024) / plannedMinutes) /
  1024;
/**
 * How much of one leave date the employer pays, 0 to 1 (before
 * `payPercent`): paid days fill the dates in order and may end mid-date.
 */
export function paidShare(
  request: {
    readonly dates: readonly string[];
    readonly days: number;
    readonly paidDays: number;
  },
  date: string,
): number {
  const index = request.dates.indexOf(date);
  if (index < 0 || request.days === 0) return 0;
  return request.days < 1
    ? request.paidDays / request.days
    : Math.max(0, Math.min(1, request.paidDays - index));
}
export const ACCOUNT_TYPES = [
  "ANNUAL",
  "SICK",
  "PERSONAL",
  "MILITARY",
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export function accountPeriod(
  type: AccountType,
  employmentStart: string,
  date: string,
) {
  return type === "ANNUAL"
    ? annualPeriod(employmentStart, date)
    : {
        start: `${date.slice(0, 4)}-01-01`,
        end: `${date.slice(0, 4)}-12-31`,
        eligible: true,
      };
}
export function grantFor(
  type: AccountType,
  config: PolicyConfig,
  eligible: boolean,
) {
  return type === "ANNUAL"
    ? eligible
      ? config.annualDays
      : config.firstYearAnnualDays
    : type === "SICK"
      ? config.sickPaidDays
      : type === "PERSONAL"
        ? config.personalDays
        : config.militaryPaidDays;
}
