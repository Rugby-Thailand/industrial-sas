/** Who is told that a request waits: only those who can decide it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as leave from "../../../convex/hr/leave";
import * as leaveFlow from "../../../convex/hr/leaveFlow";
import * as requestEvents from "../../../convex/hr/requestEvents";
import * as requests from "../../../convex/hr/requests";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  saved,
} from "../../fixtures/hr-backend";

const MONDAY = "2026-12-21";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => vi.useRealTimers());

/** Staff under a supervisor with `role`; HR at this workplace and another. */
async function fixture(role: "HR_EMPLOYEE" | "HR_SUPERVISOR") {
  const hr = await hrWorld({
    "hr/approvalFlows": approvalFlows,
    "hr/leave": leave,
    "hr/leaveFlow": leaveFlow,
    "hr/requestEvents": requestEvents,
    "hr/requests": requests,
  });
  const { alphaA, bravoA } = hr.world.warehouses;
  const boss = await hr.member("boss", role);
  const office = await hr.member("office", "HR_OFFICER");
  const away = await hr.member("away", "HR_OFFICER");
  const staff = await hr.member("staff");
  await hr.employee("BOSS", { userId: boss.userId });
  await hr.employee("OFFICE", {
    userId: office.userId,
    supervisorUserId: boss.userId,
  });
  await hr.employee("AWAY", { userId: away.userId });
  await hr.employee("STAFF", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  await hr.world.t.run(async (ctx) => {
    const members = await ctx.db.query("memberships").collect();
    const { _id: membershipId } = members.find(
      ({ userId }) => userId === away.userId,
    )!;
    await ctx.db.patch(membershipId, { scopeMode: "WAREHOUSE_SCOPED" });
    await ctx.db.insert("membershipWarehouses", {
      orgId: hr.world.orgA,
      membershipId,
      warehouseId: bravoA,
    });
    await ctx.db.insert("hrPolicyVersions", {
      orgId: hr.world.orgA,
      capability: "LEAVE",
      config: thailandDefaults(),
      effectiveDate: "2026-01-01",
      version: 1,
      draftVersion: 1,
      preset: "TEST",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 0,
      activatedByUserId: hr.world.userA,
    });
    for (const row of await ctx.db.query("hrEmployees").collect())
      await ctx.db.insert("hrLeaveAccounts", {
        orgId: hr.world.orgA,
        employeeId: row._id,
        warehouseId: alphaA,
        type: "ANNUAL",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        granted: 6,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        asOf: "2026-01-01",
        sourceReference: "Opening",
        version: 1,
        reconciledByUserId: hr.world.userA,
        reconciledAt: 0,
      });
  });
  const people = { boss, office, away, staff };
  /** Everybody told that something waits, in turn. */
  const told = () =>
    hr.world.t.run(async (ctx) => {
      const rows = await ctx.db.query("hrNotifications").collect();
      return await Promise.all(
        rows
          .filter(({ event }) => event === "REQUEST_WAITING")
          .map(async (row) => (await ctx.db.get(row.employeeId))!.code),
      );
    });
  const switchOn = async (event: "SUBMITTED" | "CANCELLATION_REQUESTED") =>
    saved(
      await hr.call(HR_USER, requestEvents.saveSwitch, {
        requestId: hrRequestId(),
        event,
        inApp: true,
        external: false,
        expectedVersion: 0,
      }),
    );
  const askLeave = async (who: keyof typeof people = "staff") => {
    const args = {
      type: "ANNUAL" as const,
      from: MONDAY,
      to: MONDAY,
      reason: "Family matter",
    };
    const { subject } = people[who];
    const prepared = await hr.call(subject, leave.preview, args);
    return saved(
      await hr.call(subject, leave.submit, {
        requestId: hrRequestId(),
        ...args,
        expectedPreviewHash:
          ("previewHash" in prepared && prepared.previewHash) || "x",
      }),
    ).documentId as Id<"hrLeaveRequests">;
  };
  const versionOf = async (id: Id<"hrLeaveRequests">) =>
    (await hr.world.t.run((ctx) => ctx.db.get(id)))!.version;
  const approveLeave = async (who: keyof typeof people, id: string) =>
    saved(
      await hr.call(people[who].subject, leave.decide, {
        requestId: hrRequestId(),
        leaveRequestId: id,
        expectedVersion: await versionOf(id as Id<"hrLeaveRequests">),
        decision: "APPROVE",
      }),
    );
  const cancelLeave = async (id: Id<"hrLeaveRequests">) =>
    saved(
      await hr.call(staff.subject, leave.cancel, {
        requestId: hrRequestId(),
        leaveRequestId: id,
        expectedVersion: await versionOf(id),
        reason: "Not needed",
      } as never),
    );
  const askOffsite = async (extra: object = {}, subject = staff.subject) =>
    saved(
      await hr.call(subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "OFFSITE",
          from: MONDAY,
          to: MONDAY,
          place: "HOME",
        } as never,
        reason: "Customer visit",
        ...extra,
      }),
    );
  return {
    ...hr,
    ...people,
    told,
    switchOn,
    askLeave,
    approveLeave,
    cancelLeave,
    askOffsite,
  };
}

