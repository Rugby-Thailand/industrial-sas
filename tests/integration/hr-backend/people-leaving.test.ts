import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as employeeProfile from "../../../convex/hr/employeeProfile";
import * as leaving from "../../../convex/hr/leaving";
import * as lifecycleSchedules from "../../../convex/hr/lifecycleSchedules";
import * as peopleJobs from "../../../convex/hr/peopleJobs";
import * as peoplePolicy from "../../../convex/hr/peoplePolicy";
import * as requests from "../../../convex/hr/requests";
import * as setup from "../../../convex/hr/setup";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";
import { memberChanges } from "../../fixtures/hr-members";

// What really happens around a last day: the plan, the day itself, the access
// that ends and everything a leader leaves behind.

const TODAY = "2026-12-19";
const DAY = 86_400_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => vi.useRealTimers());
const nextDay = (days = 1) => vi.setSystemTime(Date.now() + days * DAY);

async function fixture() {
  const hr = await hrWorld({
    "hr/employeeProfile": employeeProfile,
    "hr/leaving": leaving,
    "hr/lifecycleSchedules": lifecycleSchedules,
    "hr/peopleJobs": peopleJobs,
    "hr/peoplePolicy": peoplePolicy,
    "hr/requests": requests,
    "hr/setup": setup,
  });
  const staff = await hr.member("staff");
  const staffId = await hr.employee("E001", { userId: staff.userId });
  const { t } = hr.world;
  const leave = (
    effectiveDate: string,
    { id = staffId, by = HR_USER, version = 1 } = {},
  ) =>
    hr.call(by, employeeProfile.recordEmploymentEvent, {
      requestId: hrRequestId(),
      employeeId: id,
      expectedVersion: version,
      kind: "OFFBOARD",
      separationType: "RESIGNATION",
      reason: "New job",
      effectiveDate,
    });
  const plans = () =>
    t.run((ctx) => ctx.db.query("hrLifecycleSchedules").collect());
  const job = (name: string, args: object) =>
    t.mutation(
      makeFunctionReference<"mutation">(`hr/peopleJobs:${name}`),
      args as never,
    );
  const rolesOf = (userId: Id<"users">) =>
    t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), userId))
        .unique();
      const grants = await ctx.db
        .query("membershipRoles")
        .filter((q) => q.eq(q.field("membershipId"), membership!._id))
        .collect();
      return await Promise.all(
        grants.map(async (grant) => (await ctx.db.get(grant.roleId))!.key),
      );
    });
  const person = async (id = staffId) =>
    ready(await hr.call(HR_USER, setup.employee, { employeeId: id })).employee;
  return {
    ...hr,
    staff,
    staffId,
    leave,
    plans,
    job,
    rolesOf,
    person,
    row: (id = staffId) => t.run((ctx) => ctx.db.get(id)),
    preview: async (lastDay: string, id: string = staffId) =>
      ready(
        await hr.call(HR_USER, leaving.preview, { employeeId: id, lastDay }),
      ),
  };
}

it("keeps a last day of today or later for its day, then ends the job and the access by itself", async () => {
  const f = await fixture();
  saved(await f.leave(TODAY));
  // Today is a working day: they may still clock in, ask and read.
  expect(await f.row()).toMatchObject({ status: "ACTIVE", version: 1 });
  expect(await f.person()).toMatchObject({
    leaving: { lastDay: TODAY, type: "RESIGNATION", failed: false },
  });
  const [plan] = await f.plans();
  expect(await f.job("applyChange", { id: plan!._id })).toEqual({
    skipped: true,
  });
  expect(await f.rolesOf(f.staff.userId)).toEqual(["HR_EMPLOYEE"]);

  nextDay();
  expect(await f.job("applyChange", { id: plan!._id })).toEqual({
    applied: true,
  });
  expect(await f.row()).toMatchObject({
    status: "INACTIVE",
    employmentEndDate: TODAY,
    separation: { lastWorkingDate: TODAY },
  });
  // No settings page was ever opened, and access is over all the same.
  expect(await f.rolesOf(f.staff.userId)).toEqual([]);
  expect(await f.person()).not.toHaveProperty("leaving");
});

it("ends access at once for a last day that has passed, and after the days HR allows", async () => {
  const f = await fixture();
  saved(await f.leave("2026-12-18"));
  expect(await f.rolesOf(f.staff.userId)).toEqual([]);

  const g = await fixture();
  saved(
    await g.call(HR_USER, peoplePolicy.save, {
      requestId: hrRequestId(),
      probationDays: 119,
      maleRetirementAge: 60,
      femaleRetirementAge: 55,
      socialSecurityAge: 60,
      noticeDays: 30,
      leaverAccessDays: 2,
      expectedVersion: 0,
    }),
  );
  saved(await g.leave("2026-12-18"));
  const leavers = () =>
    g.job("runOrg", { orgId: g.world.orgA, step: "LEAVERS" });
  nextDay();
  await leavers();
  expect(await g.rolesOf(g.staff.userId)).toEqual(["HR_EMPLOYEE"]);
  nextDay();
  await leavers();
  expect(await g.rolesOf(g.staff.userId)).toEqual([]);
});

