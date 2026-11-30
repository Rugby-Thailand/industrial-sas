import { fail, ok, type Result } from "../result";
import { REQUEST_LIMITS, type RequestStatus } from "./requests";

/*
 * Purchase request approval: the status machine, policy routing and the
 * decision check. Pure: every fact (rules, delegations, the live record)
 * arrives as an argument, so a mutation can re-run it deterministically.
 *
 *   DRAFT ──submit──▶ SUBMITTED ──approve──▶ APPROVED
 *     ▲                 │  │
 *     │                 │  └──reject(reason)──▶ REJECTED
 *  (edit)               └──return(reason)──▶ RETURNED ──submit──▶ SUBMITTED
 *
 * Each submit freezes a new revision with its own route snapshot. Earlier
 * decisions stay attached to the revision they decided.
 */

export const DECISION_OUTCOMES = ["APPROVED", "RETURNED", "REJECTED"] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];

export const isEditable = (status: RequestStatus): boolean =>
  status === "DRAFT" || status === "RETURNED";

export const isTerminal = (status: RequestStatus): boolean =>
  status === "APPROVED" || status === "REJECTED";

export type TransitionRefusal = "NOT_EDITABLE" | "NOT_PENDING";

export interface RequestState {
  readonly status: RequestStatus;
  /** Submitted revisions so far; 0 until the first submit. */
  readonly revision: number;
}

export function submitTransition(
  state: RequestState,
): Result<RequestState, TransitionRefusal> {
  if (!isEditable(state.status)) return fail("NOT_EDITABLE");
  return ok({ status: "SUBMITTED", revision: state.revision + 1 });
}

export function decisionTransition(
  state: RequestState,
  outcome: DecisionOutcome,
): Result<RequestState, TransitionRefusal> {
  if (state.status !== "SUBMITTED") return fail("NOT_PENDING");
  return ok({ status: outcome, revision: state.revision });
}

/* Routing ------------------------------------------------------------- */

export interface ApprovalRule {
  readonly ruleId: string;
  readonly name: string;
  /** Lower runs first; ties keep the given order. */
  readonly priority: number;
  /** Absent matches any department. */
  readonly departmentKey?: string;
  readonly categoryKey?: string;
  readonly currency: string;
  /** Inclusive lower bound. */
  readonly minTotalMinor: number;
  /** Inclusive upper bound; absent means no limit. */
  readonly maxTotalMinor?: number;
  readonly approverUserIds: readonly string[];
}

export interface RoutingFacts {
  readonly departmentKey: string;
  readonly categoryKey: string;
  readonly currency: string;
  readonly totalMinor: number;
}

export interface RouteSnapshot {
  readonly policyVersion: number;
  readonly matchedBy: "RULE" | "POLICY_OWNER";
  readonly ruleId?: string;
  readonly ruleName?: string;
  /** Why the policy owner was used. */
  readonly fallbackReason?: "NO_MATCHING_RULE" | "ONLY_CONFLICTED_APPROVERS";
  readonly approverUserIds: readonly string[];
}

export function ruleMatches(rule: ApprovalRule, facts: RoutingFacts): boolean {
  return (
    (rule.departmentKey === undefined ||
      rule.departmentKey === facts.departmentKey) &&
    (rule.categoryKey === undefined ||
      rule.categoryKey === facts.categoryKey) &&
    rule.currency === facts.currency &&
    facts.totalMinor >= rule.minTotalMinor &&
    (rule.maxTotalMinor === undefined || facts.totalMinor <= rule.maxTotalMinor)
  );
}

/**
 * The approvers of a submitted revision. The first matching rule (by
 * priority) names them, less anyone with a conflict; an unmatched request,
 * or one whose only approvers are conflicted, goes to the policy owner.
 */
