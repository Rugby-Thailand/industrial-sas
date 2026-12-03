import type { GenericMutationCtx } from "convex/server";
import type { GenericId } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as access from "../../convex/hr/access";
import * as periodClose from "../../convex/hr/periodClose";
import * as periods from "../../convex/hr/periods";
import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import * as setup from "../../convex/hr/setup";
import { trackDocumentReads } from "../fixtures/document-reads";
import { storedPlan } from "../../convex/hr/shared";
import { fromLocal } from "../../convex/model/hr/calendar";
import { planFor, type Schedule } from "../../convex/model/hr/schedule";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

type Runtime = {
  _handler: (ctx: GenericMutationCtx<DataModel>, args: unknown) => Promise<any>;
};
const DATE = "2026-10-08";
const at = (date: string, minute: number) => fromLocal(date, minute, 420);
const DAY: Schedule = {
  workDays: [1, 2, 3, 4, 5],
  startTime: "08:30",
  endTime: "17:30",
  endsNextDay: false,
  breakMinutes: 60,
};
let sequence = 0;
const rid = (label: string) => `${label}-${(sequence += 1)}-completion`;

const call = (world: ConvexTenantWorld, fn: unknown, args: unknown) =>
  world.t
    .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
    .run((ctx) =>
      (fn as Runtime)._handler(ctx as GenericMutationCtx<DataModel>, args),
    );

async function world(roleA = "HR_ADMIN", linked = false) {
  const w = await createConvexTenantWorld();
  await seedConvexAuthorization(w, { roleA });
  const employeeId = await w.t.run((ctx) =>
    ctx.db.insert("hrEmployees", {
      orgId: w.orgA,
      warehouseId: w.warehouses.alphaA,
      code: "EMP-COMPLETE",
      displayName: "Completion employee",
      ...(linked ? { userId: w.userA } : { supervisorUserId: w.userA }),
      employmentStartDate: "2026-01-01",
      status: "ACTIVE",
      schedule: DAY,
      version: 1,
      createdAt: 1,
      createdByUserId: w.userA,
      updatedAt: 1,
      updatedByUserId: w.userA,
    }),
  );
  return { w, employeeId };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at("2026-10-09", 11 * 60));
});
afterEach(() => vi.useRealTimers());