it("a leaving taken back never happens, and a new last day replaces the old one", async () => {
  const f = await fixture();
  saved(await f.leave("2026-12-20"));
  saved(await f.leave("2026-12-22"));
  expect((await f.plans()).map(({ status }) => status)).toEqual([
    "CANCELLED",
    "SCHEDULED",
  ]);
  // One that is refused leaves the plan as it is.
  expect(await f.leave("2028-12-22")).toMatchObject({
    error: { code: "DATE_TOO_FAR" },
  });
  const { leaving: planned } = await f.person();
  expect(planned).toMatchObject({ lastDay: "2026-12-22" });
  saved(
    await f.call(HR_USER, lifecycleSchedules.cancel, {
      requestId: hrRequestId(),
      scheduleId: planned!.id,
      expectedVersion: planned!.version,
    }),
  );
  expect(await f.person()).not.toHaveProperty("leaving");
  nextDay(10);
  for (const { _id } of await f.plans())
    await f.job("applyChange", { id: _id });
  expect(await f.row()).toMatchObject({ status: "ACTIVE" });
  expect(await f.rolesOf(f.staff.userId)).toEqual(["HR_EMPLOYEE"]);
});

it("ends access even when the leaving could not be saved, and says so until HR takes it back", async () => {
  const f = await fixture();
  const manager = await f.member("manager", "HR_ADMIN");
  saved(await f.leave(TODAY, { by: manager.subject }));
  await memberChanges(f.world).onlyCodes(manager.userId, ["hr.self.access"]);
  nextDay();
  const [plan] = await f.plans();
  expect(await f.job("applyChange", { id: plan!._id })).toMatchObject({
    code: "SCHEDULE_PLANNER_UNAVAILABLE",
  });
  const { leaving: failed } = await f.person();
  expect(failed).toMatchObject({ failed: true, lastDay: TODAY });
  await f.job("endUnsavedLeaver", { id: plan!._id });
  expect(await f.rolesOf(f.staff.userId)).toEqual([]);
  // Saving it by hand settles it.
  saved(await f.leave(TODAY));
  expect(await f.person()).not.toHaveProperty("leaving");
  expect((await f.plans())[0]).toMatchObject({ status: "CANCELLED" });
});

it("does not end access for a failed leaving HR took back in time", async () => {
  const f = await fixture();
  saved(await f.leave(TODAY));
  const [plan] = await f.plans();
  await f.world.t.run((ctx) =>
    ctx.db.patch(plan!._id, { status: "FAILED", errorCode: "X" }),
  );
  saved(
    await f.call(HR_USER, lifecycleSchedules.cancel, {
      requestId: hrRequestId(),
      scheduleId: plan!._id,
      expectedVersion: plan!.version,
    }),
  );
  await f.job("endUnsavedLeaver", { id: plan!._id });
  expect(await f.rolesOf(f.staff.userId)).toEqual(["HR_EMPLOYEE"]);
});

it("shows what a leader leaves behind, and sends new requests to HR once they are gone", async () => {
  const f = await fixture();
  const lead = await f.member("lead", "HR_SUPERVISOR");
  const leadId = await f.employee("E002", { userId: lead.userId });
  await f.world.t.run((ctx) =>
    ctx.db.patch(f.staffId, { supervisorUserId: lead.userId }),
  );
  await f.world.t.run((ctx) =>
    ctx.db.insert("hrRosterAssignments", {
      orgId: f.world.orgA,
      warehouseId: f.world.warehouses.alphaA,
      employeeId: leadId,
      businessDate: "2026-12-23",
      kind: "SHIFT",
      revision: 1,
      createdAt: 0,
      updatedAt: 0,
      updatedByUserId: f.world.userA,
    }),
  );
  const ask = (day: string) =>
    f.call(f.staff.subject, requests.submit, {
      requestId: hrRequestId(),
      details: { kind: "OFFSITE", place: "HOME", from: day, to: day },
      reason: "Waiting for a delivery",
    });
  saved(await ask("2026-12-21"));
  expect(await f.preview("2026-12-21", leadId)).toMatchObject({
    access: { ends: true, stays: 0, until: "2026-12-21" },
    team: { people: [{ id: f.staffId }], more: false },
    answers: { count: 1 },
    shifts: { count: 1 },
    requests: { count: 0 },
  });
  expect(await f.preview("2026-12-23", leadId)).toMatchObject({
    shifts: { count: 0 },
  });

  saved(await f.leave("2026-12-18", { id: leadId }));
  expect(await f.rolesOf(lead.userId)).toEqual([]);
  saved(await ask("2026-12-22"));
  expect(
    (await f.world.t.run((ctx) => ctx.db.query("hrRequests").collect())).at(-1),
  ).toMatchObject({ steps: [{ lane: "HR", approverUserIds: [] }] });
});

it("names roles nothing takes away, and leaves them", async () => {
  const f = await fixture();
  const admin = await f.member("admin", "HR_ADMIN");
  const id = await f.employee("E003", { userId: admin.userId });
  expect(await f.preview(TODAY, id)).toMatchObject({
    access: { ends: false, stays: 1 },
  });
  saved(await f.leave("2026-12-18", { id }));
  expect(await f.rolesOf(admin.userId)).toEqual(["HR_ADMIN"]);
});

it("is only for those who manage people, at the workplaces they look after", async () => {
  const f = await fixture();
  const reader = await f.member("reader");
  await memberChanges(f.world).onlyCodes(reader.userId, ["hr.people.read"]);
  await expect(f.leave(TODAY, { by: reader.subject })).rejects.toThrow(
    "DENIED",
  );
  await expect(
    f.call(reader.subject, leaving.preview, {
      employeeId: f.staffId,
      lastDay: TODAY,
    }),
  ).rejects.toThrow("DENIED");
  const elsewhere = await f.member("elsewhere", "HR_ADMIN");
  await memberChanges(f.world).onlySites(elsewhere.userId, [
    f.world.warehouses.bravoA,
  ]);
  expect(await f.leave(TODAY, { by: elsewhere.subject })).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  expect(
    await f.call(elsewhere.subject, leaving.preview, {
      employeeId: f.staffId,
      lastDay: TODAY,
    }),
  ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  expect(await f.plans()).toEqual([]);
});
