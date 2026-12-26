import { fail, ok, type Result } from "../result";

/*
 * The shared HR request state machine: an ordered list of approval steps
 * snapshotted at submission. Pure; every fact arrives as an argument.
 *
 *   PENDING ──approve last step──▶ APPROVED ──ask──▶ CANCELLATION_REQUESTED
 *     │ ▲                              ▲  └──keep──┘        │ confirm
 *     │ └──resubmit── RETURNED         └────────────        ▼
 *     ├──return(reason)──▶ RETURNED                     CANCELLED
 *     ├──reject(reason)──▶ REJECTED (terminal)
 *     └──withdraw──▶ WITHDRAWN (terminal)
 */

export const REQUEST_KINDS = [
  "OVERTIME",
  "OFFSITE",
  "HOLIDAY_CHANGE",
  "SHIFT_CHANGE",
  "SHIFT_SWAP",
  "EXPENSE",
  "ADVANCE",
] as const;
export type HrRequestKind = (typeof REQUEST_KINDS)[number];
/** Kinds a flow can be configured for; leave keeps its own records. */
export const FLOW_KINDS = [...REQUEST_KINDS, "LEAVE"] as const;
export type HrFlowKind = (typeof FLOW_KINDS)[number];
/** What a stand-in may cover; time has no approval flow of its own. */
export type HrDelegationKind = HrFlowKind | "TIME";
/** Requests that commit company money may never skip approval. */
export const MONEY_KINDS: ReadonlySet<string> = new Set([
  "OVERTIME",
  "EXPENSE",
  "ADVANCE",
]);

export type HrRequestStatus =
  | "PENDING"
  | "RETURNED"
  | "REJECTED"
  | "APPROVED"
  | "WITHDRAWN"
  | "CANCELLATION_REQUESTED"
  | "CANCELLED";
export type StepOutcome = "APPROVED" | "RETURNED" | "REJECTED";

export const MAX_FLOW_STEPS = 6;
export const MAX_STEP_APPROVERS = 20;
export const MAX_REQUEST_REASON = 1000;

export interface ResolvedStep {
  readonly label: string;
  /** Any HR administrator in site scope may decide an HR step. */
  readonly lane: "USERS" | "HR";
  readonly approverUserIds: readonly string[];
}

/**
 * The approver chain for one request. A step whose occupants are all
 * conflicted (the employee or the submitter) or that has nobody falls back
 * to HR, so nobody approves their own request and no request is orphaned.
 * A step that repeats an earlier one exactly is dropped.
 */
export function buildSteps(
  nodes: readonly {
    readonly label: string;
    readonly lane: "USERS" | "HR";
    readonly candidates: readonly string[];
  }[],
  conflictedUserIds: ReadonlySet<string>,
): readonly ResolvedStep[] {
  const seen = new Set<string>();
  const steps: ResolvedStep[] = [];
  for (const node of nodes) {
    const approvers =
      node.lane === "HR"
        ? []
        : [...new Set(node.candidates)]
            .filter((id) => !conflictedUserIds.has(id))
            .sort();
    const step: ResolvedStep =
      approvers.length === 0
        ? { label: node.label, lane: "HR", approverUserIds: [] }
        : { label: node.label, lane: "USERS", approverUserIds: approvers };
    const key = `${step.lane}:${step.approverUserIds.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    steps.push(step);
  }
  return steps;
}

export type DecisionRefusal =
  | "VERSION_CONFLICT"
  | "REQUEST_NOT_PENDING"
  | "REASON_REQUIRED"
  | "SELF_REVIEW"
  | "NOT_CURRENT_APPROVER";

/** Whether the actor may decide the current step, and for whom. */
export function authorizeStep(input: {
  readonly status: HrRequestStatus;
  readonly expectedStatus: HrRequestStatus;
  readonly version: number;
  readonly expectedVersion: number;
  readonly step: ResolvedStep | undefined;
  readonly actorUserId: string;
  readonly actorIsHr: boolean;
  readonly delegatorUserIds: readonly string[];
  readonly conflictedUserIds: ReadonlySet<string>;
  readonly reason: string | undefined;
  readonly reasonRequired: boolean;
}): Result<{ readonly onBehalfOfUserId?: string }, DecisionRefusal> {
  if (input.version !== input.expectedVersion) return fail("VERSION_CONFLICT");
  if (input.status !== input.expectedStatus || input.step === undefined)
    return fail("REQUEST_NOT_PENDING");
  if (input.conflictedUserIds.has(input.actorUserId))
    return fail("SELF_REVIEW");
  const length = input.reason?.trim().length ?? 0;
  if ((input.reasonRequired && length === 0) || length > MAX_REQUEST_REASON)
    return fail("REASON_REQUIRED");
  if (input.step.lane === "HR")
    return input.actorIsHr ? ok({}) : fail("NOT_CURRENT_APPROVER");
  if (input.step.approverUserIds.includes(input.actorUserId)) return ok({});
  const principal = input.delegatorUserIds.find(
    (id) =>
      input.step!.approverUserIds.includes(id) &&
      !input.conflictedUserIds.has(id),
  );
  return principal === undefined
    ? fail("NOT_CURRENT_APPROVER")
    : ok({ onBehalfOfUserId: principal });
}

export function nextState(
  outcome: StepOutcome,
  currentStep: number,
  stepCount: number,
): { readonly status: HrRequestStatus; readonly currentStep: number } {
  if (outcome !== "APPROVED") return { status: outcome, currentStep };
  return currentStep + 1 < stepCount
    ? { status: "PENDING", currentStep: currentStep + 1 }
    : { status: "APPROVED", currentStep };
}

export const delegationCovers = (
  row: {
    readonly fromDate: string;
    readonly toDate: string;
    readonly revokedAt?: number | undefined;
    readonly kinds?: readonly string[] | undefined;
  },
  today: string,
  kind: string,
) =>
  row.revokedAt === undefined &&
  row.fromDate <= today &&
  today <= row.toDate &&
  (row.kinds === undefined || row.kinds.includes(kind));

/** "OT-202612-0007"; the sequence restarts with each period key. */
export function documentNumber(
  format: {
    readonly prefix: string;
    readonly period: "NONE" | "YEAR" | "MONTH";
    readonly digits: number;
  },
  date: string,
  sequence: number,
): string {
  const key = documentPeriodKey(format.period, date);
  return [format.prefix, key, String(sequence).padStart(format.digits, "0")]
    .filter((part) => part !== "")
    .join("-");
}
export const documentPeriodKey = (
  period: "NONE" | "YEAR" | "MONTH",
  date: string,
) =>
  period === "NONE"
    ? ""
    : period === "YEAR"
      ? date.slice(0, 4)
      : date.slice(0, 7).replace("-", "");
