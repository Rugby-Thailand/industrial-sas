import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as leave from "../../convex/hr/leave";
import * as notifications from "../../convex/hr/notifications";
import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import type { Id } from "../../convex/_generated/dataModel";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import {
  ADMIN,
  call,
  EMPLOYEE,
  fixture,
  result,
  rid,
  submit,
  written,
} from "../fixtures/hr-leave-world";

/**
 * UX-032: a submitted leave or correction notifies the people who can act
 * on it (the supervisor, otherwise HR reviewers), counts in their Home
 * badge, and is resolved for every recipient once it is decided or
 * withdrawn. Delivery is idempotent across command replay.
 */

/** The reviewer (user_fixture_a) also has an employee row to receive. */
async function reviewerRow(world: ConvexTenantWorld) {
  return await world.t.run(async (ctx) => {
    const employee = (await ctx.db.query("hrEmployees").first())!;
    const {
      _id: _id,
      _creationTime: _ct,
      userId: _uid,
      supervisorUserId: _sup,
      ...fields
    } = employee;
    return await ctx.db.insert("hrEmployees", {
      ...fields,
      code: "SUP",
      displayName: "Supervisor",
      userId: world.userA,
    });
  });
}
const notificationsOf = (
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
) =>
  world.t.run((ctx) =>
    ctx.db
      .query("hrNotifications")
      .withIndex("by_orgId_employeeId_createdAt", (q) =>
        q.eq("orgId", world.orgA).eq("employeeId", employeeId),
      )
      .collect(),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("reviewer notifications on submission", () => {
  it("notifies the supervisor once, counts it in their badge and resolves it on decision", async () => {
    const { world, employeeId } = await fixture();
    const supervisor = await reviewerRow(world);
    const request = await submit(world, "ANNUAL", "2026-10-13");
    const [notice, ...others] = await notificationsOf(world, supervisor);
    expect(others).toEqual([]);
    expect(notice).toMatchObject({
      event: "LEAVE_SUBMITTED",
      resourceId: request,
      subjectEmployeeId: employeeId,
      unread: true,
      title: "Employee 1 · EMP1",
    });
    expect(notice!.resolvedAt).toBeUndefined();
    // The submitter is never told about their own request.
    expect(
      (await notificationsOf(world, employeeId)).filter(
        (row) => row.event === "LEAVE_SUBMITTED",
      ),
    ).toEqual([]);
    const summary = result(
      await call(world, notifications.unreadSummary, {}, ADMIN),
    );
    expect(summary).toMatchObject({
      linked: true,
      counts: { LEAVE_SUBMITTED: 1, CORRECTION_SUBMITTED: 0 },
      total: 1,
    });

    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: request,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    const [resolved] = await notificationsOf(world, supervisor);
    expect(resolved).toMatchObject({ unread: false });
    expect(resolved!.resolvedAt).toEqual(expect.any(Number));
    expect(
      result(await call(world, notifications.unreadSummary, {}, ADMIN)),
    ).toMatchObject({ counts: { LEAVE_SUBMITTED: 0 }, total: 0 });
    // The employee still hears about the decision.
    expect(
      (await notificationsOf(world, employeeId)).map((row) => row.event),
    ).toEqual(["LEAVE_DECIDED"]);
  });

  it("asks again for a cancellation and resolves a withdrawn request", async () => {
    const { world } = await fixture();
    const supervisor = await reviewerRow(world);
    const pending = await submit(world, "ANNUAL", "2026-10-13");
    written(
      await call(
        world,
        leave.cancel,
        { requestId: rid(), leaveRequestId: pending, expectedVersion: 1 },
        EMPLOYEE,
      ),
    );
    const approved = await submit(world, "ANNUAL", "2026-10-20");
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: approved,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    written(
      await call(
        world,
        leave.cancel,
        { requestId: rid(), leaveRequestId: approved, expectedVersion: 2 },
        EMPLOYEE,
      ),
    );
    const rows = await notificationsOf(world, supervisor);
    const byKey = Object.fromEntries(rows.map((row) => [row.eventKey, row]));
    expect(byKey[`leave-review:${pending}:1`]).toMatchObject({
      unread: false,
    });
    expect(byKey[`leave-review:${pending}:1`]!.resolvedAt).toEqual(
      expect.any(Number),
    );
    expect(byKey[`leave-review:${approved}:1`]!.resolvedAt).toEqual(
      expect.any(Number),
    );
    // The cancellation request is new reviewer work.
    expect(byKey[`leave-review:${approved}:3`]).toMatchObject({
      event: "LEAVE_SUBMITTED",
      unread: true,
    });
  });

  it("falls back to an HR reviewer when the employee has no supervisor", async () => {
    const { world, employeeId } = await fixture();
    const hr = await reviewerRow(world);
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, { supervisorUserId: undefined }),
    );
    const request = await submit(world, "SICK", "2026-10-13");
    expect(await notificationsOf(world, hr)).toEqual([
      expect.objectContaining({
        event: "LEAVE_SUBMITTED",
        resourceId: request,
      }),
    ]);
  });

  it("notifies a correction with its day and resolves it once returned, without duplicates on replay", async () => {
    const { world, employeeId } = await fixture();
    const supervisor = await reviewerRow(world);
    const args = {
      requestId: rid(),
      businessDate: "2026-10-09",
      start: { minute: 510, nextDay: false },
      end: { minute: 1050, nextDay: false },
      reason: "Forgot to clock in and out",
    };
    const submitted = written(
      await call(world, self.submitCorrection, args, EMPLOYEE),
    );
    // The same command replayed delivers nothing new.
    written(await call(world, self.submitCorrection, args, EMPLOYEE));
    const rows = await notificationsOf(world, supervisor);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event: "CORRECTION_SUBMITTED",
      resourceId: submitted.documentId,
      subjectEmployeeId: employeeId,
      businessDate: "2026-10-09",
      unread: true,
    });
    written(
      await call(world, review.decideCorrection, {
        requestId: rid(),
        correctionId: submitted.documentId,
        expectedVersion: 1,
        decision: "RETURN",
        reason: "Please add the real arrival time",
      }),
    );
    const [resolved] = await notificationsOf(world, supervisor);
    expect(resolved).toMatchObject({ unread: false });
    expect(resolved!.resolvedAt).toEqual(expect.any(Number));
  });

  it("skips a supervisor who can no longer review and tells HR instead", async () => {
    const { world, employeeId } = await fixture();
    const hr = await reviewerRow(world);
    // A supervisor account without any membership in the organization.
    await world.t.run(async (ctx) => {
      const stranger = await ctx.db.insert("users", {
        clerkUserId: "user_former_supervisor",
        displayName: "Former",
        status: "ACTIVE",
      });
      await ctx.db.patch("hrEmployees", employeeId, {
        supervisorUserId: stranger,
      });
    });
    await submit(world, "ANNUAL", "2026-10-13");
    expect((await notificationsOf(world, hr)).map((row) => row.event)).toEqual([
      "LEAVE_SUBMITTED",
    ]);
  });
});

