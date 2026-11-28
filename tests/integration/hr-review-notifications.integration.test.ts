import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as leave from "../../convex/hr/leave";
import * as notifications from "../../convex/hr/notifications";
import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import {
  ADMIN,
  call,
  EMPLOYEE,
  fixture,
  member,
  result,
  rid,
  setRole,
  submit,
  written,
} from "../fixtures/hr-leave-world";

/**
 * UX-032: a submitted leave or correction notifies the people who can act
 * on it. Notices are bound to the reviewer's user (no employee row needed),
 * and every read, count and mark re-checks the reviewer's current access,
 * so revoked roles or sites, changed reporting lines and relinked records
 * never expose another employee's request. Decisions, withdrawals and HR
 * adjustments resolve every copy; command replays add none.
 */
const noticesFor = (world: ConvexTenantWorld, userId: Id<"users">) =>
  world.t.run((ctx) =>
    ctx.db
      .query("hrReviewNotices")
      .withIndex("by_orgId_recipientUserId_createdAt", (q) =>
        q.eq("orgId", world.orgA).eq("recipientUserId", userId),
      )
      .collect(),
  );
const reviewList = async (world: ConvexTenantWorld, identity = ADMIN) =>
  result(await call(world, notifications.reviewList, {}, identity));
const summaryOf = async (world: ConvexTenantWorld, identity = ADMIN) =>
  result(await call(world, notifications.unreadSummary, {}, identity));
const correction = (date = "2026-10-09") => ({
  requestId: rid(),
  businessDate: date,
  start: { minute: 510, nextDay: false },
  end: { minute: 1050, nextDay: false },
  reason: "Forgot to clock in and out",
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.HR_REVIEW_NOTICES_DISABLED;
});