describe("manual decision history and re-review (HR-033, HR-042, HR-050)", () => {
  it("keeps every earlier manual disposition visible and stale-checks the re-review", async () => {
    const { w, employeeId } = await world();
    const dispose = (extra: Record<string, unknown>) =>
      call(w, review.disposeDay, {
        requestId: rid("dispose"),
        employeeId,
        businessDate: DATE,
        reason: "Checked against the paper register",
        ...extra,
      });
    expect(
      await dispose({ expectedRevision: 0, disposition: "LEAVE" }),
    ).toMatchObject({ value: { written: true } });
    // A re-review against the old revision is refused without changes.
    expect(
      await dispose({ expectedRevision: 0, disposition: "ABSENT" }),
    ).toMatchObject({
      value: { written: false, error: { code: "DECISION_STALE" } },
    });
    expect(
      await dispose({
        expectedRevision: 1,
        disposition: "WORKED",
        start: { minute: 510, nextDay: false },
        end: { minute: 1050, nextDay: false },
        reason: "Gate log shows a full shift",
      }),
    ).toMatchObject({ value: { written: true } });
    const detail = (
      await call(w, review.dayDetail, { employeeId, businessDate: DATE })
    ).value.detail;
    expect(detail).toMatchObject({
      status: "READY",
      disposition: "WORKED",
      workedMinutes: 480,
      certification: { reason: "Gate log shows a full shift", current: true },
      priorCertifications: [
        {
          disposition: "LEAVE",
          reason: "Checked against the paper register",
          decidedByName: "Fixture A",
        },
      ],
    });
  });

  it("retains exact current certification instants for untouched re-review sides", async () => {
    const { w, employeeId } = await world();
    // An original clock-in with seconds and a missing clock-out.
    const clockInAt = at(DATE, 510) + 50_000;
    await w.t.run((ctx) =>
      ctx.db.insert("hrAttendanceDays", {
        orgId: w.orgA,
        warehouseId: w.warehouses.alphaA,
        employeeId,
        businessDate: DATE,
        plan: storedPlan(
          planFor({
            date: DATE,
            schedule: DAY,
            offsetMinutes: 420,
            holidayName: undefined,
          }),
        ),
        clockInAt,
        open: true,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const dispose = (extra: Record<string, unknown>) =>
      call(w, review.disposeDay, {
        requestId: rid("retain"),
        employeeId,
        businessDate: DATE,
        disposition: "WORKED",
        reason: "Checked against the paper register",
        ...extra,
      });
    const detail = async () =>
      (await call(w, review.dayDetail, { employeeId, businessDate: DATE }))
        .value.detail;
    const refused = (code: string) => ({
      value: { written: false, error: { code } },
    });
    const saved = { value: { written: true } };
    // Certify the missing clock-out; the omitted start keeps the original.
    expect(
      await dispose({
        expectedRevision: 1,
        end: { minute: 1050, nextDay: false },
      }),
    ).toMatchObject(saved);
    expect(await detail()).toMatchObject({
      effectiveStartAt: clockInAt,
      effectiveEndAt: at(DATE, 1050),
      workedMinutes: 479,
    });
    // Re-review with only a new reason: both certified instants stay exact.
    // A stale revision is still refused first.
    expect(
      await dispose({
        expectedRevision: 1,
        retainCertified: { start: true, end: true },
      }),
    ).toMatchObject(refused("DECISION_STALE"));
    expect(
      await dispose({
        expectedRevision: 2,
        retainCertified: { start: true, end: true },
        reason: "Same times, additional rationale",
      }),
    ).toMatchObject(saved);
    expect(await detail()).toMatchObject({
      revision: 3,
      effectiveStartAt: clockInAt,
      effectiveEndAt: at(DATE, 1050),
      workedMinutes: 479,
    });

    // A certification that differs from the original clock-in.
    expect(
      await dispose({
        expectedRevision: 3,
        start: { minute: 480, nextDay: false },
        retainCertified: { start: false, end: true },
      }),
    ).toMatchObject(saved);
    expect(await detail()).toMatchObject({
      effectiveStartAt: at(DATE, 480),
      effectiveEndAt: at(DATE, 1050),
    });
    // One edited side is serialized as entered; the untouched side keeps the
    // certified instant rather than the original clock-in.
    expect(
      await dispose({
        expectedRevision: 4,
        end: { minute: 1065, nextDay: false },
        retainCertified: { start: true, end: false },
      }),
    ).toMatchObject(saved);
    expect(await detail()).toMatchObject({
      effectiveStartAt: at(DATE, 480),
      effectiveEndAt: at(DATE, 1065),
    });
    // Without the retention contract an omitted side still uses the original.
    expect(
      await dispose({
        expectedRevision: 5,
        end: { minute: 1050, nextDay: false },
      }),
    ).toMatchObject(saved);
    expect(await detail()).toMatchObject({
      effectiveStartAt: clockInAt,
      effectiveEndAt: at(DATE, 1050),
    });

    // Retained instants still pass the order and duration validations.
    expect(
      await dispose({
        expectedRevision: 6,
        end: { minute: 500, nextDay: false },
        retainCertified: { start: true, end: false },
      }),
    ).toMatchObject(refused("CORRECTION_ORDER_INVALID"));
    expect(
      await dispose({
        expectedRevision: 6,
        end: { minute: 600, nextDay: true },
        retainCertified: { start: true, end: false },
      }),
    ).toMatchObject(refused("CORRECTION_TOO_LONG"));
    // A retained side cannot also be sent, or kept for a non-worked day.
    expect(
      await dispose({
        expectedRevision: 6,
        start: { minute: 480, nextDay: false },
        retainCertified: { start: true, end: true },
      }),
    ).toMatchObject(refused("CERTIFIED_TIMES_UNAVAILABLE"));
    expect(
      await dispose({
        expectedRevision: 6,
        disposition: "ABSENT",
        retainCertified: { start: true, end: false },
      }),
    ).toMatchObject(refused("CERTIFIED_TIMES_UNAVAILABLE"));
    // A certification without times has nothing to retain; the originals
    // remain the only fallback (and the clock-out is missing).
    expect(
      await dispose({ expectedRevision: 6, disposition: "LEAVE" }),
    ).toMatchObject(saved);
    expect(
      await dispose({
        expectedRevision: 7,
        retainCertified: { start: true, end: true },
      }),
    ).toMatchObject(refused("CERTIFIED_TIMES_UNAVAILABLE"));
    expect(await dispose({ expectedRevision: 7 })).toMatchObject(
      refused("CORRECTION_INCOMPLETE"),
    );
    expect(await detail()).toMatchObject({
      revision: 7,
      disposition: "LEAVE",
    });
  });
});

describe("correction history bounds (HR-024, HR-051)", () => {
  it("returns the newest requests, always includes the pending one, and flags older ones", async () => {
    const { w, employeeId } = await world("HR_EMPLOYEE", true);
    const pendingId = await w.t.run(async (ctx) => {
      const dayId = await ctx.db.insert("hrAttendanceDays", {
        orgId: w.orgA,
        warehouseId: w.warehouses.alphaA,
        employeeId,
        businessDate: DATE,
        plan: storedPlan(
          planFor({
            date: DATE,
            schedule: DAY,
            offsetMinutes: 420,
            holidayName: undefined,
          }),
        ),
        clockInAt: at(DATE, 510),
        open: true,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      });
      const request = (
        status: "PENDING" | "RETURNED",
        submittedAt: number,
        reason: string,
      ) =>
        ctx.db.insert("hrCorrectionRequests", {
          orgId: w.orgA,
          dayId,
          employeeId,
          warehouseId: w.warehouses.alphaA,
          businessDate: DATE,
          status,
          proposedStartAt: at(DATE, 510),
          proposedEndAt: at(DATE, 1050),
          reason,
          baseRevision: 1,
          version: 1,
          submittedByUserId: w.userA,
          submittedAt,
          history: [],
        });
      // Created first, resubmitted last: the pending request.
      const pending = await request("PENDING", 10_000, "Current request");
      for (let index = 0; index < 22; index += 1)
        await request("RETURNED", 100 + index, `Returned ${index}`);
      await ctx.db.patch(dayId, { pendingCorrectionId: pending });
      return pending;
    });
    const detail = (await call(w, self.dayDetail, { businessDate: DATE })).value
      .detail;
    expect(detail.correctionsIncomplete).toBe(true);
    expect(detail.corrections[0]).toMatchObject({
      id: pendingId,
      status: "PENDING",
    });
    expect(
      detail.corrections.map((c: { reason: string }) => c.reason),
    ).toContain("Returned 21");
    expect(
      detail.corrections.map((c: { reason: string }) => c.reason),
    ).not.toContain("Returned 0");

    // A returned resubmission must stay recent after it stops being pending.
    await w.t.run(async (ctx) => {
      const request = await ctx.db.get(pendingId);
      await ctx.db.patch(pendingId, { status: "RETURNED" });
      await ctx.db.patch(request!.dayId, { pendingCorrectionId: undefined });
    });
    const returned = (await call(w, self.dayDetail, { businessDate: DATE }))
      .value.detail;
    expect(returned.corrections[0]).toMatchObject({
      id: pendingId,
      status: "RETURNED",
    });
  });
});

describe("bounded lists report completeness (HR-051)", () => {
  async function manySites(w: ConvexTenantWorld) {
    return await w.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", w.orgA).eq("userId", w.userA),
        )
        .unique();
      for (let index = 50; index >= 0; index -= 1) {
        const warehouseId = await ctx.db.insert("warehouses", {
          orgId: w.orgA,
          code: `S${String(index).padStart(3, "0")}`,
          name: `Site ${index}`,
          status: "ACTIVE",
        });
        await ctx.db.insert("membershipWarehouses", {
          orgId: w.orgA,
          membershipId: membership!._id,
          warehouseId,
        });
      }
      const grants = await ctx.db
        .query("membershipWarehouses")
        .withIndex("by_orgId_membershipId_warehouseId", (q) =>
          q.eq("orgId", w.orgA).eq("membershipId", membership!._id),
        )
        .take(51);
      await ctx.db.patch("warehouses", grants[25]!.warehouseId, {
        status: "INACTIVE",
      });
      return grants;
    });
  }

  it("flags an oversized site scope without widening it", async () => {
    const { w } = await world("HR_ADMIN");
    const grants = await manySites(w);
    const expected = await w.t.run(async (ctx) => {
      const sites = await Promise.all(
        grants
          .slice(0, 50)
          .map((grant) => ctx.db.get("warehouses", grant.warehouseId)),
      );
      return sites
        .filter((site) => site !== null)
        .filter((site) => site.status === "ACTIVE")
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((site) => ({ id: site._id, code: site.code, name: site.name }));
    });
    const current = await w.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
      .run(async (ctx) => {
        const { db, reads, queries, peaks } = trackDocumentReads(ctx.db);
        const result = await (access.display as unknown as Runtime)._handler(
          { ...ctx, db },
          {},
        );
        expect(
          queries.filter((table) => table === "membershipWarehouses"),
        ).toHaveLength(1);
        expect(
          reads
            .filter(({ table }) => table === "warehouses")
            .map(({ id }) => id),
        ).toEqual(grants.slice(0, 50).map((grant) => grant.warehouseId));
        expect(peaks.get("warehouses")).toBe(50);
        return result.value;
      });
    expect(current.sitesComplete).toBe(false);
    expect(current.sites).toEqual(expected);
    expect(current.sites.map((site: { id: string }) => site.id)).not.toContain(
      w.warehouses.alphaB,
    );
    expect((await call(w, setup.listEmployees, {})).value.complete).toBe(false);
    expect(
      (await call(w, review.queue, { from: "2026-10-01", to: DATE })).value,
    ).toMatchObject({ ok: false, code: "LIMIT_EXCEEDED" });
  });

  it("applies site revocation on the next display query", async () => {
    const { w } = await world("HR_ADMIN");
    const grantId = await w.t.run(async (ctx) => {
      const grant = (await ctx.db
        .query("membershipWarehouses")
        .withIndex("by_orgId_warehouseId", (q) =>
          q.eq("orgId", w.orgA).eq("warehouseId", w.warehouses.alphaA),
        )
        .unique())!;
      await ctx.db.insert("membershipWarehouses", {
        orgId: w.orgA,
        membershipId: grant.membershipId,
        warehouseId: w.warehouses.alphaB,
      });
      return grant._id;
    });
    expect((await call(w, access.display, {})).value).toMatchObject({
      sitesComplete: true,
      sites: [{ id: w.warehouses.alphaA }],
    });
    await w.t.run((ctx) => ctx.db.delete("membershipWarehouses", grantId));
    expect((await call(w, access.display, {})).value).toMatchObject({
      sitesComplete: true,
      sites: [],
    });
  });

  it("keeps self-service access without listing granted sites", async () => {
    const { w, employeeId } = await world("HR_EMPLOYEE", true);
    await w.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
      .run(async (ctx) => {
        const { db, reads, queries } = trackDocumentReads(ctx.db);
        const result = await (access.display as unknown as Runtime)._handler(
          { ...ctx, db },
          {},
        );
        expect(result).toMatchObject({
          ok: true,
          value: {
            permissions: ["hr.self.access"],
            employee: { id: employeeId },
            sites: [],
            sitesComplete: true,
          },
        });
        expect(queries).not.toContain("membershipWarehouses");
        expect(reads.some(({ table }) => table === "warehouses")).toBe(false);
      });
    expect((await call(w, access.sitesPage, {})).value).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
  });

  it("reports when the period list is bounded and keeps inactive-site history", async () => {
    const { w } = await world("HR_ADMIN");
    await w.t.run(async (ctx) => {
      for (let index = 0; index < 201; index += 1) {
        const day = `2020-${String((index % 12) + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`;
        await ctx.db.insert("hrPeriods", {
          orgId: w.orgA,
          warehouseId: w.warehouses.alphaA,
          startDate: day,
          endDate: day,
          status: "CLOSED",
          draftVersion: 1,
          latestClosedVersion: 1,
          createdAt: 1,
          createdByUserId: w.userA,
          updatedAt: 1,
          updatedByUserId: w.userA,
        });
      }
      await ctx.db.patch(w.warehouses.alphaA, { status: "INACTIVE" });
    });
    const list = (await call(w, periods.list, {})).value;
    expect(list.complete).toBe(false);
    expect(list.items).toHaveLength(200);
    expect(list.items[0]).toMatchObject({ siteActive: false });
  });
});

