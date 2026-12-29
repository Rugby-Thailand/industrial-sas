/**
 * What lists of people cost at 130 of them: how often a screen has to ask
 * before its page is there, since the database is far away and every request
 * is a trip, and how often one person is read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as members from "../../convex/authorization/members";
import * as reach from "../../convex/authorization/reach";
import type { Id } from "../../convex/_generated/dataModel";
import * as review from "../../convex/hr/review";
import * as timeReports from "../../convex/hr/timeReports";
import * as timeResults from "../../convex/hr/timeResults";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import { measured, settlePage } from "../fixtures/query-read-stats";

const PEOPLE = 130;
/** A Tuesday, 15:00 in Bangkok. */
const NOW = Date.UTC(2026, 9, 20, 8);
const DAY = { from: "2026-10-19", to: "2026-10-19" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

/** Everybody at one site; the second half is in a department of its own. */
async function crowd(role: "HR_ADMIN" | "ORG_ADMIN") {
  const world = await createConvexTenantWorld(
    { "../convex/hr/review.ts": () => import("../../convex/hr/review") },
    { transactionLimits: true },
  );
  const auth = await seedConvexAuthorization(world, { roleA: role });
  const { orgA: orgId } = world;
  const audit = {
    createdAt: 1,
    createdByUserId: world.userA,
    updatedAt: 1,
    updatedByUserId: world.userA,
  };
  const people = await world.t.run(async (ctx) => {
    const departmentId = await ctx.db.insert("hrDepartments", {
      orgId,
      name: "Print",
      nameKey: "print",
      status: "ACTIVE",
      version: 1,
      ...audit,
    });
    const rows: Id<"hrEmployees">[] = [];
    for (let index = 0; index < PEOPLE; index += 1) {
      const code = `P${String(index).padStart(3, "0")}`;
      const userId = await ctx.db.insert("users", {
        clerkUserId: `user_${code}`,
        displayName: `Person ${code}`,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId,
        userId,
        clerkMembershipId: `orgmem_${code}`,
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
      });
      await ctx.db.insert("membershipRoles", {
        orgId,
        membershipId,
        roleId: auth.rolesA.get("HR_EMPLOYEE")!,
        grantedAt: 0,
      });
      rows.push(
        await ctx.db.insert("hrEmployees", {
          orgId,
          warehouseId: world.warehouses.alphaA,
          ...(index < PEOPLE / 2 ? {} : { departmentId }),
          code,
          displayName: `Person ${code}`,
          userId,
          reviewExcludedUserIds: [userId],
          employmentStartDate: "2025-01-01",
          // One of them left, and still holds a role.
          ...(index === 7 ? { employmentEndDate: "2026-10-01" } : {}),
          status: "ACTIVE",
          schedule: {
            workDays: [1, 2, 3, 4, 5],
            startTime: "08:00",
            endTime: "17:00",
            endsNextDay: false,
            breakMinutes: 60,
          },
          version: 1,
          ...audit,
        }),
      );
    }
    return { departmentId, rows };
  });
  return { world, ...people };
}

type Listed = {
  status: string;
  isDone: boolean;
  continueCursor: string;
  scanCursor?: string;
  page: { code?: string; employeeCode?: string; displayName?: string }[];
};
/** How many times a table is asked, by a range or by an id. */
const asked = (
  stats: Awaited<ReturnType<typeof settlePage>>["stats"],
  table: string,
) => (stats.ranges[table] ?? 0) + (stats.gets[table] ?? 0);

describe("time lists", () => {
  it("finds one person in two requests and works out only that person", async () => {
    const { world } = await crowd("HR_ADMIN");
    for (const [fn, args] of [
      [timeResults.board, { ...DAY, search: "P129", pageSize: 20 }],
      [review.queuePage, { ...DAY, search: "P129", pageSize: 20 }],
    ] as const) {
      const { result, requests, stats } = await settlePage<Listed>(
        world,
        fn,
        args,
      );
      expect(result.page.map((row) => row.code ?? row.employeeCode)).toEqual([
        "P129",
      ]);
      expect(requests).toBe(2);
      expect(asked(stats, "hrAttendanceDays")).toBe(1);
    }
  }, 60_000);

  it("skips to a department without working out everybody before it", async () => {
    const { world, departmentId } = await crowd("HR_ADMIN");
    const { result, requests, stats } = await settlePage<Listed>(
      world,
      timeResults.board,
      { ...DAY, departmentId, pageSize: 20 },
    );
    expect(result.page[0]?.code).toBe("P065");
    expect(result.page).toHaveLength(20);
    expect(requests).toBe(1);
    // The 34 of the department among the first 99 by code, and no others.
    expect(asked(stats, "hrAttendanceDays")).toBe(34);
  }, 60_000);

  it("looks at 50 people a request when most are left out, each read once", async () => {
    const { world } = await crowd("HR_ADMIN");
    const { result, requests, stats } = await settlePage<Listed>(
      world,
      timeResults.board,
      { ...DAY, chips: ["LEAVE"], pageSize: 20 },
    );
    expect(result).toMatchObject({ page: [], isDone: true });
    expect(requests).toBe(3);
    // The result and the open decisions come from the same leave.
    expect(asked(stats, "hrLeaveDayClaims")).toBe(PEOPLE - 1);
  }, 60_000);
});

describe("lists that look at fewer people", () => {
  it("never shows an empty page before the last one", async () => {
    const { world } = await crowd("HR_ADMIN");
    // Closed without anybody's days, as for people who moved here since.
    await world.t.run((ctx) =>
      ctx.db.insert("hrPeriods", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        startDate: DAY.from,
        endDate: DAY.to,
        status: "CLOSED",
        draftVersion: 1,
        latestClosedVersion: 1,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    const { result } = await settlePage<Listed>(world, timeResults.board, {
      ...DAY,
      pageSize: 20,
    });
    expect(result).toMatchObject({ page: [], isDone: true });
  }, 60_000);

  it("works out no more than a page of overtime in one request", async () => {
    const { world, departmentId } = await crowd("HR_ADMIN");
    for (const filter of [{}, { departmentId }]) {
      const { requests } = await settlePage<Listed>(
        world,
        timeReports.overtime,
        { ...DAY, ...filter, pageSize: 20 },
      );
      expect(requests).toBe(Math.ceil(PEOPLE / 20));
    }
  }, 60_000);
});

describe("the Access page", () => {
  it("names a member from the membership it already has", async () => {
    const { world } = await crowd("ORG_ADMIN");
    const { result, requests, stats } = await settlePage<Listed>(
      world,
      members.membersPage,
      { search: "Person P12" },
    );
    expect(result.page).toHaveLength(10);
    // The pages of the scan and, in each request, the actor's own.
    expect(asked(stats, "memberships")).toBeLessThanOrEqual(
      requests * 6 + result.page.length,
    );
  }, 60_000);

  it("looks up the account of nobody who still works here", async () => {
    const { world } = await crowd("ORG_ADMIN");
    const { value, stats } = await measured<{
      leavers: { displayName: string }[];
    }>(world, reach.leaversWithRoles, {});
    expect(value.leavers.map((one) => one.displayName)).toEqual([
      "Person P007",
    ]);
    // The actor and the leaver.
    expect(asked(stats, "users")).toBeLessThanOrEqual(4);
    // One membership and one employee record each, not five reads.
    expect(asked(stats, "memberships")).toBeLessThanOrEqual(PEOPLE + 10);
    expect(asked(stats, "hrEmployees")).toBeLessThanOrEqual(PEOPLE + 2);
  }, 60_000);
});
