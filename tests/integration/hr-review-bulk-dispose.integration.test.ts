import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import type { Id } from "../../convex/_generated/dataModel";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import {
  call,
  EMPLOYEE,
  fixture,
  result,
  rid,
  written,
} from "../fixtures/hr-leave-world";

/**
 * UX-031: several days without any attendance record are certified absent
 * (or non-working) at once with one shared reason. Other issue types, stale
 * revisions and pending requests refuse the whole batch without writing.
 */
const WEEK = [
  "2026-10-05",
  "2026-10-06",
  "2026-10-07",
  "2026-10-08",
  "2026-10-09",
] as const;
const day = (employeeId: Id<"hrEmployees">, businessDate: string) => ({
  employeeId,
  businessDate,
  expectedRevision: 0,
});
const daysOf = (world: ConvexTenantWorld, employeeId: Id<"hrEmployees">) =>
  world.t.run((ctx) =>
    ctx.db
      .query("hrAttendanceDays")
      .withIndex("by_orgId_employeeId_businessDate", (q) =>
        q.eq("orgId", world.orgA).eq("employeeId", employeeId),
      )
      .collect(),
  );
const refused = (outcome: { ok: boolean; value?: any }, code: string) =>
  expect(result(outcome)).toMatchObject({ written: false, error: { code } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("bulk disposition of missing-record days", () => {
  it("certifies five missing days absent with the shared reason, once", async () => {
    const { world, employeeId } = await fixture();
    const args = {
      requestId: rid(),
      disposition: "ABSENT" as const,
      reason: "No show, confirmed with the site lead",
      days: WEEK.map((date) => day(employeeId, date)),
    };
    expect(written(await call(world, review.disposeDays, args))).toMatchObject({
      written: true,
      replayed: false,
      count: 5,
    });
    const rows = await daysOf(world, employeeId);
    expect(rows.map((row) => row.businessDate).sort()).toEqual([...WEEK]);
    for (const row of rows)
      expect(row).toMatchObject({
        revision: 1,
        open: false,
        certification: {
          disposition: "ABSENT",
          reason: "No show, confirmed with the site lead",
          revision: 1,
        },
      });
    // The same command replays without another write.
    expect(written(await call(world, review.disposeDays, args))).toMatchObject({
      replayed: true,
    });
    expect(
      (await daysOf(world, employeeId)).every((row) => row.revision === 1),
    ).toBe(true);
    // A new command from a stale screen is refused, not re-certified.
    refused(
      await call(world, review.disposeDays, { ...args, requestId: rid() }),
      "DECISION_STALE",
    );
    // The queue no longer lists them as open.
    const page = result(
      await call(world, review.queuePage, {
        from: "2026-10-05",
        to: "2026-10-09",
        tab: "OPEN",
      }),
    );
    expect(page.page).toEqual([]);
  });

  it("refuses the whole batch for a day of another issue and writes nothing", async () => {
    const { world, employeeId } = await fixture();
    // A pending correction on one of the days.
    written(
      await call(
        world,
        self.submitCorrection,
        {
          requestId: rid(),
          businessDate: "2026-10-07",
          start: { minute: 510, nextDay: false },
          end: { minute: 1050, nextDay: false },
          reason: "Forgot to clock in and out",
        },
        EMPLOYEE,
      ),
    );
    const before = await daysOf(world, employeeId);
    refused(
      await call(world, review.disposeDays, {
        requestId: rid(),
        disposition: "NONWORKING",
        reason: "Site closed for the week",
        days: WEEK.map((date) => day(employeeId, date)),
      }),
      "DAY_HAS_PENDING_CORRECTION",
    );
    // The refusal names the day, read at its current revision.
    const pendingDay = (await daysOf(world, employeeId)).find(
      (row) => row.businessDate === "2026-10-07",
    )!;
    const outcome = result(
      await call(world, review.disposeDays, {
        requestId: rid(),
        disposition: "NONWORKING",
        reason: "Site closed for the week",
        days: [
          day(employeeId, "2026-10-06"),
          {
            employeeId,
            businessDate: "2026-10-07",
            expectedRevision: pendingDay.revision,
          },
        ],
      }),
    );
    expect(outcome).toMatchObject({
      written: false,
      error: { code: "DAY_HAS_PENDING_CORRECTION", field: "days.1" },
    });
    // A weekend day is not a missing-record exception.
    refused(
      await call(world, review.disposeDays, {
        requestId: rid(),
        disposition: "ABSENT",
        reason: "No show, confirmed with the site lead",
        days: [day(employeeId, "2026-10-06"), day(employeeId, "2026-10-10")],
      }),
      "DAY_NOT_MISSING_RECORD",
    );
    expect(await daysOf(world, employeeId)).toEqual(before);
  });

  it("validates its bounds, reason and duplicates before reading days", async () => {
    const { world, employeeId } = await fixture();
    const base = {
      disposition: "ABSENT" as const,
      reason: "No show, confirmed with the site lead",
    };
    refused(
      await call(world, review.disposeDays, {
        ...base,
        requestId: rid(),
        days: [],
      }),
      "DAYS_REQUIRED",
    );
    refused(
      await call(world, review.disposeDays, {
        ...base,
        requestId: rid(),
        days: Array.from({ length: 32 }, () => day(employeeId, WEEK[0])),
      }),
      "DAYS_TOO_MANY",
    );
    refused(
      await call(world, review.disposeDays, {
        ...base,
        requestId: rid(),
        reason: " ",
        days: [day(employeeId, WEEK[0])],
      }),
      "REASON_REQUIRED",
    );
    refused(
      await call(world, review.disposeDays, {
        ...base,
        requestId: rid(),
        days: [day(employeeId, WEEK[0]), day(employeeId, WEEK[0])],
      }),
      "DAY_DUPLICATE",
    );
    expect(await daysOf(world, employeeId)).toEqual([]);
  });

  it("never lets reviewers certify their own days", async () => {
    const { world, employeeId } = await fixture();
    await world.t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .filter((q) => q.eq(q.field("clerkUserId"), "user_fixture_a"))
        .unique();
      await ctx.db.patch("hrEmployees", employeeId, { userId: user!._id });
    });
    refused(
      await call(world, review.disposeDays, {
        requestId: rid(),
        disposition: "ABSENT",
        reason: "No show, confirmed with the site lead",
        days: [day(employeeId, WEEK[0])],
      }),
      "SELF_REVIEW",
    );
    expect(await daysOf(world, employeeId)).toEqual([]);
  });

  it("previews which ticked days would be certified and why the others are skipped", async () => {
    const { world, employeeId } = await fixture();
    written(
      await call(
        world,
        self.submitCorrection,
        {
          requestId: rid(),
          businessDate: "2026-10-07",
          start: { minute: 510, nextDay: false },
          end: { minute: 1050, nextDay: false },
          reason: "Forgot to clock in and out",
        },
        EMPLOYEE,
      ),
    );
    const days = [
      day(employeeId, "2026-10-06"),
      day(employeeId, "2026-10-07"),
      day(employeeId, "2026-10-10"),
      { ...day(employeeId, "2026-10-08"), expectedRevision: 4 },
      day(employeeId, "2026-10-06"),
    ];
    expect(
      result(await call(world, review.disposeDaysPreview, { days })),
    ).toEqual({
      ok: true,
      days: [
        { employeeId, businessDate: "2026-10-06", eligible: true },
        {
          employeeId,
          businessDate: "2026-10-07",
          eligible: false,
          code: "DAY_HAS_PENDING_CORRECTION",
        },
        {
          employeeId,
          businessDate: "2026-10-10",
          eligible: false,
          code: "DAY_NOT_MISSING_RECORD",
        },
        {
          employeeId,
          businessDate: "2026-10-08",
          eligible: false,
          code: "DECISION_STALE",
        },
        {
          employeeId,
          businessDate: "2026-10-06",
          eligible: false,
          code: "DAY_DUPLICATE",
        },
      ],
    });
    // Sending exactly the eligible days certifies them and nothing else.
    written(
      await call(world, review.disposeDays, {
        requestId: rid(),
        disposition: "ABSENT",
        reason: "No show, confirmed with the site lead",
        days: [day(employeeId, "2026-10-06")],
      }),
    );
    const rows = await daysOf(world, employeeId);
    expect(
      rows
        .filter((row) => row.certification !== undefined)
        .map((row) => row.businessDate),
    ).toEqual(["2026-10-06"]);
    expect(
      await call(world, review.disposeDaysPreview, { days }, EMPLOYEE),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
  });
});
