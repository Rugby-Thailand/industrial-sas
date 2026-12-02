import { parse } from "csv-parse/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import {
  CORRECTION_REASON,
  MONTH_TOTALS_120,
  PROFILES,
  dateOf,
  expectedCsv,
  expectedDay,
  instant,
} from "../fixtures/hr-period-expected";

const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
let sequence = 0;
const rid = () => `realistic-close-${++sequence}`;
const csvRecords = (content: string): string[][] =>
  parse(content, { bom: true });
// Public functions return the common authorization envelope around their answer.
function answer(result: any) {
  expect(result.ok, JSON.stringify(result).slice(0, 400)).toBe(true);
  return result.value;
}
function written(result: any) {
  const value = answer(result);
  expect(value.written, JSON.stringify(value).slice(0, 400)).toBe(true);
  return value;
}

async function fixture(
  employees: number,
  employment?: { employee: number; startDay: number; endDay: number },
) {
  const world = await createConvexTenantWorld(
    {
      "../convex/hr/periods.ts": () => import("../../convex/hr/periods"),
      "../convex/hr/periodClose.ts": () =>
        import("../../convex/hr/periodClose"),
      "../convex/hr/selfPeriods.ts": () =>
        import("../../convex/hr/selfPeriods"),
      "../convex/hr/setup.ts": () => import("../../convex/hr/setup"),
      "../convex/hr/self.ts": () => import("../../convex/hr/self"),
    },
    { transactionLimits: true },
  );
  const auth = await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
  await world.t.run(async (ctx) => {
    await ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" });
    await ctx.db.insert("hrHolidays", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      date: "2026-10-13",
      name: "วันหยุด",
      createdAt: 1,
      createdByUserId: world.userA,
    });
  });
  const employeeIds: Id<"hrEmployees">[] = [];
  // Seed one employee per transaction, keeping the fixture below write limits.
  for (let index = 0; index < employees; index += 1) {
    const id = await world.t.run(async (ctx) => {
      const profile = index % 6;
      const night = profile === 2;
      const interval = employment?.employee === index ? employment : undefined;
      const employeeId = await ctx.db.insert("hrEmployees", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        code: `E${String(index).padStart(4, "0")}`,
        displayName: PROFILES[profile]!.name,
        ...(index === 3 ? { userId: world.userA } : {}),
        employmentStartDate: interval
          ? dateOf(interval.startDay)
          : "2020-01-01",
        ...(interval ? { employmentEndDate: dateOf(interval.endDay) } : {}),
        status: interval ? "INACTIVE" : "ACTIVE",
        version: 1,
        schedule: {
          workDays: [1, 2, 3, 4, 5],
          startTime: night ? "22:00" : "08:30",
          endTime: night ? "06:00" : "17:30",
          endsNextDay: night,
          breakMinutes: night ? 30 : 60,
        },
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      for (
        let day = interval?.startDay ?? 1;
        day <= (interval?.endDay ?? 31);
        day += 1
      ) {
        const weekday = new Date(`${dateOf(day)}T12:00:00Z`).getUTCDay();
        if (weekday === 0 || weekday === 6 || day === 13) continue;
        const start = instant(day, night ? "22:00" : "08:30");
        const end = night
          ? instant(day, "06:00") + 86400000
          : instant(day, "17:30");
        await ctx.db.insert("hrAttendanceDays", {
          orgId: world.orgA,
          warehouseId: world.warehouses.alphaA,
          employeeId,
          businessDate: dateOf(day),
          open: false,
          revision: 1,
          createdAt: 1,
          updatedAt: 1,
          plan: {
            kind: "SCHEDULED",
            startAt: start,
            endAt: end,
            startTime: night ? "22:00" : "08:30",
            endTime: night ? "06:00" : "17:30",
            endsNextDay: night,
            breakMinutes: night ? 30 : 60,
          },
          ...(profile < 4
            ? {
                clockInAt: profile === 1 ? instant(day, "08:15") : start,
                clockOutAt: profile === 1 ? instant(day, "17:45") : end,
              }
            : {}),
          ...(profile >= 3
            ? {
                certification: {
                  disposition:
                    profile === 3
                      ? "WORKED"
                      : profile === 4
                        ? "ABSENT"
                        : "LEAVE",
                  ...(profile === 3
                    ? { startAt: instant(day, "09:00"), endAt: end }
                    : {}),
                  revision: 1,
                  reason: CORRECTION_REASON,
                  decidedAt: 1,
                  decidedByUserId: world.userA,
                },
              }
            : {}),
        });
      }
      return employeeId;
    });
    employeeIds.push(id);
  }
  const client = world.t.withIdentity(ADMIN);
  const created = written(
    await client.mutation(api.hr.periods.create, {
      requestId: rid(),
      warehouseId: world.warehouses.alphaA,
      startDate: "2026-10-01",
      endDate: "2026-10-31",
    }),
  );
  return {
    world,
    client,
    employeeIds,
    periodId: created.documentId as Id<"hrPeriods">,
  };
}