describe("reviewer summary on Today", () => {
  it("counts pending leave and corrections the reviewer may decide, live", async () => {
    const { world } = await fixture();
    const first = await submit(world, "ANNUAL", "2026-10-13");
    await submit(world, "SICK", "2026-10-20");
    written(
      await call(
        world,
        self.submitCorrection,
        {
          requestId: rid(),
          businessDate: "2026-10-09",
          start: { minute: 510, nextDay: false },
          end: { minute: 1050, nextDay: false },
          reason: "Forgot to clock in and out",
        },
        EMPLOYEE,
      ),
    );
    expect(result(await call(world, review.summary, {}))).toEqual({
      ok: true,
      leave: 2,
      corrections: 1,
      complete: true,
    });
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: first,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    expect(result(await call(world, review.summary, {}))).toMatchObject({
      leave: 1,
      corrections: 1,
    });
    // The employee cannot read reviewer counts at all.
    expect(await call(world, review.summary, {}, EMPLOYEE)).toMatchObject({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED" },
    });
  });

  it("never counts the reviewer's own requests", async () => {
    const { world, employeeId } = await fixture();
    await submit(world, "ANNUAL", "2026-10-13");
    // The reviewer is now the employee's own account.
    await world.t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .filter((q) => q.eq(q.field("clerkUserId"), "user_fixture_a"))
        .unique();
      await ctx.db.patch("hrEmployees", employeeId, { userId: user!._id });
    });
    expect(result(await call(world, review.summary, {}))).toMatchObject({
      leave: 0,
      corrections: 0,
    });
  });
});
