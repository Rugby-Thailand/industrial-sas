import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as documentNumbers from "../../../convex/hr/documentNumbers";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as requestReads from "../../../convex/hr/requestReads";
import * as requests from "../../../convex/hr/requests";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";

const effects = vi.hoisted(() => ({
  approved: 0,
  cancelled: 0,
  closed: 0,
  refuse: false,
}));
vi.mock("../../../convex/hr/requestKinds", () => ({
  REQUEST_HANDLERS: {
    OFFSITE: {
      validate: async (_: unknown, { details }: { details: unknown }) => ({
        details,
        fromDate: "2026-12-21",
        toDate: "2026-12-21",
      }),
      onApproved: async () => {
        if (effects.refuse)
          return { written: false, error: { code: "DATE_LOCKED" } };
        effects.approved += 1;
        return null;
      },
      onCancelled: async () => {
        effects.cancelled += 1;
        return null;
      },
      onClosed: async () => {
        effects.closed += 1;
      },
    },
  },
}));

beforeEach(() => {
  Object.assign(effects, {
    approved: 0,
    cancelled: 0,
    closed: 0,
    refuse: false,
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => vi.useRealTimers());

const offsite = {
  kind: "OFFSITE" as const,
  place: "HOME" as const,
  from: "2026-12-21",
  to: "2026-12-21",
};

async function fixture(twoSteps = true) {
  const hr = await hrWorld({
    "hr/requests": requests,
    "hr/requestReads": requestReads,
    "hr/approvalFlows": approvalFlows,
    "hr/documentNumbers": documentNumbers,
  });
  const staff = await hr.member("staff");
  const boss = await hr.member("boss");
  const director = await hr.member("director");
  const employeeId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  if (twoSteps)
    await hr.call(HR_USER, approvalFlows.saveFlow, {
      requestId: hrRequestId(),
      kind: "OFFSITE",
      nodes: [
        { type: "SUPERVISOR" },
        { type: "USERS", userIds: [director.userId] },
      ],
      active: true,
      expectedVersion: 0,
    });
  const submit = async () =>
    saved(
      await hr.call(staff.subject, requests.submit, {
        requestId: hrRequestId(),
        details: offsite,
        reason: "Visit",
      }),
    ).documentId as Id<"hrRequests">;
  const decide = (
    subject: string,
    id: Id<"hrRequests">,
    expectedVersion: number,
    outcome: "APPROVED" | "RETURNED" | "REJECTED" = "APPROVED",
    reason?: string,
  ) =>
    hr.call(subject, requests.decide, {
      requestId: hrRequestId(),
      id,
      outcome,
      expectedVersion,
      ...(reason === undefined ? {} : { reason }),
    });
  return { ...hr, staff, boss, director, employeeId, submit, decide };
}

it("runs the steps in order and applies the effect once, at the end", async () => {
  const f = await fixture();
  const id = await f.submit();
  expect(await f.decide(f.director.subject, id, 1)).toMatchObject({
    error: { code: "NOT_CURRENT_APPROVER" },
  });
  expect(await f.decide(f.staff.subject, id, 1)).toMatchObject({
    error: { code: "SELF_REVIEW" },
  });
  expect(await f.decide(f.boss.subject, id, 1)).toMatchObject({
    status: "PENDING",
  });
  expect(effects.approved).toBe(0);
  const queue = await f.call(f.director.subject, requestReads.queue, {
    today: "2026-12-19",
  });
  expect(queue.items).toMatchObject([
    { id, number: "WFH-202612-0001", currentStep: 1, purpose: "DECISION" },
  ]);
  expect(await f.decide(f.director.subject, id, 2)).toMatchObject({
    status: "APPROVED",
  });
  expect(effects.approved).toBe(1);
  expect(
    (
      await f.call(f.director.subject, requestReads.queue, {
        today: "2026-12-19",
      })
    ).items,
  ).toEqual([]);
});

it("leaves the request untouched when the effect is refused", async () => {
  const f = await fixture(false);
  const id = await f.submit();
  effects.refuse = true;
  expect(await f.decide(f.boss.subject, id, 1)).toMatchObject({
    error: { code: "DATE_LOCKED" },
  });
  const row = await f.call(f.staff.subject, requestReads.detail, { id });
  expect(row).toMatchObject({ status: "PENDING", version: 1 });
});

it("returns for editing, restarts approval and keeps the first revision", async () => {
  const f = await fixture();
  const id = await f.submit();
  await f.decide(f.boss.subject, id, 1);
  expect(await f.decide(f.director.subject, id, 2, "RETURNED")).toMatchObject({
    error: { code: "REASON_REQUIRED" },
  });
  await f.decide(f.director.subject, id, 2, "RETURNED", "Which client?");
  expect(effects.closed).toBe(1);
  await f.call(f.staff.subject, requests.resubmit, {
    requestId: hrRequestId(),
    id,
    details: offsite,
    reason: "Visit client A",
    expectedVersion: 3,
  });
  expect(
    await f.call(f.staff.subject, requestReads.detail, { id }),
  ).toMatchObject({
    status: "PENDING",
    currentStep: 0,
    revision: 2,
  });
  const revisions = await f.world.t.run((ctx) =>
    ctx.db.query("hrRequestRevisions").collect(),
  );
  expect(revisions).toMatchObject([
    { revision: 1, snapshot: { reason: "Visit" } },
  ]);
});

it("makes rejection terminal and withdrawal close the queue", async () => {
  const f = await fixture(false);
  const rejected = await f.submit();
  await f.decide(f.boss.subject, rejected, 1, "REJECTED", "No");
  expect(
    await f.call(f.staff.subject, requests.resubmit, {
      requestId: hrRequestId(),
      id: rejected,
      details: offsite,
      reason: "Again",
      expectedVersion: 2,
    }),
  ).toMatchObject({ error: { code: "REQUEST_NOT_EDITABLE" } });
  const withdrawn = await f.submit();
  await f.call(f.staff.subject, requests.cancel, {
    requestId: hrRequestId(),
    id: withdrawn,
    expectedVersion: 1,
  });
  expect(await f.decide(f.boss.subject, withdrawn, 2)).toMatchObject({
    error: { code: "REQUEST_NOT_PENDING" },
  });
});

it("cancels an approved request only after confirmation", async () => {
  const f = await fixture(false);
  const id = await f.submit();
  await f.decide(f.boss.subject, id, 1);
  const ask = (expectedVersion: number) =>
    f.call(f.staff.subject, requests.cancel, {
      requestId: hrRequestId(),
      id,
      reason: "Trip moved",
      expectedVersion,
    });
  const answer = (confirm: boolean, expectedVersion: number) =>
    f.call(f.boss.subject, requests.decideCancellation, {
      requestId: hrRequestId(),
      id,
      confirm,
      ...(confirm ? {} : { reason: "Keep it" }),
      expectedVersion,
    });
  await ask(2);
  await answer(false, 3);
  expect(effects.cancelled).toBe(0);
  await ask(4);
  await answer(true, 5);
  expect(effects.cancelled).toBe(1);
  const row = ready(await f.call(f.staff.subject, requestReads.detail, { id }));
  expect(row.status).toBe("CANCELLED");
  expect(row.history.map((item) => item.action)).toEqual([
    "SUBMITTED",
    "APPROVED",
    "CANCELLATION_REQUESTED",
    "CANCELLATION_REFUSED",
    "CANCELLATION_REQUESTED",
    "CANCELLED",
  ]);
});

it("lets a delegate decide inside the dates and records both people", async () => {
  const f = await fixture(false);
  const id = await f.submit();
  await f.call(f.boss.subject, approvalFlows.createDelegation, {
    requestId: hrRequestId(),
    delegateUserId: f.director.userId,
    fromDate: "2026-12-19",
    toDate: "2026-12-20",
    reason: "Leave",
  });
  vi.setSystemTime(Date.UTC(2026, 11, 21, 3));
  expect(await f.decide(f.director.subject, id, 1)).toMatchObject({
    error: { code: "NOT_CURRENT_APPROVER" },
  });
  vi.setSystemTime(Date.UTC(2026, 11, 20, 3));
  expect(await f.decide(f.director.subject, id, 1)).toMatchObject({
    status: "APPROVED",
  });
  expect(
    ready(await f.call(f.staff.subject, requestReads.detail, { id })).steps,
  ).toMatchObject([{ decidedBy: "director", onBehalfOf: "boss" }]);
});

it("falls back to HR, hides requests from others and from other tenants", async () => {
  const f = await fixture(false);
  const solo = await f.member("solo");
  await f.employee("E002", { userId: solo.userId });
  const id = saved(
    await f.call(solo.subject, requests.submit, {
      requestId: hrRequestId(),
      details: offsite,
      reason: "No supervisor",
    }),
  ).documentId as Id<"hrRequests">;
  expect(
    await f.call(f.boss.subject, requestReads.detail, { id }),
  ).toMatchObject({
    code: "NOT_FOUND",
  });
  expect(
    await f.call(HR_USER, requestReads.detail, { id }, "org_fixture_b"),
  ).toMatchObject({ code: "NOT_FOUND" });
  expect(await f.decide(HR_USER, id, 1)).toMatchObject({ status: "APPROVED" });
});

it("never lets a money flow skip approval", async () => {
  const f = await fixture(false);
  expect(
    await f.call(HR_USER, approvalFlows.saveFlow, {
      requestId: hrRequestId(),
      kind: "EXPENSE",
      nodes: [],
      active: true,
      expectedVersion: 0,
    }),
  ).toMatchObject({ error: { code: "FLOW_APPROVAL_REQUIRED" } });
});
