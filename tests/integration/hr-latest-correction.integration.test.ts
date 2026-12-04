import { v } from "convex/values";
import { describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { dayCorrections, latestCorrection } from "../../convex/hr/dayDetail";
import * as self from "../../convex/hr/self";
import { storedPlan } from "../../convex/hr/shared";
import { queryWithOrg } from "../../convex/lib/tenantFunctions";
import { HR_PERMISSION } from "../../convex/lib/permissions";
import { addDays, fromLocal } from "../../convex/model/hr/calendar";
import { planFor } from "../../convex/model/hr/schedule";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { meteredCall } from "../fixtures/hr-read-meter";

/**
 * `latestCorrection` must equal `dayCorrections(...).items[0]` (the value
 * Today and History showed) for pending, returned, resubmitted, tied and
 * long histories, while reading at most the newest row plus the pending one.
 */

const ACTOR = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const DATE = "2026-10-01";

const probe = queryWithOrg({
  args: { dayId: v.id("hrAttendanceDays") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrCorrectionRequests" },
  handler: async (ctx, args) => {
    const day = await ctx.tenantDb.getX<Doc<"hrAttendanceDays">>(
      "hrAttendanceDays",
      args.dayId,
    );
    return (await latestCorrection(ctx, day))?._id ?? null;
  },
});
const full = queryWithOrg({
  args: { dayId: v.id("hrAttendanceDays") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrCorrectionRequests" },
  handler: async (ctx, args) => {
    const day = await ctx.tenantDb.getX<Doc<"hrAttendanceDays">>(
      "hrAttendanceDays",
      args.dayId,
    );
    return (await dayCorrections(ctx, day)).items[0]?._id ?? null;
  },
});

async function fixture() {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, {
    roleA: "HR_EMPLOYEE",
    roleB: "HR_EMPLOYEE",
  });
  const employeeId = await world.t.run((ctx) =>
    ctx.db.insert("hrEmployees", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      code: "OWN",
      displayName: "Own",
      userId: world.userA,
      employmentStartDate: "2024-01-01",
      status: "ACTIVE",
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    }),
  );
  return { world, employeeId };
}

type Seed = {
  readonly status: "PENDING" | "CERTIFIED" | "RETURNED";
  readonly submittedAt: number;
};

async function day(
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
  seeds: readonly Seed[],
  pendingIndex?: number,
  date = DATE,
  otherTenant = false,
) {
  const orgId = otherTenant ? world.orgB : world.orgA;
  const warehouseId = otherTenant
    ? world.warehouses.alphaB
    : world.warehouses.alphaA;
  return world.t.run(async (ctx) => {
    const dayId = await ctx.db.insert("hrAttendanceDays", {
      orgId,
      warehouseId,
      employeeId,
      businessDate: date,
      plan: storedPlan(
        planFor({
          date,
          schedule: undefined,
          holidayName: undefined,
          offsetMinutes: 420,
        }),
      ),
      open: false,
      revision: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    const ids: Id<"hrCorrectionRequests">[] = [];
    for (const seed of seeds)
      ids.push(
        await ctx.db.insert("hrCorrectionRequests", {
          orgId,
          warehouseId,
          employeeId,
          dayId,
          businessDate: date,
          status: seed.status,
          proposedStartAt: fromLocal(date, 510, 420),
          proposedEndAt: fromLocal(date, 1050, 420),
          reason: "Missing punch",
          baseRevision: 0,
          version: 1,
          submittedByUserId: world.userA,
          submittedAt: seed.submittedAt,
          history: [{ action: "SUBMITTED", actorUserId: world.userA, at: 1 }],
        }),
      );
    if (pendingIndex !== undefined)
      await ctx.db.patch("hrAttendanceDays", dayId, {
        pendingCorrectionId: ids[pendingIndex]!,
      });
    return { dayId, ids };
  });
}

async function compare(
  world: ConvexTenantWorld,
  dayId: Id<"hrAttendanceDays">,
) {
  const fast = await meteredCall<{ ok: true; value: string | null }>(
    world,
    probe,
    { dayId },
    ACTOR,
  );
  const old = await meteredCall<{ ok: true; value: string | null }>(
    world,
    full,
    { dayId },
    ACTOR,
  );
  expect(fast.outcome.value).toBe(old.outcome.value);
  return { latest: fast.outcome.value, fast: fast.meter, old: old.meter };
}

describe("latest correction of a day", () => {
  it("is null for a day without requests", async () => {
    const { world, employeeId } = await fixture();
    const { dayId } = await day(world, employeeId, []);
    expect((await compare(world, dayId)).latest).toBeNull();
  });

  it("matches the full helper over pending, returned and decided requests", async () => {
    const { world, employeeId } = await fixture();
    // A pending request submitted after earlier decided/returned ones.
    const a = await day(
      world,
      employeeId,
      [
        { status: "RETURNED", submittedAt: 10 },
        { status: "CERTIFIED", submittedAt: 20 },
        { status: "PENDING", submittedAt: 30 },
      ],
      2,
    );
    expect((await compare(world, a.dayId)).latest).toBe(a.ids[2]);
    // Only returned/decided requests: the newest submission.
    const b = await day(world, employeeId, [
      { status: "RETURNED", submittedAt: 10 },
      { status: "CERTIFIED", submittedAt: 40 },
      { status: "RETURNED", submittedAt: 30 },
    ]);
    expect((await compare(world, b.dayId)).latest).toBe(b.ids[1]);
  });

  it("reads one correction for a long history instead of twenty-one", async () => {
    const { world, employeeId } = await fixture();
    const seeds: Seed[] = Array.from({ length: 30 }, (_, index) => ({
      status: "RETURNED" as const,
      submittedAt: 100 + index,
    }));
    seeds.push({ status: "PENDING", submittedAt: 1_000 });
    const { dayId, ids } = await day(world, employeeId, seeds, 30);
    const { latest, fast, old } = await compare(world, dayId);
    expect(latest).toBe(ids[30]);
    expect(fast.docs.hrCorrectionRequests).toBe(1);
    expect(old.docs.hrCorrectionRequests).toBe(21);
  });

  it("follows the pending request when its index entry is stale or tied", async () => {
    const { world, employeeId } = await fixture();
    // A pending request outside the newest 20 (an older submittedAt, e.g.
    // imported data) sorts after newer ones, exactly as before.
    const seeds: Seed[] = [{ status: "PENDING", submittedAt: 5 }];
    for (let index = 0; index < 25; index += 1)
      seeds.push({ status: "RETURNED", submittedAt: 100 + index });
    const stale = await day(world, employeeId, seeds, 0);
    const result = await compare(world, stale.dayId);
    expect(result.latest).toBe(stale.ids[1 + 24]);
    // Equal submittedAt: the rare tie defers to the full helper's ordering.
    const tied = await day(
      world,
      employeeId,
      [
        { status: "RETURNED", submittedAt: 50 },
        { status: "PENDING", submittedAt: 50 },
        { status: "RETURNED", submittedAt: 50 },
      ],
      0,
    );
    await compare(world, tied.dayId);
  });
});

describe("personal correction windows", () => {
  it.each(["empty", "sparse", "dense"] as const)(
    "preserves History and Today on a %s month with scoped noise",
    async (kind) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(fromLocal(DATE, 18 * 60, 420));
      try {
        const { world, employeeId } = await fixture();
        const otherEmployeeId = await world.t.run(async (ctx) => {
          const {
            _id,
            _creationTime,
            userId: _userId,
            ...employee
          } = (await ctx.db.get(employeeId))!;
          return ctx.db.insert("hrEmployees", { ...employee, code: "OTHER" });
        });
        const expected = [];
        for (let back = 0; back < 31; back += 1) {
          const date = addDays(DATE, -back);
          if (kind === "sparse" && back === 1) continue;
          const count =
            kind === "dense"
              ? 25
              : kind === "sparse" && (back === 2 || back === 12 || back === 30)
                ? 1
                : 0;
          const seeds = Array.from({ length: count }, (_, index) => ({
            status:
              index === count - 1
                ? ("PENDING" as const)
                : ("RETURNED" as const),
            submittedAt: 100 + index,
          }));
          const { ids } = await day(
            world,
            employeeId,
            seeds,
            count ? count - 1 : undefined,
            date,
          );
          if (count)
            expected.push({
              businessDate: date,
              id: ids[count - 1],
              status: "PENDING",
              submittedAt: 99 + count,
            });
          if (back < 14) {
            await day(
              world,
              otherEmployeeId,
              seeds.length ? seeds : [{ status: "RETURNED", submittedAt: 9 }],
              undefined,
              date,
            );
            // The employee prefix alone cannot exclude this tenant's index rows.
            await day(
              world,
              employeeId,
              [{ status: "RETURNED", submittedAt: 9 }],
              undefined,
              date,
              true,
            );
          }
        }
        const history = await meteredCall<{
          ok: true;
          value: {
            rows: {
              businessDate: string;
              correction?: { id: string; status: string };
            }[];
          };
        }>(world, self.history, { from: addDays(DATE, -30), to: DATE }, ACTOR);
        const today = await meteredCall<{
          ok: true;
          value: { corrections: unknown[] };
        }>(world, self.today, {}, ACTOR);
        expect(
          history.outcome.value.rows.map((row) => row.businessDate),
        ).toEqual(
          Array.from({ length: 31 }, (_, back) => addDays(DATE, -back)),
        );
        expect(
          history.outcome.value.rows.flatMap((row) =>
            row.correction
              ? [{ businessDate: row.businessDate, ...row.correction }]
              : [],
          ),
        ).toEqual(
          expected.map(({ businessDate, id, status }) => ({
            businessDate,
            id,
            status,
          })),
        );
        expect(today.outcome.value.corrections).toEqual(
          expected
            .filter((row) => row.businessDate >= addDays(DATE, -13))
            .slice(0, 5),
        );
        const cost = (meter: typeof history.meter) => [
          meter.ranges.hrCorrectionRequests ?? 0,
          meter.docs.hrCorrectionRequests ?? 0,
        ];
        expect(cost(history.meter)).toEqual(
          {
            empty: [1, 0],
            sparse: [3, 3],
            dense: [31, 31],
          }[kind],
        );
        expect(cost(today.meter)).toEqual(
          {
            empty: [1, 0],
            sparse: [3, 2],
            dense: [5, 5],
          }[kind],
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it("matches day detail at the tie cap and follows historical pointers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fromLocal(DATE, 18 * 60, 420));
    try {
      const { world, employeeId } = await fixture();
      const tied = Array.from({ length: 22 }, () => ({
        status: "RETURNED" as const,
        submittedAt: 50,
      }));
      const outside = await day(world, employeeId, tied, 1, DATE);
      const within = await day(world, employeeId, tied, 2, addDays(DATE, -1));
      const unpointed = await day(
        world,
        employeeId,
        tied,
        undefined,
        addDays(DATE, -2),
      );
      const historicalDate = addDays(DATE, -3);
      const historical = await day(
        world,
        employeeId,
        [{ status: "PENDING", submittedAt: 70 }],
        undefined,
        historicalDate,
      );
      const replacement = await day(
        world,
        employeeId,
        [],
        undefined,
        historicalDate,
      );
      const wrongDayDate = addDays(DATE, -4);
      const actual = await day(
        world,
        employeeId,
        [{ status: "CERTIFIED", submittedAt: 80 }],
        undefined,
        wrongDayDate,
      );
      const detached = await day(
        world,
        employeeId,
        [{ status: "RETURNED", submittedAt: 90 }],
        undefined,
        wrongDayDate,
      );
      const missing = await day(
        world,
        employeeId,
        [{ status: "CERTIFIED", submittedAt: 99 }],
        undefined,
        addDays(DATE, -5),
      );
      const older = await day(
        world,
        employeeId,
        [{ status: "CERTIFIED", submittedAt: 100 }],
        undefined,
        addDays(DATE, -6),
      );
      await world.t.run(async (ctx) => {
        await ctx.db.delete(historical.dayId);
        await ctx.db.delete(detached.dayId);
        await ctx.db.delete(missing.dayId);
        await ctx.db.patch(replacement.dayId, {
          pendingCorrectionId: historical.ids[0],
        });
      });
      const selected = [];
      for (const { dayId } of [
        outside,
        within,
        unpointed,
        replacement,
        actual,
        older,
      ])
        selected.push((await compare(world, dayId)).latest);
      expect(selected).toEqual([
        outside.ids[1],
        within.ids.at(-1),
        unpointed.ids.at(-1),
        historical.ids[0],
        actual.ids[0],
        older.ids[0],
      ]);
      const { outcome: history } = await meteredCall<{
        value: { rows: { correction?: { id: string } }[] };
      }>(world, self.history, { from: addDays(DATE, -6), to: DATE }, ACTOR);
      expect(history.value.rows.map((row) => row.correction?.id)).toEqual([
        ...selected.slice(0, 5),
        undefined,
        selected[5],
      ]);
      const { outcome: today } = await meteredCall<{
        value: { corrections: { id: string }[] };
      }>(world, self.today, {}, ACTOR);
      expect(today.value.corrections.map((row) => row.id)).toEqual(
        selected.slice(0, 5),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
