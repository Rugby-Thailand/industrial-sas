import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";

export type PeriodPreview = Extract<
  RefValue<typeof hrRefs.periodPreview>,
  { ok: true }
>;
export type PeriodRow = Extract<
  PeriodPreview["view"],
  { rows: unknown }
>["rows"][number];
export type ClosingView = Exclude<
  Extract<PeriodPreview["view"], { kind: "CLOSING" }>,
  { state: "UNAVAILABLE" }
>;
export type CloseFailure = {
  readonly code: string;
  readonly employeeId?: string;
  readonly businessDate?: string;
};

/** Why the last close was stopped, while its draft is on screen. */
export function closeFailureOf(
  view: PeriodPreview["view"],
): CloseFailure | null {
  return (view.kind === "DRAFT" || view.kind === "PAGED") &&
    "closeFailure" in view &&
    view.closeFailure !== undefined
    ? (view.closeFailure as CloseFailure)
    : null;
}
