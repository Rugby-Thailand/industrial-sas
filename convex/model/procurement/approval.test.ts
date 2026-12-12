import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  DECISION_OUTCOMES,
  authorizeDecision,
  decisionTransition,
  delegationActive,
  isEditable,
  routeRequest,
  submitTransition,
  type ApprovalRule,
  type DecisionInput,
  type RequestState,
} from "./approval";

const rule = (overrides: Partial<ApprovalRule>): ApprovalRule => ({
  ruleId: "r",
  name: "Rule",
  priority: 10,
  currency: "THB",
  minTotalMinor: 0,
  approverUserIds: ["manager"],
  ...overrides,
});
const facts = {
  departmentKey: "production",
  categoryKey: "ppe",
  currency: "THB",
  totalMinor: 50_000,
};

describe("purchase request routing", () => {
  it("uses the first matching rule by priority and records the policy version", () => {
    const route = routeRequest({
      rules: [
        rule({ ruleId: "any", priority: 20, approverUserIds: ["director"] }),
        rule({
          ruleId: "prod",
          name: "Production up to 1,000",
          priority: 1,
          departmentKey: "production",
          maxTotalMinor: 100_000,
        }),
      ],
      policyVersion: 3,
      facts,
      conflictedUserIds: new Set(),
    });
    expect(route).toEqual({
      ok: true,
      value: {
        policyVersion: 3,
        matchedBy: "RULE",
        ruleId: "prod",
        ruleName: "Production up to 1,000",
        approverUserIds: ["manager"],
      },
    });
  });

  it("falls back to the named policy owner for unmatched or only-conflicted routes", () => {
    const base = {
      policyVersion: 1,
      policyOwnerUserId: "owner",
      facts,
    };
    expect(
      routeRequest({
        ...base,
        rules: [rule({ currency: "USD" })],
        conflictedUserIds: new Set(),
      }),
    ).toMatchObject({
      value: {
        matchedBy: "POLICY_OWNER",
        fallbackReason: "NO_MATCHING_RULE",
        approverUserIds: ["owner"],
      },
    });
    expect(
      routeRequest({
        ...base,
        rules: [rule({})],
        conflictedUserIds: new Set(["manager"]),
      }),
    ).toMatchObject({
      value: {
        matchedBy: "POLICY_OWNER",
        ruleId: "r",
        fallbackReason: "ONLY_CONFLICTED_APPROVERS",
      },
    });
    expect(
      routeRequest({
        ...base,
        rules: [],
        conflictedUserIds: new Set(["owner"]),
      }),
    ).toEqual({ ok: false, error: "NO_ELIGIBLE_APPROVER" });
  });

  it("never routes to a conflicted user", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("a", "b", "c", "d"), { maxLength: 4 }),
        fc.subarray(["a", "b", "c", "d", "owner"]),
        fc.integer({ min: 0, max: 200_000 }),
        (approvers, conflicted, totalMinor) => {
          const route = routeRequest({
            rules: [
              rule({ approverUserIds: approvers, maxTotalMinor: 100_000 }),
            ],
            policyVersion: 1,
            policyOwnerUserId: "owner",
            facts: { ...facts, totalMinor },
            conflictedUserIds: new Set(conflicted),
          });
          if (!route.ok) return;
          expect(route.value.approverUserIds.length).toBeGreaterThan(0);
          for (const userId of route.value.approverUserIds)
            expect(conflicted).not.toContain(userId);
        },
      ),
    );
  });
});

const pending: DecisionInput = {
  status: "SUBMITTED",
  revision: 2,
  version: 7,
  expectedRevision: 2,
  expectedVersion: 7,
  outcome: "APPROVED",
  actorUserId: "manager",
  approverUserIds: ["manager", "director"],
  delegatorUserIds: [],
  conflictedUserIds: new Set(["requester"]),
};