describe("reviewer notices", () => {
  it("reach an unlinked supervisor by user, count live and resolve on decision", async () => {
    const { world, employeeId } = await fixture();
    // The reviewer (user_fixture_a) has no employee row at all.
    const request = await submit(world, "ANNUAL", "2026-10-13");
    const [stored, ...more] = await noticesFor(world, world.userA);
    expect(more).toEqual([]);
    expect(stored).toMatchObject({
      event: "LEAVE_SUBMITTED",
      resourceId: request,
      subjectEmployeeId: employeeId,
      unread: true,
    });
    const listed = await reviewList(world);
    expect(listed.items).toEqual([
      expect.objectContaining({
        event: "LEAVE_SUBMITTED",
        resourceId: request,
        title: "Employee 1 · EMP1",
        unread: true,
      }),
    ]);
    expect(listed).toMatchObject({ unreadCount: 1, unreadCountComplete: true });
    expect(await summaryOf(world)).toMatchObject({
      linked: false,
      counts: { LEAVE_SUBMITTED: 1, CORRECTION_SUBMITTED: 0 },
      total: 0,
      reviewTotal: 1,
    });
    // The submitter's own notices and badges never include reviewer work.
    expect(
      result(await call(world, notifications.list, {}, EMPLOYEE)).items,
    ).toEqual([]);
    expect(await summaryOf(world, EMPLOYEE)).toMatchObject({
      counts: { LEAVE_SUBMITTED: 0 },
      reviewTotal: 0,
    });
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: request,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    const [resolved] = await noticesFor(world, world.userA);
    expect(resolved).toMatchObject({ unread: false });
    expect(resolved!.resolvedAt).toEqual(expect.any(Number));
    expect(await summaryOf(world)).toMatchObject({ reviewTotal: 0 });
  });

  it("disappear once the reviewer loses review while keeping self access", async () => {
    const { world, membershipA } = await fixture();
    await submit(world, "ANNUAL", "2026-10-13");
    const [notice] = await noticesFor(world, world.userA);
    await setRole(world, membershipA, "HR_EMPLOYEE");
    expect(
      await call(world, notifications.reviewList, {}, ADMIN),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
    expect(
      await call(
        world,
        notifications.reviewMarkOne,
        { requestId: rid(), noticeId: notice!._id },
        ADMIN,
      ),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
    expect(await summaryOf(world)).toMatchObject({
      counts: { LEAVE_SUBMITTED: 0 },
      reviewTotal: 0,
    });
    // Nothing is deleted: restoring the role restores the live notice.
    await setRole(world, membershipA, "HR_ADMIN");
    expect((await reviewList(world)).items).toHaveLength(1);
  });

  it("disappear when the site grant or reporting line no longer covers the employee", async () => {
    const { world, employeeId } = await fixture();
    const supervisor = await member(world, "user_line_lead", "HR_SUPERVISOR");
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, {
        supervisorUserId: supervisor.userId,
      }),
    );
    await submit(world, "ANNUAL", "2026-10-13");
    const [notice] = await noticesFor(world, supervisor.userId);
    expect((await reviewList(world, supervisor.identity)).items).toHaveLength(
      1,
    );
    // The employee now reports to someone else.
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, { supervisorUserId: undefined }),
    );
    expect((await reviewList(world, supervisor.identity)).items).toEqual([]);
    expect(await summaryOf(world, supervisor.identity)).toMatchObject({
      reviewTotal: 0,
    });
    expect(
      result(
        await call(
          world,
          notifications.reviewMarkOne,
          { requestId: rid(), noticeId: notice!._id },
          supervisor.identity,
        ),
      ),
    ).toMatchObject({ written: false, error: { code: "NOT_FOUND" } });
    // An HR reviewer of another site of the same organization sees nothing.
    const other = await member(world, "user_other_site", "HR_ADMIN", [
      world.warehouses.bravoA,
    ]);
    expect((await reviewList(world, other.identity)).items).toEqual([]);
    expect(
      result(
        await call(
          world,
          notifications.reviewMarkOne,
          { requestId: rid(), noticeId: notice!._id },
          other.identity,
        ),
      ),
    ).toMatchObject({ written: false, error: { code: "NOT_FOUND" } });
  });

  it("stay with the reviewer's user when an employee record is relinked", async () => {
    const { world, employeeId } = await fixture();
    // The reviewer also has an employee row of their own.
    const reviewerRow = await world.t.run(async (ctx) => {
      const employee = (await ctx.db.get(employeeId))!;
      const {
        _id,
        _creationTime,
        supervisorUserId: _supervisor,
        ...fields
      } = employee;
      return await ctx.db.insert("hrEmployees", {
        ...fields,
        code: "SUP",
        userId: world.userA,
      });
    });
    await submit(world, "ANNUAL", "2026-10-13");
    // That row is relinked to a newly assigned user.
    const newcomer = await member(world, "user_newcomer", "HR_EMPLOYEE");
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", reviewerRow, { userId: newcomer.userId }),
    );
    expect(
      result(await call(world, notifications.list, {}, newcomer.identity))
        .items,
    ).toEqual([]);
    expect(await summaryOf(world, newcomer.identity)).toMatchObject({
      counts: { LEAVE_SUBMITTED: 0 },
      reviewTotal: 0,
    });
    expect((await reviewList(world)).items).toHaveLength(1);
  });

  it("never reach the employee's own or former accounts", async () => {
    const { world, employeeId } = await fixture();
    // The supervisor once held this employee record.
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, {
        reviewExcludedUserIds: [world.userA],
      }),
    );
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await noticesFor(world, world.userA)).toEqual([]);
  });

  it("keep legacy reviewer rows out of the employee's own list and badge", async () => {
    const { world, employeeId } = await fixture();
    await world.t.run((ctx) =>
      ctx.db.insert("hrNotifications", {
        orgId: world.orgA,
        employeeId,
        event: "LEAVE_SUBMITTED",
        title: "Someone else · X1",
        eventKey: "legacy-review",
        resourceId: "legacy",
        unread: true,
        createdAt: 1,
      }),
    );
    expect(
      result(await call(world, notifications.list, {}, EMPLOYEE)),
    ).toMatchObject({ items: [], unreadCount: 0 });
    expect(await summaryOf(world, EMPLOYEE)).toMatchObject({
      total: 0,
      counts: { LEAVE_SUBMITTED: 0 },
    });
  });

  it("resolve on withdrawal and HR adjustment, ask again for a cancellation, and never duplicate", async () => {
    const { world } = await fixture();
    const pending = await submit(world, "ANNUAL", "2026-10-13");
    written(
      await call(
        world,
        leave.cancel,
        { requestId: rid(), leaveRequestId: pending, expectedVersion: 1 },
        EMPLOYEE,
      ),
    );
    const approved = await submit(world, "ANNUAL", "2026-10-20", "2026-10-21");
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: approved,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    const cancel = {
      requestId: rid(),
      leaveRequestId: approved,
      expectedVersion: 2,
    };
    written(await call(world, leave.cancel, cancel, EMPLOYEE));
    // A replayed cancellation request delivers nothing new.
    written(await call(world, leave.cancel, cancel, EMPLOYEE));
    const byKey = async () =>
      Object.fromEntries(
        (await noticesFor(world, world.userA)).map((row) => [
          row.eventKey,
          row,
        ]),
      );
    expect(Object.keys(await byKey())).toHaveLength(3);
    expect((await byKey())[`leave-review:${pending}:1`]!.resolvedAt).toEqual(
      expect.any(Number),
    );
    expect((await byKey())[`leave-review:${approved}:3`]).toMatchObject({
      unread: true,
    });
    // HR restores one day directly instead of deciding the cancellation.
    written(
      await call(world, leave.adjust, {
        requestId: rid(),
        leaveRequestId: approved,
        expectedVersion: 3,
        restoreDates: ["2026-10-21"],
        reason: "Restored by HR after the site call",
      }),
    );
    expect((await byKey())[`leave-review:${approved}:3`]).toMatchObject({
      unread: false,
    });
    expect((await byKey())[`leave-review:${approved}:3`]!.resolvedAt).toEqual(
      expect.any(Number),
    );
  });

  it("carry a correction's day, resolve on return and stop when switched off", async () => {
    const { world, employeeId } = await fixture();
    const args = correction();
    const submitted = written(
      await call(world, self.submitCorrection, args, EMPLOYEE),
    );
    written(await call(world, self.submitCorrection, args, EMPLOYEE));
    const rows = await noticesFor(world, world.userA);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event: "CORRECTION_SUBMITTED",
      resourceId: submitted.documentId,
      subjectEmployeeId: employeeId,
      businessDate: "2026-10-09",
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
    expect((await noticesFor(world, world.userA))[0]).toMatchObject({
      unread: false,
    });
    process.env.HR_REVIEW_NOTICES_DISABLED = "true";
    written(
      await call(
        world,
        self.submitCorrection,
        correction("2026-10-08"),
        EMPLOYEE,
      ),
    );
    expect(await noticesFor(world, world.userA)).toHaveLength(1);
  });

  it("fall back to an HR reviewer when the supervisor can no longer review", async () => {
    const { world, employeeId } = await fixture();
    const hr = await member(world, "user_hr_fallback", "HR_ADMIN");
    await world.t.run(async (ctx) => {
      const stranger = await ctx.db.insert("users", {
        clerkUserId: "user_former_supervisor",
        displayName: "Former",
        status: "ACTIVE",
      });
      // The record keeper is the fallback; the supervisor left the org.
      await ctx.db.patch("hrEmployees", employeeId, {
        supervisorUserId: stranger,
        createdByUserId: hr.userId,
        updatedByUserId: hr.userId,
      });
    });
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await noticesFor(world, hr.userId)).toHaveLength(1);
    expect((await reviewList(world, hr.identity)).items).toHaveLength(1);
  });
});