describe("leave without a flow", () => {
  it("is told to the supervisor who may decide it, and to nobody else", async () => {
    const f = await fixture("HR_SUPERVISOR");
    await f.switchOn("SUBMITTED");
    await f.askLeave();
    expect(await f.told()).toEqual(["BOSS"]);
  });

  it("is told to HR at the workplace when the supervisor may not", async () => {
    const f = await fixture("HR_EMPLOYEE");
    await f.switchOn("SUBMITTED");
    await f.switchOn("CANCELLATION_REQUESTED");
    const id = await f.askLeave();
    expect(await f.told()).toEqual(["OFFICE"]);
    // The same people hear that it should be taken back.
    await f.approveLeave("office", id);
    await f.cancelLeave(id);
    expect(await f.told()).toEqual(["OFFICE", "OFFICE"]);
  });

  it("is never told to the person who asks", async () => {
    const f = await fixture("HR_EMPLOYEE");
    await f.switchOn("SUBMITTED");
    await f.askLeave("office");
    expect(await f.told()).toEqual([]);
  });

  it("stays quiet until HR switches the notice on", async () => {
    const f = await fixture("HR_EMPLOYEE");
    await f.askLeave();
    expect(await f.told()).toEqual([]);
  });
});

describe("a step that is HR's", () => {
  it("is told to HR once the supervisor approved the one before", async () => {
    const f = await fixture("HR_SUPERVISOR");
    saved(
      await f.call(HR_USER, approvalFlows.saveFlow, {
        requestId: hrRequestId(),
        kind: "LEAVE",
        nodes: [{ type: "SUPERVISOR" }, { type: "HR" }],
        active: true,
        expectedVersion: 0,
      }),
    );
    const id = await f.askLeave();
    expect(await f.told()).toEqual(["BOSS"]);
    await f.approveLeave("boss", id);
    expect(await f.told()).toEqual(["BOSS", "OFFICE"]);
  });

  it("is told to HR for the other requests too, but not to who sent it", async () => {
    const f = await fixture("HR_EMPLOYEE");
    await f.askOffsite();
    // A named supervisor may decide these; see the step of a flow.
    expect(await f.told()).toEqual(["BOSS"]);
    const { _id: staffId } = (
      await f.world.t.run((ctx) => ctx.db.query("hrEmployees").collect())
    ).find(({ code }) => code === "STAFF")!;
    await f.world.t.run((ctx) =>
      ctx.db.patch(staffId, { supervisorUserId: undefined }),
    );
    const next = { kind: "OFFSITE", place: "HOME" };
    await f.askOffsite({
      details: { ...next, from: "2026-12-22", to: "2026-12-22" },
    });
    expect(await f.told()).toEqual(["BOSS", "OFFICE"]);
    // HR sends one for them: somebody else must decide it.
    await f.askOffsite(
      {
        employeeId: staffId,
        details: { ...next, from: "2026-12-23", to: "2026-12-23" },
      },
      f.office.subject,
    );
    expect(await f.told()).toEqual(["BOSS", "OFFICE"]);
  });
});
