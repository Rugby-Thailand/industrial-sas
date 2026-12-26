import { HR_CODES, hasNavigationPermission } from "@/lib/navigation";

/** Whether search finds employees too, or only pages (the placeholder scope). */
export function searchesPeople(granted: readonly string[]): boolean {
  return (
    granted.includes(HR_CODES.self) &&
    hasNavigationPermission(
      [HR_CODES.review, HR_CODES.peopleRead],
      granted,
      "ANY",
    )
  );
}