describe("reviewer notice remediation", () => {
  it("answers a replayed mark read only while the reviewer may still see the notice", async () => {
    const { world, membershipA } = await fixture();
    await submit(world, "ANNUAL", "2026-10-13");
    const [notice] = await noticesFor(world, world.userA);
    const args = { requestId: rid(), noticeId: notice!._id };
    written(await call(world, notifications.reviewMarkOne, args));
    // Review moves to another site: the same command replays as refused.
    await world.t.run(async (ctx) => {
      await ctx.db.patch("memberships", membershipA, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
      const grants = await ctx.db
        .query("membershipWarehouses")
        .withIndex("by_orgId_membershipId_warehouseId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membershipA),
        )
        .collect();
      for (const grant of grants) await ctx.db.delete(grant._id);
      await ctx.db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId: membershipA,
        warehouseId: world.warehouses.bravoA,
      });
    });
    expect(
      result(await call(world, notifications.reviewMarkOne, args)),
    ).toMatchObject({ written: false, error: { code: "NOT_FOUND" } });
  });

  it("keeps hidden legacy reviewer rows out of the employee's mark one and mark all", async () => {
    const { world, employeeId } = await fixture();
    const legacy = await world.t.run((ctx) =>
      ctx.db.insert("hrNotifications", {
        orgId: world.orgA,
        employeeId,
        event: "LEAVE_SUBMITTED",
        title: "Someone else · X1",
        eventKey: "legacy-review",
        resourceId: "legacy",
        unread: true,
        createdAt: 1,
      }),
    );
    expect(
      result(
        await call(
          world,
          notifications.markOne,
          { requestId: rid(), notificationId: legacy },
          EMPLOYEE,
        ),
      ),
    ).toMatchObject({ written: false, error: { code: "NOT_FOUND" } });
    expect(
      written(
        await call(
          world,
          notifications.markAll,
          { requestId: rid() },
          EMPLOYEE,
        ),
      ),
    ).toMatchObject({ markedCount: 0, moreUnread: false });
    const row = await world.t.run((ctx) => ctx.db.get(legacy));
    expect(row).toMatchObject({ unread: true });
    expect(row!.readAt).toBeUndefined();
  });

  it("reports hidden rows on a page and an incomplete count once the read is capped", async () => {
    const { world, employeeId } = await fixture();
    // 101 unread notices about an employee the reviewer may not review.
    await world.t.run(async (ctx) => {
      const other = await ctx.db.insert("hrEmployees", {
        ...(await ctx.db.get(employeeId))!,
        _id: undefined as never,
        _creationTime: undefined as never,
        code: "GONE",
        userId: undefined,
        // A record that once belonged to the reviewer: never reviewable.
        reviewExcludedUserIds: [world.userA],
      } as never);
      for (let index = 0; index < 101; index += 1)
        await ctx.db.insert("hrReviewNotices", {
          orgId: world.orgA,
          recipientUserId: world.userA,
          event: "LEAVE_SUBMITTED",
          eventKey: `hidden-${index}`,
          resourceId: `hidden-${index}`,
          subjectEmployeeId: other,
          unread: true,
          createdAt: index,
        });
    });
    const listed = await reviewList(world);
    expect(listed.items).toEqual([]);
    expect(listed.hiddenOnPage).toBe(20);
    expect(listed.nextCursor).not.toBeNull();
    expect(listed).toMatchObject({
      unreadCount: 0,
      unreadCountComplete: false,
    });
  });

  it("counts a new reviewable notice behind more than a hundred older hidden ones", async () => {
    const { world, employeeId } = await fixture();
    await world.t.run(async (ctx) => {
      const other = await ctx.db.insert("hrEmployees", {
        ...(await ctx.db.get(employeeId))!,
        _id: undefined as never,
        _creationTime: undefined as never,
        code: "GONE",
        userId: undefined,
        reviewExcludedUserIds: [world.userA],
      } as never);
      for (let index = 0; index < 101; index += 1)
        await ctx.db.insert("hrReviewNotices", {
          orgId: world.orgA,
          recipientUserId: world.userA,
          event: "LEAVE_SUBMITTED",
          eventKey: `old-hidden-${index}`,
          resourceId: `old-hidden-${index}`,
          subjectEmployeeId: other,
          unread: true,
          createdAt: index,
        });
    });
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await summaryOf(world)).toMatchObject({
      counts: { LEAVE_SUBMITTED: 1 },
      reviewTotal: 1,
    });
    expect(await reviewList(world)).toMatchObject({
      unreadCount: 1,
      unreadCountComplete: false,
    });
  });

  it.each([
    ["an older", "behind 101 newer hidden notices", 1_000_000],
    ["a newer", "ahead of 101 older hidden notices", -1_000_000],
  ] as const)(
    "flags Home's reviewer count as incomplete when %s actionable notice sits %s",
    async (_order, _where, offset) => {
      const { world, employeeId } = await fixture();
      await submit(world, "ANNUAL", "2026-10-13");
      const submittedAt = (await noticesFor(world, world.userA))[0]!.createdAt;
      await world.t.run(async (ctx) => {
        const other = await ctx.db.insert("hrEmployees", {
          ...(await ctx.db.get(employeeId))!,
          _id: undefined as never,
          _creationTime: undefined as never,
          code: "GONE",
          userId: undefined,
          reviewExcludedUserIds: [world.userA],
        } as never);
        for (let index = 0; index < 101; index += 1)
          await ctx.db.insert("hrReviewNotices", {
            orgId: world.orgA,
            recipientUserId: world.userA,
            event: "LEAVE_SUBMITTED",
            eventKey: `masking-${index}`,
            resourceId: `masking-${index}`,
            subjectEmployeeId: other,
            unread: true,
            createdAt: submittedAt + offset + index,
          });
      });
      const summary = await summaryOf(world);
      // The bounded read may or may not reach the visible notice, but Home
      // is never told a false, complete zero.
      expect(summary.reviewIncomplete).toBe(true);
      expect(summary.reviewTotal).toBe(offset > 0 ? 0 : 1);
      expect((await reviewList(world)).unreadCountComplete).toBe(false);
    },
  );

  it("reports a complete reviewer count below the cap", async () => {
    const { world } = await fixture();
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await summaryOf(world)).toMatchObject({
      reviewTotal: 1,
      reviewIncomplete: false,
    });
  });

  it("reaches an HR administrator beyond the first hundred members through role grants", async () => {
    const { world, employeeId, membershipA } = await fixture();
    for (let index = 0; index < 105; index += 1)
      await member(world, `user_bulk_${index}`, "HR_EMPLOYEE");
    const hr = await member(world, "user_late_hr", "HR_ADMIN");
    // Nobody closer can review: no supervisor, the record keeper is not HR.
    await setRole(world, membershipA, "HR_EMPLOYEE");
    const keeper = await member(world, "user_keeper", "HR_EMPLOYEE");
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, {
        supervisorUserId: undefined,
        createdByUserId: keeper.userId,
        updatedByUserId: keeper.userId,
      }),
    );
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await noticesFor(world, hr.userId)).toHaveLength(1);
    // The submission's audit records how many reviewers were told.
    const audit = await world.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .filter((q) => q.eq(q.field("action"), "hr.leave.submit"))
        .collect(),
    );
    expect(audit.at(-1)?.changes).toContainEqual({
      field: "reviewersNotified",
      to: "1",
    });
  });

  it("notifies exact roles only: never another team's supervisor or a plain employee", async () => {
    const { world, employeeId, membershipA } = await fixture();
    const otherLead = await member(world, "user_other_lead", "HR_SUPERVISOR");
    const plain = await member(world, "user_plain", "HR_EMPLOYEE");
    await setRole(world, membershipA, "HR_EMPLOYEE");
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, {
        supervisorUserId: plain.userId,
        createdByUserId: otherLead.userId,
        updatedByUserId: otherLead.userId,
        reviewerUserIds: [otherLead.userId],
      }),
    );
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await noticesFor(world, plain.userId)).toEqual([]);
    expect(await noticesFor(world, otherLead.userId)).toEqual([]);
    expect(await noticesFor(world, world.userA)).toEqual([]);
  });

  it("never notifies a former account known only from the record's audit history", async () => {
    const { world, employeeId } = await fixture();
    await world.t.run(async (ctx) => {
      const employee = (await ctx.db.get(employeeId))!;
      await ctx.db.insert("auditEvents", {
        orgId: world.orgA,
        occurredAt: 1,
        actorKind: "USER",
        actorUserId: world.userA,
        action: "hr.employee.save",
        entityTable: "hrEmployees",
        entityId: employeeId,
        outcome: "ALLOWED",
        requestId: "relink-history",
        changes: [
          {
            field: "userId",
            from: JSON.stringify(world.userA),
            to: JSON.stringify(employee.userId),
          },
        ],
      });
    });
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await noticesFor(world, world.userA)).toEqual([]);
  });
});