async function publish(
  world: ConvexTenantWorld,
  periodId: Id<"hrPeriods">,
  fingerprint?: string,
  duringClose?: () => Promise<void>,
) {
  const client = world.t.withIdentity(ADMIN);
  const begun = written(
    await client.mutation(api.hr.periodClose.begin, {
      requestId: rid(),
      periodId,
      ...(fingerprint === undefined
        ? {}
        : { expectedFingerprint: fingerprint }),
    }),
  );
  await duringClose?.();
  for (let step = 0; step < 12; step += 1) {
    const { view } = answer(
      await client.query(api.hr.periods.preview, { periodId, clockFree: true }),
    );
    if (view.kind === "CLOSED")
      return begun.documentId as Id<"hrPeriodVersions">;
    expect(view.kind).toBe("CLOSING");
    if (view.state === "READY") {
      written(
        await client.mutation(api.hr.periodClose.publish, {
          requestId: rid(),
          periodId,
          versionId: view.versionId,
          expectedFingerprint: view.fingerprint,
        }),
      );
      return view.versionId as Id<"hrPeriodVersions">;
    }
    written(
      await client.mutation(api.hr.periodClose.advance, {
        requestId: rid(),
        periodId,
        versionId: view.versionId,
        step: view.step,
      }),
    );
  }
  throw new Error("Period build did not finish");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-03T00:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("realistic attendance period close", () => {
  it("discards an empty revision while preserving the published nonworking day and its export", async () => {
    const { world, client, periodId, employeeIds } = await fixture(1, {
      employee: 0,
      startDay: 3,
      endDay: 3,
    });
    const versionId = await publish(world, periodId);
    const exportClosed = async () =>
      written(
        await client.mutation(api.hr.periods.exportCsv, {
          versionId,
          requestId: rid(),
        }),
      ).content;
    const original = await exportClosed();
    const revisionKey = rid();
    written(
      await client.mutation(api.hr.periods.startRevision, {
        periodId,
        requestId: revisionKey,
        reason: "Review employment dates",
      }),
    );
    written(
      await client.mutation(api.hr.setup.saveEmployee, {
        requestId: rid(),
        employeeId: employeeIds[0]!,
        expectedVersion: 1,
        warehouseId: world.warehouses.alphaA,
        code: "E0000",
        displayName: PROFILES[0]!.name,
        status: "INACTIVE",
        employmentStartDate: "2026-11-01",
        employmentEndDate: "2026-11-01",
        schedule: {
          workDays: [1, 2, 3, 4, 5],
          startTime: "08:30",
          endTime: "17:30",
          endsNextDay: false,
          breakMinutes: 60,
        },
      }),
    );
    const read = async () =>
      answer(
        await client.query(api.hr.periods.preview, {
          periodId,
          clockFree: true,
        }),
      );
    expect((await read()).view.blocker).toBe("PERIOD_EMPTY");
    // A leave approval cancelled before this day retains a history row but
    // no longer captures attendance. Preview and discard must agree.
    await world.t.run(({ db }) =>
      db.insert("hrAttendanceDays", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        employeeId: employeeIds[0]!,
        businessDate: "2026-10-03",
        plan: { kind: "NONWORKING", reason: "UNSCHEDULED", breakMinutes: 0 },
        open: false,
        revision: 2,
        createdAt: 1,
        updatedAt: 2,
        certificationHistory: [
          {
            disposition: "LEAVE",
            reason: "Approved before withdrawal",
            decidedByUserId: world.userA,
            decidedAt: 1,
          },
        ],
      }),
    );
    expect((await read()).view.blocker).toBe("PERIOD_EMPTY");

    const command = { periodId, revisionKey, requestId: rid() };
    written(await client.mutation(api.hr.periods.discardRevision, command));
    expect(
      written(await client.mutation(api.hr.periods.discardRevision, command))
        .replayed,
    ).toBe(true);
    expect((await read()).view).toMatchObject({ kind: "CLOSED", version: 1 });
    expect(await exportClosed()).toBe(original);
  });
  it.each(["historical close", "later employment edit"])(
    "keeps a revision open when %s leaves recorded attendance outside employment",
    async (scenario) => {
      const { world, client, periodId, employeeIds } = await fixture(1);
      const versionId = await publish(world, periodId);
      const revisionKey = rid();
      written(
        await client.mutation(api.hr.periods.startRevision, {
          periodId,
          requestId: revisionKey,
          reason: "Review historical attendance",
        }),
      );
      // Historical data can predate the employment edit guard. The attendance
      // itself has not changed since publication in either case.
      await world.t.run(async ({ db }) => {
        if (scenario === "historical close") {
          await db.patch(versionId, { employmentCoverageAsOf: undefined });
        }
        await db.patch(employeeIds[0]!, {
          employmentStartDate: "2026-11-01",
          updatedAt: scenario === "historical close" ? 1 : Date.now(),
        });
      });
      const read = async () =>
        answer(await client.query(api.hr.periods.preview, { periodId }));
      expect((await read()).view.blocker).toBe(
        "EMPLOYMENT_EXCLUDES_ATTENDANCE",
      );
      expect(
        answer(
          await client.mutation(api.hr.periods.discardRevision, {
            periodId,
            revisionKey,
            requestId: rid(),
          }),
        ),
      ).toMatchObject({
        written: false,
        error: { code: "EMPLOYMENT_EXCLUDES_ATTENDANCE" },
      });
      expect((await read()).period.status).toBe("DRAFT");
      expect((await world.t.run(({ db }) => db.get(versionId)))?.version).toBe(
        1,
      );
    },
  );
  it("checks sparse legacy attendance even when the historical site roster exceeds the discard scan", async () => {
    const { world, client, periodId, employeeIds } = await fixture(1);
    const versionId = await publish(world, periodId);
    const revisionKey = rid();
    written(
      await client.mutation(api.hr.periods.startRevision, {
        requestId: revisionKey,
        periodId,
        reason: "Verify the original roster",
      }),
    );
    await world.t.run(async ({ db }) => {
      await db.patch(versionId, { employmentCoverageAsOf: undefined });
      const first = (await db.get(employeeIds[0]!))!;
      for (let i = 0; i < 500; i++) {
        await db.insert("hrEmployees", {
          orgId: world.orgA,
          warehouseId: first.warehouseId,
          code: `FORMER-${i}`,
          displayName: "Former employee",
          employmentStartDate: "2018-01-01",
          employmentEndDate: "2019-01-01",
          status: "INACTIVE",
          version: 1,
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        });
      }
      await db.patch(first._id, { employmentStartDate: "2026-11-01" });
    });
    const discard = () =>
      client.mutation(api.hr.periods.discardRevision, {
        requestId: rid(),
        revisionKey,
        periodId,
      });
    expect(answer(await discard())).toMatchObject({
      written: false,
      error: { code: "EMPLOYMENT_EXCLUDES_ATTENDANCE" },
    });
    await world.t.run(({ db }) =>
      db.patch(employeeIds[0]!, { employmentStartDate: "2020-01-01" }),
    );
    written(await discard());
  });
  it("freezes 120 scheduled employees for 31 days with exact totals, employee history and every CSV byte", async () => {
    const { world, client, periodId } = await fixture(120);
    const versionId = await publish(world, periodId);
    const closed = answer(
      await client.query(api.hr.periods.preview, { periodId, clockFree: true }),
    );
    expect(closed.view).toMatchObject({
      kind: "CLOSED",
      rowsPaged: true,
      totals: MONTH_TOTALS_120,
    });

    let cursor: string | undefined;
    let content = "";
    const partSizes: number[] = [];
    const exportedEmployees = new Set<string>();
    for (let partIndex = 0; partIndex < 4; partIndex += 1) {
      const part = written(
        await client.mutation(api.hr.periods.exportCsv, {
          requestId: rid(),
          versionId,
          ...(cursor ? { cursor } : {}),
        }),
      );
      partSizes.push(part.rowCount);
      const partRecords = csvRecords(part.content).slice(
        partIndex === 0 ? 1 : 0,
      );
      expect(partRecords).toHaveLength(part.rowCount);
      const employeesInPart = new Set(partRecords.map((row) => row[3]!));
      for (const employee of employeesInPart) {
        expect(exportedEmployees.has(employee)).toBe(false);
        exportedEmployees.add(employee);
      }
      content += part.content;
      if (part.isDone) break;
      cursor = part.continueCursor;
    }
    // Parts stay bounded and contain whole employees, without requiring a
    // particular internal read slice size or perfectly packed parts.
    expect(partSizes).toHaveLength(2);
    expect(partSizes.reduce((sum, count) => sum + count, 0)).toBe(3720);
    for (const count of partSizes) {
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(2000);
      expect(count % 31).toBe(0);
    }
    const expectedRecords = csvRecords(expectedCsv(periodId, 120));
    const records = csvRecords(content);
    expect(records).toHaveLength(expectedRecords.length);
    expect(content.match(/\uFEFF/g)).toHaveLength(1);
    expect(records.filter((row) => row[0] === "period_id")).toHaveLength(1);
    expect(
      new Set(records.slice(1).map((row) => `${row[3]}:${row[5]}`)).size,
    ).toBe(3720);
    // A real CSV parser preserves quoted CRLF; compare each cell and the bytes.
    records.forEach((record, index) =>
      expect(record).toEqual(expectedRecords[index]),
    );
    expect(content === expectedCsv(periodId, 120)).toBe(true);
    const own = answer(
      await client.query(api.hr.selfPeriods.detail, { versionId }),
    );
    expect(own.summary).toEqual({
      days: 31,
      workedMinutes: 9450,
      outsideShiftMinutes: 0,
      leaveDays: 0,
      absentDays: 0,
      nonworkingDays: 10,
    });
    expect(own.employee).toEqual({ code: "E0003", name: PROFILES[3]!.name });
    expect(own.rows).toHaveLength(31);
    for (let day = 1; day <= 31; day += 1) {
      const expected = expectedDay(3, day);
      expect(own.rows[day - 1]).toMatchObject({
        date: expected.businessDate,
        workedMinutes: expected.workedMinutes,
        disposition: expected.disposition,
      });
      expect(own.rows[day - 1].effectiveStart).toBe(expected.actualStartAt);
      expect(own.rows[day - 1].effectiveEnd).toBe(expected.actualEndAt);
      expect(own.rows[day - 1].originalStart).toBe(expected.plannedStart);
      expect(own.rows[day - 1].originalEnd).toBe(expected.plannedEnd);
      expect(own.rows[day - 1].correctionReason).toBe(
        expected.correctionReason,
      );
    }
  }, 30000);

  it.each([25, 26, 50, 51])(
    "preserves all scheduled rows at the %i-employee build and preview boundary",
    async (employees) => {
      const { world, client, periodId } = await fixture(employees);
      const { view } = answer(
        await client.query(api.hr.periods.preview, {
          periodId,
          clockFree: true,
        }),
      );
      expect(view.kind).toBe(employees <= 50 ? "DRAFT" : "PAGED");
      const versionId = await publish(
        world,
        periodId,
        employees <= 50 ? view.fingerprint : undefined,
      );
      const csv = written(
        await client.mutation(api.hr.periods.exportCsv, {
          requestId: rid(),
          versionId,
        }),
      );
      expect(csv.isDone).toBe(true);
      expect(csv.rowCount).toBe(employees * 31);
      expect(csv.content === expectedCsv(periodId, employees)).toBe(true);
      const expected = csvRecords(expectedCsv(periodId, employees));
      const actual = csvRecords(csv.content);
      expect(actual).toHaveLength(expected.length);
      actual.forEach((record, index) =>
        expect(record).toEqual(expected[index]),
      );
    },
  );

  it("publishes a revised scheduled roster without rewriting the first version or its employee history", async () => {
    const { world, client, periodId, employeeIds } = await fixture(51);
    const first = await publish(world, periodId);
    const original = written(
      await client.mutation(api.hr.periods.exportCsv, {
        requestId: rid(),
        versionId: first,
      }),
    );
    written(
      await client.mutation(api.hr.periods.startRevision, {
        requestId: rid(),
        periodId,
        reason: "Correct employee display name",
      }),
    );
    written(
      await client.mutation(api.hr.setup.saveEmployee, {
        requestId: rid(),
        employeeId: employeeIds[3]!,
        expectedVersion: 1,
        warehouseId: world.warehouses.alphaA,
        code: "E0003",
        displayName: "Corrected revised",
        userId: world.userA,
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        schedule: {
          workDays: [1, 2, 3, 4, 5],
          startTime: "08:30",
          endTime: "17:30",
          endsNextDay: false,
          breakMinutes: 60,
        },
      }),
    );
    const correction = () =>
      client.mutation(api.hr.self.submitCorrection, {
        requestId: rid(),
        businessDate: "2026-10-08",
        end: { minute: 1080, nextDay: false },
        reason: "Left later after review",
      });
    const second = await publish(world, periodId, undefined, async () => {
      const preview = answer(
        await client.query(api.hr.periods.preview, {
          periodId,
          clockFree: true,
        }),
      );
      expect(preview.period.status).toBe("CLOSING");
      expect(await correction()).toMatchObject({
        ok: true,
        value: {
          written: false,
          error: { code: "HR_PERIOD_CLOSING" },
        },
      });
    });
    expect(await correction()).toMatchObject({
      ok: true,
      value: {
        written: false,
        error: { code: "HR_PERIOD_CLOSED" },
      },
    });
    expect(second).not.toBe(first);
    const revised = written(
      await client.mutation(api.hr.periods.exportCsv, {
        requestId: rid(),
        versionId: second,
      }),
    );
    const expectedContent = expectedCsv(periodId, 51)
      .replaceAll(",1,ALPHA,", ",2,ALPHA,")
      .replaceAll(",E0003,Corrected,", ",E0003,Corrected revised,");
    expect(revised.content === expectedContent).toBe(true);
    const expected = csvRecords(expectedContent);
    const records = csvRecords(revised.content);
    expect(records).toHaveLength(expected.length);
    records.forEach((record, index) => expect(record).toEqual(expected[index]));
    const firstAgain = written(
      await client.mutation(api.hr.periods.exportCsv, {
        requestId: rid(),
        versionId: first,
      }),
    );
    expect(firstAgain.content === original.content).toBe(true);
    const oldHistory = answer(
      await client.query(api.hr.selfPeriods.detail, { versionId: first }),
    );
    const newHistory = answer(
      await client.query(api.hr.selfPeriods.detail, { versionId: second }),
    );
    expect(oldHistory.employee.name).toBe("Corrected");
    expect(newHistory.employee.name).toBe("Corrected revised");
    expect(newHistory.summary).toEqual(oldHistory.summary);
    expect(newHistory.rows).toEqual(oldHistory.rows);
  });

  it("includes only employed dates and scans past former staff between active roster pages", async () => {
    const employment = { employee: 0, startDay: 15, endDay: 20 };
    const { world, client, periodId } = await fixture(51, employment);
    await world.t.run(async (ctx) => {
      for (let index = 0; index < 120; index += 1) {
        await ctx.db.insert("hrEmployees", {
          orgId: world.orgA,
          warehouseId: world.warehouses.alphaA,
          code: `E0000-F${String(index).padStart(3, "0")}`,
          displayName: "Former employee",
          employmentStartDate: "2020-01-01",
          employmentEndDate: "2021-01-01",
          status: "INACTIVE",
          version: 1,
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        });
      }
    });
    const versionId = await publish(world, periodId);
    const csv = written(
      await client.mutation(api.hr.periods.exportCsv, {
        requestId: rid(),
        versionId,
      }),
    );
    expect(csv.isDone).toBe(true);
    expect(csv.rowCount).toBe(1556); // 50 full months plus six employed dates.
    expect(csv.content === expectedCsv(periodId, 51, employment)).toBe(true);
    const expected = csvRecords(expectedCsv(periodId, 51)).filter((record) => {
      if (record[3] !== "E0000") return true;
      return [15, 16, 17, 18, 19, 20].some((day) => record[5] === dateOf(day));
    });
    const records = csvRecords(csv.content);
    expect(records).toHaveLength(expected.length);
    records.forEach((record, index) => expect(record).toEqual(expected[index]));
  });
});
