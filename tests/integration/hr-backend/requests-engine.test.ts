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
  const queue = ready(
    await f.call(f.director.subject, requestReads.queue, {
      today: "2026-12-19",
    }),
  );
  expect(queue.items).toMatchObject([
    { id, number: "WFH-202612-0001", currentStep: 1, purpose: "DECISION" },
  ]);
  expect(await f.decide(f.director.subject, id, 2)).toMatchObject({
    status: "APPROVED",
  });
  expect(effects.approved).toBe(1);
  expect(
    ready(
      await f.call(f.director.subject, requestReads.queue, {
        today: "2026-12-19",
      }),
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

it("never lets a stand-in or a reassignment route someone's own request", async () => {
  const f = await fixture(false);
  const admin = await f.member("admin", "HR_ADMIN");
  await f.employee("E009", {
    userId: admin.userId,
    supervisorUserId: f.boss.userId,
  });
  const delegate = (subject: string, fields: object) =>
    f.call(subject, approvalFlows.createDelegation, {
      requestId: hrRequestId(),
      delegateUserId: f.director.userId,
      fromDate: "2026-12-19",
      toDate: "2026-12-31",
      reason: "Away",
      ...fields,
    });
  const own = saved(
    await f.call(admin.subject, requests.submit, {
      requestId: hrRequestId(),
      details: offsite,
      reason: "Visit",
    }),
  ).documentId as Id<"hrRequests">;

  // An HR administrator may set up a stand-in for an approver, but it never
  // decides their own request, and they may not name themselves.
  saved(await delegate(admin.subject, { delegatorUserId: f.boss.userId }));
  expect(await f.decide(f.director.subject, own, 1)).toMatchObject({
    error: { code: "NOT_CURRENT_APPROVER" },
  });
  expect(
    await delegate(admin.subject, {
      delegatorUserId: f.boss.userId,
      delegateUserId: admin.userId,
    }),
  ).toMatchObject({ error: { code: "DELEGATE_INVALID" } });
  expect(
    await f.call(admin.subject, requests.reassign, {
      requestId: hrRequestId(),
      id: own,
      userId: f.director.userId,
      reason: "Faster",
      expectedVersion: 1,
    }),
  ).toMatchObject({ error: { code: "SELF_REVIEW" } });

  // A site-scoped administrator only sets up their own stand-ins.
  await f.world.t.run(async (ctx) => {
    const membership = await ctx.db
      .query("memberships")
      .filter((q) => q.eq(q.field("userId"), admin.userId))
      .unique();
    await ctx.db.patch(membership!._id, { scopeMode: "WAREHOUSE_SCOPED" });
  });
  expect(
    await delegate(admin.subject, { delegatorUserId: f.boss.userId }),
  ).toMatchObject({ error: { code: "NOT_FOUND" } });

  // A stand-in ends with the membership of the person it stands in for.
  const id = await f.submit();
  saved(await delegate(f.boss.subject, {}));
  await f.world.t.run(async (ctx) => {
    const membership = await ctx.db
      .query("memberships")
      .filter((q) => q.eq(q.field("userId"), f.boss.userId))
      .unique();
    await ctx.db.patch(membership!._id, { status: "REVOKED" } as never);
  });
  expect(await f.decide(f.director.subject, id, 1)).toMatchObject({
    error: { code: "NOT_CURRENT_APPROVER" },
  });
});

it("sends a departed approver's steps and cancellations to HR", async () => {
  const f = await fixture(false);
  await f.call(HR_USER, approvalFlows.saveFlow, {
    requestId: hrRequestId(),
    kind: "OFFSITE",
    nodes: [{ type: "USERS", userIds: [f.director.userId] }],
    active: true,
    expectedVersion: 0,
  });
  const cancel = (id: Id<"hrRequests">, expectedVersion: number) =>
    f.call(f.staff.subject, requests.cancel, {
      requestId: hrRequestId(),
      id,
      reason: "Plans changed",
      expectedVersion,
    });
  const id = await f.submit();
  saved(await f.decide(f.director.subject, id, 1));
  // The employee may take back a request to cancel.
  saved(await cancel(id, 2));
  saved(await cancel(id, 3));
  expect(await f.world.t.run((ctx) => ctx.db.get(id))).toMatchObject({
    status: "APPROVED",
  });

  await f.world.t.run(async (ctx) => {
    const membership = await ctx.db
      .query("memberships")
      .filter((q) => q.eq(q.field("userId"), f.director.userId))
      .unique();
    await ctx.db.patch(membership!._id, { status: "REVOKED" } as never);
  });
  saved(await cancel(id, 4));
  expect(
    await f.call(HR_USER, requests.decideCancellation, {
      requestId: hrRequestId(),
      id,
      confirm: true,
      expectedVersion: 5,
    }),
  ).toMatchObject({ written: true });
  expect(effects.cancelled).toBe(1);

  // A new request skips the approver who left.
  vi.setSystemTime(Date.UTC(2026, 11, 19, 4));
  const next = await f.submit();
  expect(await f.decide(HR_USER, next, 1)).toMatchObject({
    status: "APPROVED",
  });
});

it("shows a site-scoped HR administrator their site's requests first", async () => {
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
  const far = await f.member("far");
  await f.employee("E003", {
    userId: far.userId,
    warehouseId: f.world.warehouses.bravoA,
  });
  const other = saved(
    await f.call(far.subject, requests.submit, {
      requestId: hrRequestId(),
      details: offsite,
      reason: "Other site",
    }),
  ).documentId as Id<"hrRequests">;
  const scoped = await f.member("scoped", "HR_ADMIN");
  await f.world.t.run(async (ctx) => {
    const membership = await ctx.db
      .query("memberships")
      .filter((q) => q.eq(q.field("userId"), scoped.userId))
      .unique();
    await ctx.db.patch(membership!._id, { scopeMode: "WAREHOUSE_SCOPED" });
    await ctx.db.insert("membershipWarehouses", {
      orgId: f.world.orgA,
      membershipId: membership!._id,
      warehouseId: f.world.warehouses.alphaA,
    });
    // A hundred older requests of another site wait in the same HR lane.
    for (let index = 0; index < 100; index += 1)
      await ctx.db.insert("hrRequestAssignments", {
        orgId: f.world.orgA,
        requestId: other,
        kind: "OFFSITE",
        approverKey: "HR",
        purpose: "DECISION",
        submittedAt: index,
        warehouseId: f.world.warehouses.bravoA,
      });
  });
  const queue = ready(
    await f.call(scoped.subject, requestReads.queue, { today: "2026-12-19" }),
  );
  expect(queue.items).toMatchObject([{ id }]);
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

it("tells the sender what became of the request, also when asked again", async () => {
  const f = await fixture(false);
  const send = (requestId = hrRequestId()) =>
    f.call(f.staff.subject, requests.submit, {
      requestId,
      details: offsite,
      reason: "Visit",
    });
  expect(await send()).toMatchObject({ status: "PENDING", hr: false });
  saved(
    await f.call(HR_USER, approvalFlows.saveFlow, {
      requestId: hrRequestId(),
      kind: "OFFSITE",
      nodes: [],
      active: true,
      expectedVersion: 0,
    }),
  );
  expect(await send()).toMatchObject({ status: "APPROVED" });
  // A flow without steps, but what was asked for no longer applies.
  effects.refuse = true;
  const requestId = hrRequestId();
  const passed = saved(await send(requestId)).documentId as Id<"hrRequests">;
  const answer = { written: true, status: "PENDING", hr: true };
  expect(await send(requestId)).toMatchObject({ ...answer, replayed: true });
  expect(await f.decide(HR_USER, passed, 1, "RETURNED", "Other day")).toEqual(
    expect.objectContaining({ status: "RETURNED" }),
  );
  expect(
    await f.call(f.staff.subject, requests.resubmit, {
      requestId: hrRequestId(),
      id: passed,
      expectedVersion: 2,
      details: offsite,
      reason: "Visit",
    }),
  ).toMatchObject(answer);
});