/** Active members of tenant A with one role, scoped to one site or org-wide. */
const bulkMembers = (
  world: ConvexTenantWorld,
  prefix: string,
  count: number,
  roleKey: string,
  warehouseId?: Id<"warehouses">,
) =>
  world.t.run(async (ctx) => {
    const role = await ctx.db
      .query("roles")
      .withIndex("by_orgId_key", (q) =>
        q.eq("orgId", world.orgA).eq("key", roleKey),
      )
      .unique();
    const users: Id<"users">[] = [];
    for (let index = 0; index < count; index += 1) {
      const userId = await ctx.db.insert("users", {
        clerkUserId: `${prefix}_${index}`,
        displayName: `${prefix} ${index}`,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: world.orgA,
        userId,
        clerkMembershipId: `member_${prefix}_${index}`,
        status: "ACTIVE",
        scopeMode: warehouseId === undefined ? "ORG_WIDE" : "WAREHOUSE_SCOPED",
        effectiveFrom: 0,
      });
      if (warehouseId !== undefined)
        await ctx.db.insert("membershipWarehouses", {
          orgId: world.orgA,
          membershipId,
          warehouseId,
        });
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId,
        roleId: role!._id,
        grantedAt: 0,
      });
      users.push(userId);
    }
    return users;
  });