export function routeRequest(input: {
  readonly rules: readonly ApprovalRule[];
  readonly policyVersion: number;
  readonly policyOwnerUserId?: string;
  readonly facts: RoutingFacts;
  readonly conflictedUserIds: ReadonlySet<string>;
}): Result<RouteSnapshot, "NO_ELIGIBLE_APPROVER"> {
  const rule = [...input.rules]
    .sort((left, right) => left.priority - right.priority)
    .find((candidate) => ruleMatches(candidate, input.facts));
  const eligible = [
    ...new Set(
      (rule?.approverUserIds ?? []).filter(
        (userId) => !input.conflictedUserIds.has(userId),
      ),
    ),
  ];
  if (rule !== undefined && eligible.length > 0)
    return ok({
      policyVersion: input.policyVersion,
      matchedBy: "RULE",
      ruleId: rule.ruleId,
      ruleName: rule.name,
      approverUserIds: eligible,
    });
  const owner = input.policyOwnerUserId;
  if (owner === undefined || input.conflictedUserIds.has(owner))
    return fail("NO_ELIGIBLE_APPROVER");
  return ok({
    policyVersion: input.policyVersion,
    matchedBy: "POLICY_OWNER",
    ...(rule === undefined
      ? { fallbackReason: "NO_MATCHING_RULE" as const }
      : {
          ruleId: rule.ruleId,
          ruleName: rule.name,
          fallbackReason: "ONLY_CONFLICTED_APPROVERS" as const,
        }),
    approverUserIds: [owner],
  });
}

/* Decisions ----------------------------------------------------------- */

export type DecisionRefusal =
  | "VERSION_CONFLICT"
  | "NOT_PENDING"
  | "REASON_REQUIRED"
  | "SELF_APPROVAL"
  | "NOT_ELIGIBLE";

export interface DecisionInput {
  readonly status: RequestStatus;
  readonly revision: number;
  readonly version: number;
  readonly expectedRevision: number;
  readonly expectedVersion: number;
  readonly outcome: DecisionOutcome;
  readonly reason?: string;
  readonly actorUserId: string;
  /** The current revision's route. */
  readonly approverUserIds: readonly string[];
  /** Users who currently delegate their approvals to the actor. */
  readonly delegatorUserIds: readonly string[];
  /** Requester, preparer and material editors of the request. */
  readonly conflictedUserIds: ReadonlySet<string>;
}

export interface AcceptedDecision {
  readonly outcome: DecisionOutcome;
  readonly reason?: string;
  /** The approver the actor decided for, when acting as a delegate. */
  readonly onBehalfOfUserId?: string;
}

/**
 * Whether the actor may record this decision on the live record. The
 * actor and, for a delegate, the approver they act for must both be free
 * of conflicts, so delegation cannot launder a self-approval.
 */
export function authorizeDecision(
  input: DecisionInput,
): Result<AcceptedDecision, DecisionRefusal> {
  if (
    input.version !== input.expectedVersion ||
    input.revision !== input.expectedRevision
  )
    return fail("VERSION_CONFLICT");
  if (input.status !== "SUBMITTED") return fail("NOT_PENDING");
  const reason = input.reason?.trim() || undefined;
  // Return and reject must explain themselves; any reason has a bound.
  if (
    (input.outcome !== "APPROVED" && reason === undefined) ||
    (reason?.length ?? 0) > REQUEST_LIMITS.reason
  )
    return fail("REASON_REQUIRED");
  if (input.conflictedUserIds.has(input.actorUserId))
    return fail("SELF_APPROVAL");
  const base = {
    outcome: input.outcome,
    ...(reason === undefined ? {} : { reason }),
  };
  if (input.approverUserIds.includes(input.actorUserId)) return ok(base);
  const principals = input.delegatorUserIds.filter((userId) =>
    input.approverUserIds.includes(userId),
  );
  if (principals.length === 0) return fail("NOT_ELIGIBLE");
  const principal = principals.find(
    (userId) => !input.conflictedUserIds.has(userId),
  );
  if (principal === undefined) return fail("SELF_APPROVAL");
  return ok({ ...base, onBehalfOfUserId: principal });
}

export interface Delegation {
  readonly delegatorUserId: string;
  readonly delegateUserId: string;
  readonly startsAt: number;
  readonly endsAt?: number;
  readonly revokedAt?: number;
}

export const delegationActive = (delegation: Delegation, now: number) =>
  delegation.revokedAt === undefined &&
  delegation.startsAt <= now &&
  (delegation.endsAt === undefined || now < delegation.endsAt);
