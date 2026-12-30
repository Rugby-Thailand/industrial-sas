import type { EmployeeRecord } from "../employeeForm/employeeDraft";
import type { EmploymentState } from "../EmploymentStateBadge";

/** One employee as the person page reads them. */
export type PersonRecord = EmployeeRecord & {
  readonly siteCode: string;
  readonly siteName?: string;
  readonly employmentState?: EmploymentState;
  readonly linkedActive?: boolean;
  /** A last day HR entered ahead; `failed` when it was due and is not saved. */
  readonly leaving?: {
    readonly id: string;
    readonly version: number;
    readonly type: "RESIGNATION" | "TERMINATION";
    readonly lastDay: string;
    readonly failed: boolean;
    readonly problem?: string;
    /** It is still ahead, and could not be saved as things are now. */
    readonly blocked?: true;
    /** It has ended app access already; whether taking it back returns that. */
    readonly accessEnded?: true;
    readonly accessReturns?: boolean;
  };
  /** People still working who have this person as their supervisor. */
  readonly reports?: { readonly count: number; readonly more: boolean };
  /** Only when the reader may open the supervisor's own page. */
  readonly supervisorEmployeeId?: string;
};

/** A loaded `{ ok: true, ... }` answer, or undefined while loading/refused. */
export function answer<Value>(outcome: unknown): Value | undefined {
  const result = outcome as
    | { readonly ok?: boolean; readonly value?: { readonly ok?: boolean } }
    | undefined;
  return result?.ok === true && result.value?.ok === true
    ? (result.value as Value)
    : undefined;
}