/** Nobody closer can review: no supervisor, the record keeper is not HR. */
const onlyFallback = async (
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
  membershipA: Id<"memberships">,
) => {
  await setRole(world, membershipA, "HR_EMPLOYEE");
  const keeper = await member(world, "user_keeper", "HR_EMPLOYEE");
  await world.t.run((ctx) =>
    ctx.db.patch("hrEmployees", employeeId, {
      supervisorUserId: undefined,
      createdByUserId: keeper.userId,
      updatedByUserId: keeper.userId,
    }),
  );
};
const submitAudit = async (world: ConvexTenantWorld) =>
  (
    await world.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .filter((q) => q.eq(q.field("action"), "hr.leave.submit"))
        .collect(),
    )
  ).at(-1)?.changes;

describe("reviewer fallback, resolution and own counts at scale", () => {
  it("reaches the site's HR administrators after 60 earlier administrators of another site", async () => {
    const { world, employeeId, membershipA } = await fixture();
    // Sixty HR administrators of another site hold the role first.
    const elsewhere = await bulkMembers(
      world,
      "user_bravo_hr",
      60,
      "HR_ADMIN",
      world.warehouses.bravoA,
    );
    const [sited] = await bulkMembers(
      world,
      "user_alpha_hr",
      1,
      "HR_ADMIN",
      world.warehouses.alphaA,
    );
    const orgWide = await member(world, "user_org_hr", "HR_ADMIN");
    await onlyFallback(world, employeeId, membershipA);
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await noticesFor(world, sited!)).toHaveLength(1);
    expect(await noticesFor(world, orgWide.userId)).toHaveLength(1);
    for (const userId of elsewhere)
      expect(await noticesFor(world, userId)).toEqual([]);
    const changes = await submitAudit(world);
    expect(changes).toContainEqual({ field: "reviewersNotified", to: "2" });
    expect(changes).not.toContainEqual(
      expect.objectContaining({ field: "reviewerSearchComplete" }),
    );
  });

  it.each([199, 200, 201])(
    "finds an org-wide HR administrator after %i grants scoped to another site",
    async (earlier) => {
      const { world, employeeId, membershipA } = await fixture();
      await bulkMembers(
        world,
        "user_elsewhere",
        earlier,
        "HR_ADMIN",
        world.warehouses.bravoA,
      );
      const reviewer = await member(world, "user_org_wide_hr", "HR_ADMIN");
      await onlyFallback(world, employeeId, membershipA);
      await submit(world, "ANNUAL", "2026-10-13");
      expect(await noticesFor(world, reviewer.userId)).toHaveLength(1);
      const changes = await submitAudit(world);
      expect(changes).toContainEqual({ field: "reviewersNotified", to: "1" });
      expect(changes).not.toContainEqual(
        expect.objectContaining({ field: "reviewerSearchComplete" }),
      );
    },
  );

  it("records a partial search when every path stops at its bound before the reviewer", async () => {
    const { world, employeeId, membershipA } = await fixture();
    // More administering grants elsewhere, and more org-wide members, than
    // one search reads, all before the only eligible administrator.
    await bulkMembers(
      world,
      "user_elsewhere",
      200,
      "HR_ADMIN",
      world.warehouses.bravoA,
    );
    await bulkMembers(world, "user_org_staff", 201, "HR_EMPLOYEE");
    const reviewer = await member(world, "user_late_org_hr", "HR_ADMIN");
    await onlyFallback(world, employeeId, membershipA);
    await submit(world, "ANNUAL", "2026-10-13");
    expect(await noticesFor(world, reviewer.userId)).toEqual([]);
    const changes = await submitAudit(world);
    expect(changes).toContainEqual({ field: "reviewersNotified", to: "0" });
    expect(changes).toContainEqual({
      field: "reviewerSearchComplete",
      to: "false",
    });
  });

  it("says nothing about the search when it read everyone and found nobody", async () => {
    const { world, employeeId, membershipA } = await fixture();
    await onlyFallback(world, employeeId, membershipA);
    await submit(world, "ANNUAL", "2026-10-13");
    const changes = await submitAudit(world);
    expect(changes).toContainEqual({ field: "reviewersNotified", to: "0" });
    expect(changes).not.toContainEqual(
      expect.objectContaining({ field: "reviewerSearchComplete" }),
    );
  });

  it("settles a request's newest unread copies behind more than 50 settled ones", async () => {
    const { world, employeeId } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    // Repeated returns left 60 settled copies; 120 unsettled ones follow
    // (more than one batch), the newest last.
    await world.t.run(async (ctx) => {
      for (let index = 0; index < 180; index += 1)
        await ctx.db.insert("hrReviewNotices", {
          orgId: world.orgA,
          recipientUserId: world.userA,
          event: "LEAVE_SUBMITTED",
          eventKey: `leave-review:${request}:history-${index}`,
          resourceId: request,
          subjectEmployeeId: employeeId,
          unread: index >= 60,
          createdAt: index,
          ...(index < 60 ? { readAt: 1, resolvedAt: 1 } : {}),
        });
    });
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: request,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    const rows = await noticesFor(world, world.userA);
    expect(rows).toHaveLength(181);
    expect(rows.filter((row) => row.unread)).toEqual([]);
    expect(rows.filter((row) => row.resolvedAt === undefined)).toEqual([]);
    expect(await summaryOf(world)).toMatchObject({ reviewTotal: 0 });
  });

  it("leaves no unread reviewer copy after deciding a request with 501 notices, replay included", async () => {
    const { world, employeeId } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    await world.t.run(async (ctx) => {
      for (let index = 0; index < 500; index += 1)
        await ctx.db.insert("hrReviewNotices", {
          orgId: world.orgA,
          recipientUserId: world.userA,
          event: "LEAVE_SUBMITTED",
          eventKey: `audit-overflow-${index}`,
          resourceId: request,
          subjectEmployeeId: employeeId,
          unread: true,
          createdAt: index,
        });
    });
    const args = {
      requestId: rid(),
      leaveRequestId: request,
      expectedVersion: 1,
      decision: "APPROVE",
    };
    written(await call(world, leave.decide, args));
    written(await call(world, leave.decide, args));
    // One resolution settles 500; the rest read as resolved at once.
    const rows = await noticesFor(world, world.userA);
    expect(rows.filter((row) => row.unread)).toHaveLength(1);
    expect(await summaryOf(world)).toMatchObject({ reviewTotal: 0 });
    const unread = result(
      await call(world, notifications.reviewList, { unreadOnly: true }),
    );
    expect(unread.items).toEqual([]);
    expect(unread).toMatchObject({ unreadCount: 0 });
    const listed = await reviewList(world);
    expect(listed.items[0]).toMatchObject({
      unread: false,
      resolvedAt: expect.any(Number),
    });
  });

  it("counts a resubmitted request's notice once, never its earlier version's", async () => {
    const { world, employeeId } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    // A copy left unsettled from an earlier version stays out of counts.
    await world.t.run((ctx) =>
      ctx.db.insert("hrReviewNotices", {
        orgId: world.orgA,
        recipientUserId: world.userA,
        event: "LEAVE_SUBMITTED",
        eventKey: `leave-review:${request}:0`,
        resourceId: request,
        subjectEmployeeId: employeeId,
        unread: true,
        createdAt: 0,
      }),
    );
    expect(await summaryOf(world)).toMatchObject({ reviewTotal: 1 });
  });

  it("counts, badges and marks only the employee's own unread past 501 hidden reviewer rows", async () => {
    const { world, employeeId } = await fixture();
    const insert = (event: string, count: number, from = 0) =>
      world.t.run(async (ctx) => {
        for (let index = from; index < from + count; index += 1)
          await ctx.db.insert("hrNotifications", {
            orgId: world.orgA,
            employeeId,
            event: event as never,
            title: `${event} ${index}`,
            eventKey: `${event}-${index}`,
            resourceId: `${event}-${index}`,
            unread: true,
            createdAt: index,
          });
      });
    // Legacy reviewer copies stored against the employee, newest of all.
    await insert("LEAVE_SUBMITTED", 501, 10_000);
    await insert("LEAVE_DECIDED", 2);
    const listOf = async () =>
      result(await call(world, notifications.list, {}, EMPLOYEE));
    expect(await listOf()).toMatchObject({
      unreadCount: 2,
      unreadCountComplete: true,
    });
    expect(await summaryOf(world, EMPLOYEE)).toMatchObject({ total: 2 });
    expect(
      written(
        await call(
          world,
          notifications.markAll,
          { requestId: rid() },
          EMPLOYEE,
        ),
      ),
    ).toMatchObject({ markedCount: 2, moreUnread: false });
    expect(await listOf()).toMatchObject({
      unreadCount: 0,
      unreadCountComplete: true,
    });
    // Own boundaries across events: exactly 500 is exact, one more is not.
    await insert("LEAVE_DECIDED", 300, 100);
    await insert("CORRECTION_DECIDED", 200);
    expect(await listOf()).toMatchObject({
      unreadCount: 500,
      unreadCountComplete: true,
    });
    await insert("ANNOUNCEMENT_PUBLISHED", 1);
    expect(await listOf()).toMatchObject({
      unreadCount: 500,
      unreadCountComplete: false,
    });
    expect(
      written(
        await call(
          world,
          notifications.markAll,
          { requestId: rid() },
          EMPLOYEE,
        ),
      ),
    ).toMatchObject({ markedCount: 500, moreUnread: true });
    expect(await listOf()).toMatchObject({
      unreadCount: 1,
      unreadCountComplete: true,
    });
    // One event alone past the bound is "at least" too.
    await insert("CORRECTION_DECIDED", 501, 1_000);
    expect(await listOf()).toMatchObject({
      unreadCount: 500,
      unreadCountComplete: false,
    });
    // The hidden reviewer rows were never touched.
    const hidden = await world.t.run((ctx) =>
      ctx.db
        .query("hrNotifications")
        .withIndex("by_orgId_employeeId_unread_event_createdAt", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("employeeId", employeeId)
            .eq("unread", true)
            .eq("event", "LEAVE_SUBMITTED"),
        )
        .collect(),
    );
    expect(hidden).toHaveLength(501);
  });
});

