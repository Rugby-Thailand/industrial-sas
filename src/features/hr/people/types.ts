import type { EmploymentState } from "../EmploymentStateBadge";

/** One person of the list, as the server answers it. */
export type EmployeeRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly displayName: string;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly employmentState?: EmploymentState | undefined;
  readonly separation?: { readonly lastWorkingDate: string } | undefined;
  readonly leaving?:
    { readonly lastDay: string; readonly failed: boolean } | undefined;
  readonly siteCode: string;
  readonly linkedUserId?: string | undefined;
  /** An invitation to the app is out. */
  readonly invited?: boolean | undefined;
  readonly linkedName?: string | undefined;
  readonly linkedActive: boolean;
  readonly linkedSelfAccess?: boolean | undefined;
  readonly supervisorName?: string | null | undefined;
  readonly supervisorReviewAccess?: boolean | undefined;
  readonly supervisorUserId?: string | undefined;
  readonly departmentId?: string | undefined;
  readonly departmentName?: string | undefined;
  readonly positionId?: string | undefined;
  readonly positionName?: string | undefined;
  readonly levelId?: string | undefined;
  readonly levelName?: string | undefined;
};