describe("purchase request decisions", () => {
  it("accepts an eligible approver on the current revision", () => {
    expect(authorizeDecision(pending)).toEqual({
      ok: true,
      value: { outcome: "APPROVED" },
    });
  });

  it("refuses stale versions or revisions before anything else", () => {
    expect(authorizeDecision({ ...pending, expectedVersion: 6 })).toEqual({
      ok: false,
      error: "VERSION_CONFLICT",
    });
    expect(
      authorizeDecision({
        ...pending,
        expectedRevision: 1,
        status: "RETURNED",
      }),
    ).toEqual({ ok: false, error: "VERSION_CONFLICT" });
    expect(authorizeDecision({ ...pending, status: "APPROVED" })).toEqual({
      ok: false,
      error: "NOT_PENDING",
    });
  });

  it("requires a reason to return or reject", () => {
    for (const outcome of ["RETURNED", "REJECTED"] as const) {
      expect(authorizeDecision({ ...pending, outcome, reason: "  " })).toEqual({
        ok: false,
        error: "REASON_REQUIRED",
      });
      expect(
        authorizeDecision({ ...pending, outcome, reason: " Over budget " }),
      ).toEqual({ ok: true, value: { outcome, reason: "Over budget" } });
    }
  });

  it("refuses self-approval directly and through a delegation", () => {
    expect(
      authorizeDecision({
        ...pending,
        actorUserId: "requester",
        approverUserIds: ["requester"],
      }),
    ).toEqual({ ok: false, error: "SELF_APPROVAL" });
    // The requester is the delegate of an eligible approver.
    expect(
      authorizeDecision({
        ...pending,
        actorUserId: "requester",
        delegatorUserIds: ["manager"],
      }),
    ).toEqual({ ok: false, error: "SELF_APPROVAL" });
    // A delegate acting for an approver who is the requester.
    expect(
      authorizeDecision({
        ...pending,
        actorUserId: "assistant",
        approverUserIds: ["requester"],
        delegatorUserIds: ["requester"],
      }),
    ).toEqual({ ok: false, error: "SELF_APPROVAL" });
  });

  it("records the approver a delegate acted for and refuses everyone else", () => {
    expect(
      authorizeDecision({
        ...pending,
        actorUserId: "assistant",
        delegatorUserIds: ["director"],
      }),
    ).toEqual({
      ok: true,
      value: { outcome: "APPROVED", onBehalfOfUserId: "director" },
    });
    expect(authorizeDecision({ ...pending, actorUserId: "stranger" })).toEqual({
      ok: false,
      error: "NOT_ELIGIBLE",
    });
  });

  it("treats a revoked, future or ended delegation as inactive", () => {
    const delegation = {
      delegatorUserId: "d",
      delegateUserId: "a",
      startsAt: 10,
      endsAt: 20,
    };
    expect(delegationActive(delegation, 15)).toBe(true);
    expect(delegationActive(delegation, 9)).toBe(false);
    expect(delegationActive(delegation, 20)).toBe(false);
    expect(delegationActive({ ...delegation, revokedAt: 12 }, 15)).toBe(false);
  });
});

type Command =
  | { kind: "submit" }
  | { kind: "decide"; outcome: (typeof DECISION_OUTCOMES)[number] };
const command: fc.Arbitrary<Command> = fc.oneof(
  fc.constant({ kind: "submit" } as const),
  fc
    .constantFrom(...DECISION_OUTCOMES)
    .map((outcome) => ({ kind: "decide", outcome }) as const),
);

describe("purchase request status machine", () => {
  it("only submits editable requests, decides pending ones and keeps terminal states", () => {
    fc.assert(
      fc.property(fc.array(command, { maxLength: 30 }), (commands) => {
        let state: RequestState = { status: "DRAFT", revision: 0 };
        let submits = 0;
        for (const next of commands) {
          const before = state;
          const result =
            next.kind === "submit"
              ? submitTransition(state)
              : decisionTransition(state, next.outcome);
          if (!result.ok) {
            // A refusal never depends on anything but the current status.
            expect(
              next.kind === "submit"
                ? !isEditable(before.status)
                : before.status !== "SUBMITTED",
            ).toBe(true);
            continue;
          }
          state = result.value;
          if (next.kind === "submit") {
            submits += 1;
            expect(state).toEqual({
              status: "SUBMITTED",
              revision: before.revision + 1,
            });
          } else {
            expect(state.revision).toBe(before.revision);
          }
          expect(["APPROVED", "REJECTED"]).not.toContain(before.status);
        }
        // The revision counts submitted versions exactly.
        expect(state.revision).toBe(submits);
      }),
    );
  });
});