describe("reviewer summary on Today", () => {
  it("counts pending leave and corrections from Today's registered clock-refresh query", async () => {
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
    const reviewer = world.t.withIdentity(ADMIN);
    const args = { clockRefresh: Date.now() };
    expect(
      result(await reviewer.query(api.hr.review.summary, args)),
    ).toMatchObject({
      ok: true,
      leave: 2,
      leavePending: 2,
      cancellations: 0,
      corrections: 1,
      correctionsInWindow: 1,
      correctionsInWindowComplete: true,
      earlierCorrections: { count: 0, complete: true },
      olderCorrections: null,
      leaveComplete: true,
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

  it("counts each linked range exactly: the inbox window, the 31 days before, and flags older", async () => {
    const { world } = await fixture();
    // One correction in each range: window, the adjacent earlier 31 days,
    // and older than both.
    for (const businessDate of ["2026-10-09", "2026-09-20", "2026-08-10"])
      written(
        await call(
          world,
          self.submitCorrection,
          {
            requestId: rid(),
            businessDate,
            start: { minute: 510, nextDay: false },
            end: { minute: 1050, nextDay: false },
            reason: "Forgot to clock in and out",
          },
          EMPLOYEE,
        ),
      );
    const summary = result(await call(world, review.summary, {}));
    expect(summary).toMatchObject({
      window: { from: "2026-09-29", to: "2026-10-12" },
      correctionsInWindow: 1,
      correctionsInWindowComplete: true,
      earlierCorrections: {
        from: "2026-08-29",
        to: "2026-09-28",
        count: 1,
        complete: true,
      },
      olderCorrections: { from: "2026-08-10", to: "2026-08-28", known: true },
    });
    // The linked Approvals lists exactly what each count claims, and the
    // ranges never overlap.
    const listed = async (range: { from: string; to: string }) => {
      let page: any;
      let scanCursor: string | undefined;
      do {
        page = result(
          await call(world, review.approvalsPage, {
            type: "CORRECTION",
            from: range.from,
            to: range.to,
            ...(scanCursor ? { scanCursor } : {}),
          }),
        );
        scanCursor = page.scanCursor;
      } while (page.status === "scanning");
      return page.page.flatMap((row: any) => row.items).length;
    };
    expect(await listed(summary.window)).toBe(1);
    expect(await listed(summary.earlierCorrections)).toBe(1);
    expect(await listed(summary.olderCorrections)).toBe(1);
  });

  it("never lets rows outside a range take its bound, and says only 'older may exist' past one", async () => {
    const { world, employeeId } = await fixture();
    written(
      await call(
        world,
        self.submitCorrection,
        correction("2026-10-09"),
        EMPLOYEE,
      ),
    );
    const [first] = await world.t.run((ctx) =>
      ctx.db.query("hrCorrectionRequests").collect(),
    );
    const [firstDay] = await world.t.run((ctx) =>
      ctx.db.query("hrAttendanceDays").collect(),
    );
    // Each on its own day, which holds it as the day's pending request.
    const bulk = (employee: Id<"hrEmployees">, prefix: string) =>
      world.t.run(async (ctx) => {
        for (let index = 0; index < 100; index += 1) {
          const date = `2026-07-${String(1 + (index % 28)).padStart(2, "0")}`;
          const { _id: _d, _creationTime: _dc, ...dayFields } = firstDay!;
          const dayId = await ctx.db.insert("hrAttendanceDays", {
            ...dayFields,
            employeeId: employee,
            businessDate: date,
          });
          const { _id, _creationTime, ...fields } = first!;
          const requestId = await ctx.db.insert("hrCorrectionRequests", {
            ...fields,
            employeeId: employee,
            dayId,
            businessDate: date,
            reason: `${prefix} ${index}`,
            // Submitted before everything else.
            submittedAt: index,
          });
          await ctx.db.patch("hrAttendanceDays", dayId, {
            pendingCorrectionId: requestId,
          });
        }
      });
    // A hundred older pending corrections, submitted first, that the
    // reviewer may decide: the window still counts its own exactly.
    await bulk(employeeId, "reviewable");
    expect(result(await call(world, review.summary, {}))).toMatchObject({
      correctionsInWindow: 1,
      correctionsInWindowComplete: true,
      earlierCorrections: { count: 0, complete: true },
      olderCorrections: { from: "2026-07-01", known: true },
    });
    // Only rows the reviewer may not decide, past the bound: no number and
    // no claimed day, just the adjacent older range to look in.
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("hrCorrectionRequests").collect())
        if (row.businessDate < "2026-08-01") await ctx.db.delete(row._id);
    });
    const hidden = await world.t.run(async (ctx) => {
      const {
        _id: _e,
        _creationTime: _ec,
        userId: _u,
        ...fields
      } = (await ctx.db.get(employeeId))!;
      return await ctx.db.insert("hrEmployees", {
        ...fields,
        code: "GONE",
        reviewExcludedUserIds: [world.userA],
      });
    });
    await bulk(hidden, "hidden");
    expect(result(await call(world, review.summary, {}))).toMatchObject({
      correctionsInWindow: 1,
      earlierCorrections: { count: 0 },
      olderCorrections: { from: "2026-07-29", to: "2026-08-28", known: false },
    });
  });

  it("counts what the unfiltered Approvals lists, all pages, for an administrator and a supervisor", async () => {
    const { world, membershipA } = await fixture();
    written(await call(world, self.submitCorrection, correction(), EMPLOYEE));
    /** Every item the linked Approvals range lists, through all pages. */
    const listedAll = async (
      range: { from: string; to: string },
      identity = ADMIN,
    ) => {
      let cursor: string | undefined;
      let scanCursor: string | undefined;
      let count = 0;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const page = result(
          await call(
            world,
            review.approvalsPage,
            { type: "CORRECTION", ...range, cursor, scanCursor },
            identity,
          ),
        );
        if (page.status === "scanning") {
          scanCursor = page.scanCursor;
          continue;
        }
        count += page.page.flatMap((row: any) => row.items).length;
        if (page.isDone) return count;
        cursor = page.continueCursor;
        scanCursor = undefined;
      }
      throw new Error("Approvals did not terminate");
    };
    // The site becomes inactive: an administrator's unfiltered lanes are
    // their active sites, so neither the list nor the count includes it.
    await world.t.run((ctx) =>
      ctx.db.patch("warehouses", world.warehouses.alphaA, {
        status: "INACTIVE",
      }),
    );
    let summary = result(await call(world, review.summary, {}));
    expect(summary).toMatchObject({
      correctionsInWindow: 0,
      correctionsInWindowComplete: true,
    });
    expect(await listedAll(summary.window)).toBe(0);
    // A supervisor's lane is their reports, at any site: both say 1.
    await setRole(world, membershipA, "HR_SUPERVISOR");
    summary = result(await call(world, review.summary, {}));
    expect(summary.correctionsInWindow).toBe(1);
    expect(await listedAll(summary.window)).toBe(1);
  });

  it("bounds the count as at least while the linked range pages every correction", async () => {
    const { world, employeeId } = await fixture();
    written(await call(world, self.submitCorrection, correction(), EMPLOYEE));
    await world.t.run(async (ctx) => {
      const employee = (await ctx.db.get(employeeId))!;
      const day = (await ctx.db.query("hrAttendanceDays").collect())[0]!;
      const request = (
        await ctx.db.query("hrCorrectionRequests").collect()
      )[0]!;
      for (let index = 0; index < 100; index += 1) {
        const {
          _id: _e,
          _creationTime: _ec,
          userId: _u,
          ...employeeFields
        } = employee;
        const clone = await ctx.db.insert("hrEmployees", {
          ...employeeFields,
          code: `SCALE-${index}`,
          reviewExcludedUserIds: [],
        });
        const { _id: _d, _creationTime: _dc, ...dayFields } = day;
        const dayId = await ctx.db.insert("hrAttendanceDays", {
          ...dayFields,
          employeeId: clone,
        });
        const { _id: _r, _creationTime: _rc, ...requestFields } = request;
        const requestId = await ctx.db.insert("hrCorrectionRequests", {
          ...requestFields,
          employeeId: clone,
          dayId,
        });
        await ctx.db.patch("hrAttendanceDays", dayId, {
          pendingCorrectionId: requestId,
        });
      }
    });
    const summary = result(await call(world, review.summary, {}));
    expect(summary).toMatchObject({
      correctionsInWindow: 99,
      correctionsInWindowComplete: false,
    });
    let cursor: string | undefined;
    let scanCursor: string | undefined;
    const ids = new Set<string>();
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const page = result(
        await call(world, review.approvalsPage, {
          type: "CORRECTION",
          ...summary.window,
          cursor,
          scanCursor,
        }),
      );
      if (page.status === "scanning") {
        scanCursor = page.scanCursor;
        continue;
      }
      for (const item of page.page.flatMap((row: any) => row.items)) {
        expect(ids.has(item.pendingCorrectionId)).toBe(false);
        ids.add(item.pendingCorrectionId);
      }
      if (page.isDone) break;
      cursor = page.continueCursor;
      scanCursor = undefined;
    }
    // "At least 99" holds: the list pages all 101.
    expect(ids.size).toBe(101);
  });

  it("marks a leave zero unconfirmed when the bound held only requests the reviewer may not decide", async () => {
    const { world, employeeId } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    await world.t.run(async (ctx) => {
      const employee = (await ctx.db.get(employeeId))!;
      const {
        _id: _e,
        _creationTime: _ec,
        userId: _u,
        ...employeeFields
      } = employee;
      const hidden = await ctx.db.insert("hrEmployees", {
        ...employeeFields,
        code: "GONE",
        reviewExcludedUserIds: [world.userA],
      });
      const row = (await ctx.db.get(request))!;
      const { _id: _r, _creationTime: _rc, ...fields } = row;
      // A hundred earlier-starting requests of someone the reviewer may
      // not decide fill the sampled bound before the real one.
      for (let index = 0; index < 100; index += 1)
        await ctx.db.insert("hrLeaveRequests", {
          ...fields,
          employeeId: hidden,
          from: "2026-10-01",
        });
    });
    expect(result(await call(world, review.summary, {}))).toMatchObject({
      leavePending: 0,
      leaveComplete: false,
    });
  });

  it("counts periods not yet closed for those who may close them, as the Draft list shows", async () => {
    const { world } = await fixture();
    await world.t.run(async (ctx) => {
      const base = {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        draftVersion: 1,
        latestClosedVersion: 0,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      };
      await ctx.db.insert("hrPeriods", {
        ...base,
        startDate: "2026-09-01",
        endDate: "2026-09-30",
        status: "DRAFT",
      });
      await ctx.db.insert("hrPeriods", {
        ...base,
        startDate: "2026-08-01",
        endDate: "2026-08-31",
        status: "CLOSED",
        latestClosedVersion: 1,
      });
    });
    expect(result(await call(world, review.summary, {}))).toMatchObject({
      draftPeriods: { count: 1, complete: true },
    });
  });
});
