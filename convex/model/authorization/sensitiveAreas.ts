/**
 * The four things the Access page answers for: who sees salaries, private
 * details and warnings, and who gives access. One list for the server, which
 * looks for the people, and for the screens, which mark the roles. Pure: no
 * Convex runtime.
 */
import { CODE } from "./featureRegistry";

export const SENSITIVE_AREAS = [
  "salaries",
  "private",
  "warnings",
  "access",
] as const;
export type SensitiveArea = (typeof SENSITIVE_AREAS)[number];

/** Why somebody is on a list although they do not hold the area itself. */
export const PARTLY_REASONS = ["payslipFiles", "bankFile"] as const;
export type PartlyReason = (typeof PARTLY_REASONS)[number];

/** The workplaces a member may see: every one, some, or none yet. */
export type Workplaces = "all" | "some" | "none";

interface AreaRule {
  readonly codes: readonly string[];
  /** The fewest workplaces a member needs before the codes open anything. */
  readonly needs: Workplaces;
  /** Opens a part of the area only: the person counts, with the reason. */
  readonly partly?: {
    readonly code: string;
    readonly reason: PartlyReason;
    readonly needs: Workplaces;
  };
}

export const AREA_RULES: Readonly<Record<SensitiveArea, AreaRule>> = {
  // Payroll and payslip files cover every workplace, so they refuse a member
  // who has only some.
  salaries: {
    codes: Object.values(CODE.hrPayroll),
    needs: "all",
    // Uploaded payslips show pay.
    partly: {
      code: CODE.hrPayslipFiles.update,
      reason: "payslipFiles",
      needs: "all",
    },
  },
  private: {
    codes: Object.values(CODE.hrPrivate),
    needs: "some",
    // The file for the bank lists account numbers.
    partly: {
      code: CODE.hrPayroll.recordPayment,
      reason: "bankFile",
      needs: "all",
    },
  },
  warnings: { codes: [CODE.hrWarnings.update], needs: "some" },
  // Roles belong to the organization, not to a workplace.
  access: { codes: [CODE.accessAdministration.update], needs: "none" },
};

const REACH: Readonly<Record<Workplaces, number>> = {
  none: 0,
  some: 1,
  all: 2,
};

/** Whether somebody with these workplaces has the ones a rule needs. */
export const reachesFar = (has: Workplaces, needs: Workplaces) =>
  REACH[has] >= REACH[needs];

/** Where a member's roles count, from the limit on their membership. */
export const workplacesOf = (
  scopeMode: string,
  hasWorkplace: boolean,
): Workplaces =>
  scopeMode === "ORG_WIDE" ? "all" : hasWorkplace ? "some" : "none";

/** Gives Staff and Team lead only, which open none of the four areas. */
export const BASIC_ROLES_CODE = CODE.hrBasicRoles.update;

/**
 * What a set of codes opens, in the order of the page: all of it, or a part.
 * A role is judged by what it can open; a member by their own workplaces.
 */
export function reachOf(
  codes: Iterable<string>,
  workplaces: Workplaces = "all",
): ReadonlyMap<SensitiveArea, "all" | PartlyReason> {
  const held = new Set(codes);
  const reach = new Map<SensitiveArea, "all" | PartlyReason>();
  for (const area of SENSITIVE_AREAS) {
    const { codes: opening, needs, partly } = AREA_RULES[area];
    if (reachesFar(workplaces, needs) && opening.some((code) => held.has(code)))
      reach.set(area, "all");
    else if (
      partly !== undefined &&
      reachesFar(workplaces, partly.needs) &&
      held.has(partly.code)
    )
      reach.set(area, partly.reason);
  }
  return reach;
}

/** What a change of codes opens that was closed, or only partly open, before. */
export function newlyOpened(
  before: Iterable<string>,
  after: Iterable<string>,
  workplaces: Workplaces = "all",
): (SensitiveArea | PartlyReason)[] {
  const had = reachOf(before, workplaces);
  return [...reachOf(after, workplaces)].flatMap(([area, reach]) => {
    const old = had.get(area);
    if (old === "all" || old === reach) return [];
    return [reach === "all" ? area : reach];
  });
}