describe("replay and frozen history (HR-022, HR-041, HR-043)", () => {
  it("refuses a replay whose saved result can no longer be rebuilt", async () => {
    const { w } = await world("HR_EMPLOYEE", true);
    vi.setSystemTime(at("2026-10-09", 8 * 60 + 25));
    const requestId = rid("clock");
    const first = await call(w, self.clockIn, { requestId });
    expect(first).toMatchObject({ value: { written: true } });
    await w.t.run((ctx) => ctx.db.delete(first.value.documentId));
    expect(await call(w, self.clockIn, { requestId })).toMatchObject({
      value: { written: false, error: { code: "REPLAY_RESULT_UNAVAILABLE" } },
    });
  });

  it("keeps closed versions viewable and exportable after the organization moves to an unsupported timezone", async () => {
    const { w, employeeId } = await world("HR_ADMIN");
    expect(
      await call(w, review.disposeDay, {
        requestId: rid("leave"),
        employeeId,
        businessDate: DATE,
        expectedRevision: 0,
        disposition: "LEAVE",
        reason: "Leave form on file",
      }),
    ).toMatchObject({ value: { written: true } });
    const periodId = (
      await call(w, periods.create, {
        requestId: rid("create"),
        warehouseId: w.warehouses.alphaA,
        startDate: DATE,
        endDate: DATE,
      })
    ).value.documentId as GenericId<"hrPeriods">;
    const draft = (await call(w, periods.preview, { periodId })).value;
    const closed = await call(w, periodClose.begin, {
      requestId: rid("close"),
      periodId,
      expectedFingerprint: draft.view.fingerprint,
    });
    expect(closed).toMatchObject({ value: { written: true, version: 1 } });
    const before = (
      await call(w, periods.exportCsv, {
        requestId: rid("export"),
        versionId: closed.value.documentId,
      })
    ).value.content as string;

    await w.t.run(async (ctx) => {
      const organization = await ctx.db.get(w.orgA);
      await ctx.db.patch(w.orgA, {
        settings: { ...organization!.settings, timezone: "Europe/London" },
      });
    });
    expect((await call(w, access.display, {})).value.timezoneSupported).toBe(
      false,
    );
    expect((await call(w, periods.preview, { periodId })).value).toMatchObject({
      ok: true,
      period: { timezone: "Asia/Bangkok" },
      view: { kind: "CLOSED", version: 1 },
    });
    expect(
      (
        await call(w, periods.exportCsv, {
          requestId: rid("export"),
          versionId: closed.value.documentId,
        })
      ).value,
    ).toMatchObject({ written: true, content: before });
    // Live operations stay refused clearly.
    expect(
      await call(w, periods.create, {
        requestId: rid("create"),
        warehouseId: w.warehouses.alphaA,
        startDate: "2026-10-01",
        endDate: "2026-10-02",
      }),
    ).toMatchObject({
      value: { written: false, error: { code: "TIMEZONE_UNSUPPORTED" } },
    });
    expect(
      await call(w, periods.startRevision, {
        requestId: rid("revise"),
        periodId,
        reason: "Audit query",
      }),
    ).toMatchObject({ value: { written: true } });
    expect((await call(w, periods.preview, { periodId })).value).toMatchObject({
      ok: true,
      view: { kind: "TIMEZONE_UNSUPPORTED" },
      versions: [{ version: 1 }],
    });
    expect(
      (await call(w, periods.preview, { periodId, version: 1 })).value,
    ).toMatchObject({
      ok: true,
      period: { timezone: "Asia/Bangkok" },
      view: { kind: "CLOSED", version: 1 },
    });
  });
});
