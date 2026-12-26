/** What `hr/roster:roster` answers, as the shift screens read it. */

export const COLORS = [
  "sky",
  "teal",
  "green",
  "amber",
  "rose",
  "violet",
  "slate",
] as const;
export type ShiftColor = (typeof COLORS)[number];

export interface ShiftRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description?: string;
  readonly color: ShiftColor;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
  readonly breakMinutes: number;
  readonly version: number;
}

export interface AssignedShift {
  readonly kind: "SHIFT";
  readonly shiftId?: string;
  readonly code: string;
  readonly name: string;
  readonly color: ShiftColor;
  readonly version: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
}
export type Assignment = null | { readonly kind: "OFF" } | AssignedShift;

export interface DayPlanView {
  readonly kind: "SCHEDULED" | "NONWORKING";
  readonly startTime?: string;
  readonly endTime?: string;
  readonly endsNextDay?: boolean;
  readonly shiftCode?: string;
  readonly reason?: string;
  readonly holidayName?: string;
}

/** Why the server will not change a day. */
export type CellLock =
  | "RECORDED"
  | "PERIOD_CLOSED"
  | "FROZEN"
  | "LEAVE_CLAIMED"
  | "EMPLOYEE_SITE_MISMATCH"
  | "EMPLOYEE_INACTIVE"
  | "NOT_EMPLOYED";

export interface RosterCell {
  readonly date: string;
  readonly revision: number;
  readonly assignment: Assignment;
  readonly plan: DayPlanView;
  readonly recorded: boolean;
  readonly lock: CellLock | null;
}

export interface RosterPerson {
  readonly id: string;
  readonly code: string;
  readonly displayName: string;
  readonly status: string;
  readonly departmentName: string | null;
  readonly cells: readonly RosterCell[];
}

export interface RosterDate {
  readonly date: string;
  /** ISO weekday: Monday is 1. */
  readonly weekday: number;
  readonly holidayName?: string;
}

export interface RosterAnswer {
  readonly ok: true;
  readonly today: string;
  readonly dates: readonly RosterDate[];
  readonly shifts: readonly ShiftRow[];
  readonly page: readonly RosterPerson[];
  readonly isDone: boolean;
}
