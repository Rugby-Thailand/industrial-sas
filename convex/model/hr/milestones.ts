/** Dates an employment reaches by itself. Pure. */
import { addDays } from "./calendar";
import { anniversary } from "./policy";

export interface MilestonePolicy {
  readonly probationDays: number;
  readonly maleRetirementAge: number;
  readonly femaleRetirementAge: number;
  readonly socialSecurityAge: number;
}

/** The day a person turns `age`; 29 February counts as the 28th. */
export const birthday = (birthDate: string, age: number) =>
  anniversary(birthDate, Number(birthDate.slice(0, 4)) + age);

/** When the employee reaches the milestone, or null when it cannot be told. */
export function dueMilestone(
  kind: "PROBATION" | "RETIREMENT" | "SOCIAL_SECURITY",
  policy: MilestonePolicy,
  employee: {
    readonly employmentStartDate: string;
    readonly probationEndDate?: string | undefined;
    readonly probationConfirmedDate?: string | undefined;
  },
  profile: {
    readonly birthDate?: string | undefined;
    readonly gender?: string | undefined;
  } | null,
): string | null {
  if (kind === "PROBATION")
    return employee.probationConfirmedDate !== undefined
      ? null
      : (employee.probationEndDate ??
          // The start date is the first day of probation.
          addDays(employee.employmentStartDate, policy.probationDays - 1));
  if (profile?.birthDate === undefined) return null;
  if (kind === "SOCIAL_SECURITY")
    return birthday(profile.birthDate, policy.socialSecurityAge);
  const age =
    profile.gender === "FEMALE"
      ? policy.femaleRetirementAge
      : profile.gender === "MALE"
        ? policy.maleRetirementAge
        : // Unknown or other: the earlier age, so HR hears in time.
          Math.min(policy.femaleRetirementAge, policy.maleRetirementAge);
  return birthday(profile.birthDate, age);
}
