import type { HrSite } from "@/components/providers/HrAccessProvider";

export interface EmployeeRecord {
  readonly id: string;
  readonly code: string;
  readonly displayName: string;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly siteId: string;
  readonly linkedUserId?: string | undefined;
  /** Current names, so a selection outside the shown options keeps its label. */
  readonly linkedName?: string | undefined;
  readonly supervisorUserId?: string | undefined;
  readonly supervisorName?: string | null | undefined;
  /** `false` when the active linked account lacks HR self-service. */
  readonly linkedSelfAccess?: boolean | undefined;
  /** `false` when the active supervisor lacks HR team review. */
  readonly supervisorReviewAccess?: boolean | undefined;
  readonly employmentStartDate: string;
  readonly leaveServiceStartDate?: string | undefined;
  readonly employmentEndDate?: string | undefined;
  readonly branchId?: string | undefined;
  readonly branchName?: string | undefined;
  readonly departmentId?: string | undefined;
  readonly departmentName?: string | undefined;
  readonly positionId?: string | undefined;
  readonly positionName?: string | undefined;
  readonly levelId?: string | undefined;
  readonly levelName?: string | undefined;
  readonly employmentType?: "PERMANENT" | "FIXED_TERM" | undefined;
  readonly probationEndDate?: string | undefined;
  readonly probationConfirmedDate?: string | undefined;
  readonly firstEffectiveDate?: string | undefined;
  readonly latestEffectiveDate?: string | undefined;
  /** Offboarded: the record stays INACTIVE with this last day until reinstated. */
  readonly separation?:
    | {
        readonly type: "RESIGNATION" | "TERMINATION";
        readonly lastWorkingDate: string;
      }
    | undefined;
  readonly schedule?:
    | {
        readonly workDays: readonly number[];
        readonly startTime: string;
        readonly endTime: string;
        readonly endsNextDay: boolean;
        readonly breakMinutes: number;
      }
    | undefined;
  readonly version: number;
}

export interface Draft {
  code: string;
  displayName: string;
  siteId: string;
  userId: string;
  supervisorUserId: string;
  employmentStartDate: string;
  employmentEndDate: string;
  status: "ACTIVE" | "INACTIVE";
  branchId: string;
  departmentId: string;
  positionId: string;
  levelId: string;
  employmentType: "" | "PERMANENT" | "FIXED_TERM";
  onProbation: boolean;
  probationEndDate: string;
  /**
   * A new person's fixed shift, whose hours are copied; "" while it is still
   * to be chosen, OWN_HOURS for hours typed by hand and NO_SHIFT for later.
   */
  shift: string;
  hasSchedule: boolean;
  workDays: number[];
  startTime: string;
  endTime: string;
  endsNextDay: boolean;
  breakMinutes: string;
}

export const OWN_HOURS = "own";
export const NO_SHIFT = "none";

/** The week of a new person while no shift says otherwise. */
export const USUAL_HOURS: Pick<
  Draft,
  | "hasSchedule"
  | "workDays"
  | "startTime"
  | "endTime"
  | "endsNextDay"
  | "breakMinutes"
> = {
  hasSchedule: true,
  workDays: [1, 2, 3, 4, 5],
  startTime: "08:30",
  endTime: "17:30",
  endsNextDay: false,
  breakMinutes: "60",
};

export const draftOf = (
  employee: EmployeeRecord | undefined,
  sites: readonly HrSite[],
  today: string,
): Draft => ({
  code: employee?.code ?? "",
  displayName: employee?.displayName ?? "",
  siteId: employee?.siteId ?? (sites.length === 1 ? sites[0]!.id : ""),
  userId: employee?.linkedUserId ?? "",
  supervisorUserId: employee?.supervisorUserId ?? "",
  employmentStartDate: employee?.employmentStartDate ?? today,
  employmentEndDate: employee?.employmentEndDate ?? "",
  status: employee?.status ?? "ACTIVE",
  branchId: employee?.branchId ?? "",
  departmentId: employee?.departmentId ?? "",
  positionId: employee?.positionId ?? "",
  levelId: employee?.levelId ?? "",
  // New employees start permanent; an existing record without a type keeps none.
  employmentType:
    employee === undefined ? "PERMANENT" : (employee.employmentType ?? ""),
  onProbation: employee?.probationEndDate !== undefined,
  probationEndDate: employee?.probationEndDate ?? "",
  shift: OWN_HOURS,
  ...USUAL_HOURS,
  hasSchedule: employee === undefined || employee.schedule !== undefined,
  ...(employee?.schedule === undefined
    ? {}
    : {
        workDays: [...employee.schedule.workDays],
        startTime: employee.schedule.startTime,
        endTime: employee.schedule.endTime,
        endsNextDay: employee.schedule.endsNextDay,
        breakMinutes: String(employee.schedule.breakMinutes),
      }),
});

export type FieldErrors = Partial<Record<keyof Draft | "schedule", string>>;

/**
 * Org masters an ACTIVE employee needs because the organization has active
 * entries; an inactive employee may keep none.
 */
export interface Required {
  readonly departmentId: boolean;
  readonly positionId: boolean;
}

/** Client checks for fast feedback; the server re-validates every field. */
export function validate(
  draft: Draft,
  required: Required,
  t: (key: string) => string,
): FieldErrors {
  const errors: FieldErrors = {};
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(draft.code.trim()))
    errors.code = t("codeInvalid");
  if (draft.displayName.trim() === "") errors.displayName = t("nameRequired");
  if (draft.siteId === "") errors.siteId = t("siteRequired");
  if (draft.employmentStartDate === "")
    errors.employmentStartDate = t("dateRequired");
  if (
    draft.employmentEndDate !== "" &&
    draft.employmentEndDate < draft.employmentStartDate
  )
    errors.employmentEndDate = t("endBeforeStart");
  if (draft.userId !== "" && draft.userId === draft.supervisorUserId)
    errors.supervisorUserId = t("selfSupervisor");
  if (required.departmentId && draft.departmentId === "")
    errors.departmentId = t("departmentRequired");
  if (required.positionId && draft.positionId === "")
    errors.positionId = t("positionRequired");
  if (draft.onProbation && draft.probationEndDate === "")
    errors.probationEndDate = t("probationEndRequired");
  else if (
    draft.onProbation &&
    draft.employmentStartDate !== "" &&
    draft.probationEndDate < draft.employmentStartDate
  )
    errors.probationEndDate = t("probationBeforeStart");
  if (draft.shift === "") errors.shift = t("shiftRequired");
  if (draft.hasSchedule) {
    const breakMinutes = Number(draft.breakMinutes);
    if (draft.workDays.length === 0) errors.schedule = t("daysRequired");
    if (!Number.isInteger(breakMinutes) || breakMinutes < 0)
      errors.breakMinutes = t("breakInvalid");
  }
  return errors;
}

/** What every group of fields of the employee form works on. */
export interface FormParts {
  readonly id: string;
  readonly employee: EmployeeRecord | undefined;
  /** The saved record the dates are bound by; none for a new person. */
  readonly baseline: EmployeeRecord | undefined;
  readonly draft: Draft;
  readonly errors: FieldErrors;
  readonly codeHint: string;
  readonly set: <Key extends keyof Draft>(key: Key, value: Draft[Key]) => void;
}
