import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as leave from "../../convex/hr/leave";
import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import {
  call,
  EMPLOYEE,
  fixture,
  result,
  rid,
  submit,
  written,
} from "../fixtures/hr-leave-world";

/**
 * UX-030: a reviewer sees who is in, not yet in, on leave or off today at
 * a site (HR) or among their reports (a supervisor), live and in scope.
 * The fixture employee works Mon-Fri 08:30-17:30 Bangkok time.
 */
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const team = async (world: ConvexTenantWorld) =>
  result(
    await call(world, review.teamToday, {
      warehouseId: world.warehouses.alphaA,
    }),
  );
const clock = (
  world: ConvexTenantWorld,
  fn: typeof self.clockIn | typeof self.clockOut,
  date: string,
) =>
  call(world, fn, { requestId: rid(), expectedBusinessDate: date }, EMPLOYEE);

beforeEach(() => {
  vi.useFakeTimers();
  at("2026-10-12T03:00:00Z");
});
afterEach(() => vi.useRealTimers());

describe("team today", () => {
  it("follows one employee from not in, to working, to done", async () => {
    const { world } = await fixture();
    // 10:00 on a Monday: the 08:30 start has passed.
    expect(await team(world)).toMatchObject({
      ok: true,
      today: "2026-10-12",
      rows: [{ code: "EMP1", status: "NOT_IN", plan: { kind: "SCHEDULED" } }],
    });
    written(await clock(world, self.clockIn, "2026-10-12"));
    const working = await team(world);
    expect(working.rows[0]).toMatchObject({ status: "WORKING" });
    expect(working.rows[0].clockInAt).toEqual(expect.any(Number));
    at("2026-10-12T10:40:00Z");
    written(await clock(world, self.clockOut, "2026-10-12"));
    expect((await team(world)).rows[0]).toMatchObject({ status: "DONE" });
  });

  it("shows not yet, off and an earlier day still clocked in", async () => {
    const { world } = await fixture();
    written(await clock(world, self.clockIn, "2026-10-12"));
    // Tuesday 07:30: before the start, but Monday was never clocked out.
    at("2026-10-13T00:30:00Z");
    expect((await team(world)).rows[0]).toMatchObject({
      status: "OPEN_EARLIER",
      openDate: "2026-10-12",
    });
    at("2026-10-12T03:00:00Z");
    const fresh = await fixture();
    at("2026-10-13T00:30:00Z");
    expect((await team(fresh.world)).rows[0]).toMatchObject({
      status: "NOT_YET",
    });
    at("2026-10-18T03:00:00Z");
    expect((await team(fresh.world)).rows[0]).toMatchObject({
      status: "OFF",
      plan: { kind: "NONWORKING" },
    });
  });

  it("shows approved leave", async () => {
    const { world } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: request,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    at("2026-10-13T03:00:00Z");
    expect((await team(world)).rows[0]).toMatchObject({ status: "ON_LEAVE" });
  });

  it("stays in scope: HR names a site, the reviewer's own row and other sites are excluded", async () => {
    const { world, employeeId } = await fixture();
    expect(result(await call(world, review.teamToday, {}))).toEqual({
      ok: false,
      code: "SITE_REQUIRED",
    });
    expect(
      result(
        await call(world, review.teamToday, {
          warehouseId: world.warehouses.deltaA,
        }),
      ),
    ).toEqual({ ok: false, code: "SITE_UNAVAILABLE" });
    expect(
      (
        await result(
          await call(world, review.teamToday, {
            warehouseId: world.warehouses.bravoA,
          }),
        )
      ).rows,
    ).toEqual([]);
    expect(await call(world, review.teamToday, {}, EMPLOYEE)).toMatchObject({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED" },
    });
    // The reviewer's own employee row never appears.
    await world.t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .filter((q) => q.eq(q.field("clerkUserId"), "user_fixture_a"))
        .unique();
      await ctx.db.patch("hrEmployees", employeeId, { userId: user!._id });
    });
    expect((await team(world)).rows).toEqual([]);
  });

  it("shows a supervisor their reports without naming a site", async () => {
    const { world, membershipA, employeeId } = await fixture();
    await world.t.run(async (ctx) => {
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membershipA),
        )
        .collect();
      for (const grant of grants) await ctx.db.delete(grant._id);
      const supervisor = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "HR_SUPERVISOR"),
        )
        .unique();
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: membershipA,
        roleId: supervisor!._id,
        grantedAt: 0,
      });
    });
    expect(result(await call(world, review.teamToday, {}))).toMatchObject({
      ok: true,
      rows: [{ code: "EMP1", status: "NOT_IN" }],
    });
    // Once the employee reports to someone else, they leave this team.
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, { supervisorUserId: undefined }),
    );
    expect(result(await call(world, review.teamToday, {})).rows).toEqual([]);
  });
});
