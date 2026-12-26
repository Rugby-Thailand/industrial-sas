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

interface AreaRule {
  readonly codes: readonly string[];
  /** Opens a part of the area only: the person counts, with the reason. */
  readonly partly?: { readonly code: string; readonly reason: PartlyReason };
}

export const AREA_RULES: Readonly<Record<SensitiveArea, AreaRule>> = {
  salaries: {
    codes: Object.values(CODE.hrPayroll),
    // Uploaded payslips show pay.
    partly: { code: CODE.hrPayslipFiles.update, reason: "payslipFiles" },
  },
  private: {
    codes: Object.values(CODE.hrPrivate),
    // The file for the bank lists account numbers.
    partly: { code: CODE.hrPayroll.recordPayment, reason: "bankFile" },
  },
  warnings: { codes: [CODE.hrWarnings.update] },
  access: { codes: [CODE.accessAdministration.update] },
};

/** Gives Staff and Team lead only, which open none of the four areas. */
export const BASIC_ROLES_CODE = CODE.hrBasicRoles.update;

/** What a set of codes opens, in the order of the page: all of it, or a part. */
export function reachOf(
  codes: Iterable<string>,
): ReadonlyMap<SensitiveArea, "all" | PartlyReason> {
  const held = new Set(codes);
  const reach = new Map<SensitiveArea, "all" | PartlyReason>();
  for (const area of SENSITIVE_AREAS) {
    const { codes: opening, partly } = AREA_RULES[area];
    if (opening.some((code) => held.has(code))) reach.set(area, "all");
    else if (partly !== undefined && held.has(partly.code))
      reach.set(area, partly.reason);
  }
  return reach;
}

/** What a change of codes opens that was closed, or only partly open, before. */
export function newlyOpened(
  before: Iterable<string>,
  after: Iterable<string>,
): (SensitiveArea | PartlyReason)[] {
  const had = reachOf(before);
  return [...reachOf(after)].flatMap(([area, reach]) => {
    const old = had.get(area);
    if (old === "all" || old === reach) return [];
    return [reach === "all" ? area : reach];
  });
}
