/**
 * The stack eligibility checklist shown beside the selected upper pallet
 * (ux-026). `stackPreview` reports one blocking code; each code maps to the
 * check it fails, so the operator sees what passed and what to fix while
 * the selection stays in place. Unknown codes fail the "other" check.
 */
export type StackCheck =
  | "support-allows"
  | "upper-free"
  | "support-ready"
  | "support-free"
  | "levels"
  | "footprint"
  | "height"
  | "collision"
  | "condition"
  | "other";
export type StackCheckState = "pass" | "fail" | "pending";

const FAILS: Readonly<Record<string, StackCheck>> = {
  STACK_LIMITS_REQUIRED: "support-allows",
  STACK_PALLET_ONLY: "support-allows",
  PALLET_SUPPORTING_STACK: "upper-free",
  MOVE_ALREADY_ACTIVE: "upper-free",
  STACK_CYCLE: "upper-free",
  STACK_SUPPORT_UNAVAILABLE: "support-ready",
  STACK_SUPPORT_MOVING: "support-ready",
  STACK_SUPPORT_OCCUPIED: "support-free",
  STACK_LEVELS_EXCEEDED: "levels",
  OUTSIDE_LOCATION: "footprint",
  POSITION_INVALID: "footprint",
  SUPPORT_REQUIRED: "footprint",
  HEIGHT_EXCEEDED: "height",
  SPACE_OCCUPIED: "collision",
  UNAVAILABLE_AREA: "collision",
  STORAGE_CONDITION_MISMATCH: "condition",
};
const ORDER: readonly StackCheck[] = [
  "upper-free",
  "support-ready",
  "support-allows",
  "levels",
  "support-free",
  "footprint",
  "height",
  "collision",
  "condition",
];

/**
 * The checklist rows for a preview. Every check passes when the preview has
 * no error. A preview reports only its first failure, so with an error the
 * failing check is marked and the others read as not yet checked.
 */
export function stackChecklist(
  selected: boolean,
  error: string | null | undefined,
): { check: StackCheck; state: StackCheckState }[] {
  const failed = error ? (FAILS[error] ?? "other") : null;
  const rows = ORDER.map((check) => ({
    check,
    state:
      !selected || (failed && failed !== check)
        ? ("pending" as const)
        : failed === check
          ? ("fail" as const)
          : ("pass" as const),
  }));
  return failed === "other"
    ? [...rows, { check: "other", state: "fail" }]
    : rows;
}
