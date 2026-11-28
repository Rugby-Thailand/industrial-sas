import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { tasks } from "../../convex/hr/self";
import { storedPlan } from "../../convex/hr/shared";
import type { TenantFunctionOutcome } from "../../convex/lib/tenantFunctions";
import type { AssistantResult } from "../../convex/model/assistant/intent";
import { addDays, fromLocal } from "../../convex/model/hr/calendar";
import { thailandDefaults } from "../../convex/model/hr/policy";
import { planFor } from "../../convex/model/hr/schedule";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import { meteredCall } from "../fixtures/hr-read-meter";

const ACTOR = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const TODAY = "2026-11-30";
const OFFSET = 420;
const NOW = fromLocal(TODAY, 30, OFFSET);
type Task = {
  kind: "leave" | "correction" | "acknowledgment";
  id: string;
  date: string;
  title?: string;
};
type TaskResult = {
  items: Task[];
  count: number;
  hidden: Record<Task["kind"], boolean>;
};
type Resolution =
  AssistantResult | { kind: "rate_limited"; retryAfterMs: number };

const getTasks = makeFunctionReference<
  "query",
  { orgId?: string },
  TenantFunctionOutcome<TaskResult>
>("hr/self:tasks");
const resolve = makeFunctionReference<
  "action",
  { text: string; orgId?: string },
  TenantFunctionOutcome<Resolution>
>("hr/assistant:resolve");
const recordReceipt = makeFunctionReference<"mutation">(
  "hr/announcements:recordReceipt",
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture(roleA = "HR_EMPLOYEE") {
  const world = await createConvexTenantWorld({
    "../convex/hr/self.ts": () => import("../../convex/hr/self"),
    "../convex/hr/assistant.ts": () => import("../../convex/hr/assistant"),
    "../convex/hr/announcements.ts": () =>
      import("../../convex/hr/announcements"),
    "../convex/lib/tenantFunctions.ts": () =>
      import("../../convex/lib/tenantFunctions"),
  });
  await seedConvexAuthorization(world, { roleA, roleB: "HR_EMPLOYEE" });
  const { own, other, foreign, policy, policyB } = await world.t.run(
    async ({ db }) => {
      const employee = (
        orgId: Id<"organizations">,
        warehouseId: Id<"warehouses">,
        code: string,
        linked: boolean,
      ) =>
        db.insert("hrEmployees", {
          orgId,
          warehouseId,
          code,
          displayName: code,
          ...(linked ? { userId: world.userA } : {}),
          employmentStartDate: "2026-01-01",
          status: "ACTIVE",
          version: 1,
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        });
      const addPolicy = (orgId: Id<"organizations">) =>
        db.insert("hrPolicyVersions", {
          orgId,
          capability: "LEAVE",
          config: thailandDefaults(),
          effectiveDate: "2026-01-01",
          version: 1,
          draftVersion: 1,
          preset: "TEST",
          coverageConfirmed: true,
          existingBenefitsReviewed: true,
          activatedAt: 1,
          activatedByUserId: world.userA,
        });
      return {
        own: await employee(world.orgA, world.warehouses.alphaA, "A", true),
        other: await employee(
          world.orgA,
          world.warehouses.alphaA,
          "OTHER",
          false,
        ),
        foreign: await employee(world.orgB, world.warehouses.alphaB, "B", true),
        policy: await addPolicy(world.orgA),
        policyB: await addPolicy(world.orgB),
      };
    },
  );
  const actor = world.t.withIdentity(ACTOR);
  const location = (employeeId: Id<"hrEmployees">) => ({
    employeeId,
    orgId: employeeId === foreign ? world.orgB : world.orgA,
    warehouseId:
      employeeId === foreign
        ? world.warehouses.alphaB
        : world.warehouses.alphaA,
  });
  const leave = (
    from: string,
    status: Doc<"hrLeaveRequests">["status"] = "RETURNED",
    employeeId = own,
  ) =>
    world.t.run(({ db }) =>
      db.insert("hrLeaveRequests", {
        ...location(employeeId),
        from,
        to: from,
        dates: [from],
        status,
        version: 1,
        type: "PERSONAL",
        policyVersionId: employeeId === foreign ? policyB : policy,
        policyConfig: thailandDefaults(),
        daySnapshots: [],
        history: [],
        days: 1,
        paidDays: 1,
        payPercent: 100,
        reason: "Private reason",
        submittedAt: NOW,
        updatedAt: NOW,
      }),
    );
  const correction = (
    businessDate: string,
    status: Doc<"hrCorrectionRequests">["status"] = "RETURNED",
    employeeId = own,
    scheduled = false,
  ) =>
    world.t.run(async ({ db }) => {
      const scope = location(employeeId);
      const dayId =
        (
          await db
            .query("hrAttendanceDays")
            .withIndex("by_orgId_employeeId_businessDate", (q) =>
              q
                .eq("orgId", scope.orgId)
                .eq("employeeId", employeeId)
                .eq("businessDate", businessDate),
            )
            .unique()
        )?._id ??
        (await db.insert("hrAttendanceDays", {
          ...scope,
          businessDate,
          plan: storedPlan(
            planFor({
              date: businessDate,
              offsetMinutes: OFFSET,
              holidayName: undefined,
              schedule: scheduled
                ? {
                    workDays: [1, 2, 3, 4, 5],
                    startTime: "08:30",
                    endTime: "17:30",
                    endsNextDay: false,
                    breakMinutes: 60,
                  }
                : undefined,
            }),
          ),
          open: false,
          revision: 0,
          createdAt: 1,
          updatedAt: 1,
        }));
      const id = await db.insert("hrCorrectionRequests", {
        ...scope,
        dayId,
        businessDate,
        status,
        proposedStartAt: 1,
        proposedEndAt: 2,
        reason: "Private reason",
        history: [],
        version: 1,
        baseRevision: 0,
        submittedByUserId: world.userA,
        submittedAt: NOW,
      });
      if (status === "PENDING")
        await db.patch(dayId, { pendingCorrectionId: id });
      return { id, dayId };
    });
  const announcement = (
    businessDate: string,
    options: {
      status?: Doc<"hrAnnouncements">["status"];
      required?: boolean;
      version?: number;
      acknowledgedAt?: number;
      employeeId?: Id<"hrEmployees">;
    } = {},
  ) =>
    world.t.run(async ({ db }) => {
      const { orgId, warehouseId, employeeId } = location(
        options.employeeId ?? own,
      );
      const publishedAt = fromLocal(businessDate, 30, OFFSET);
      const id = await db.insert("hrAnnouncements", {
        orgId,
        title: "Action required",
        body: "Private body",
        pinned: false,
        audience: { mode: "ORGANIZATION", warehouseIds: [] },
        status: options.status ?? "PUBLISHED",
        acknowledgmentRequired: options.required ?? true,
        version: 2,
        publishedVersion: 2,
        publishedAt,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      const receiptId = await db.insert("hrAnnouncementRecipients", {
        orgId,
        warehouseId,
        employeeId,
        announcementId: id,
        employeeName: "Private name",
        employeeCode: "Private code",
        contentVersion: options.version ?? 2,
        publishedAt,
        pinned: false,
        ...(options.acknowledgedAt !== undefined
          ? { acknowledgedAt: options.acknowledgedAt }
          : {}),
      });
      return { id, receiptId };
    });
  return { world, actor, own, other, foreign, leave, correction, announcement };
}

function value<T>(outcome: TenantFunctionOutcome<T>): T {
  expect(outcome.ok).toBe(true);
  if (!outcome.ok) throw new Error("Unexpected tenant denial");
  return outcome.value;
}

describe("HR assistant personal tasks query", () => {
  it("uses only owned returned requests and current, actionable correction days", async () => {
    const f = await fixture();
    const ownLeave = await f.leave("2026-12-04");
    await f.leave("2026-12-03", "PENDING");
    await f.leave("2026-12-04", "CANCELLATION_REQUESTED");
    await f.leave("2026-12-04", "RETURNED", f.other);
    await f.leave("2026-12-04", "RETURNED", f.foreign);
    await f.correction("2026-11-25");
    const newer = await f.correction("2026-11-25");
    await f.correction("2026-11-24");
    await f.correction("2026-11-24", "CERTIFIED");
    await f.correction("2026-11-26");
    await f.correction("2026-11-26", "PENDING");
    await f.correction("2026-11-27");
    await f.correction("2026-11-22");
    await f.correction("2026-11-29", "RETURNED", f.other);
    await f.correction(TODAY, "RETURNED", f.own, true);
    await f.correction("2026-12-01");
    await f.world.t.run(async ({ db }) => {
      await db.patch(f.own, { employmentStartDate: "2026-11-23" });
      await db.insert("hrPeriods", {
        orgId: f.world.orgA,
        warehouseId: f.world.warehouses.alphaA,
        startDate: "2026-11-27",
        endDate: "2026-11-28",
        status: "CLOSING",
        draftVersion: 1,
        latestClosedVersion: 0,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: f.world.userA,
        updatedByUserId: f.world.userA,
      });
    });
    expect(
      value(await f.actor.query(getTasks, { orgId: f.world.orgA })),
    ).toEqual({
      items: [
        { kind: "leave", id: ownLeave, date: "2026-12-04" },
        { kind: "correction", id: newer.id, date: "2026-11-25" },
      ],
      hidden: { leave: false, correction: false, acknowledgment: false },
      count: 2,
    });
    expect(
      value(await f.actor.query(getTasks, { orgId: f.world.orgB })).items,
    ).toEqual([]);
    await f.world.t.run(({ db }) => db.patch(ownLeave, { status: "PENDING" }));
    expect(value(await f.actor.query(getTasks, {})).items).toEqual([
      { kind: "correction", id: newer.id, date: "2026-11-25" },
    ]);
  });

  it("finds older actionable announcements past a page of archived receipts", async () => {
    const f = await fixture();
    const old = await f.announcement("2026-11-01");
    for (let index = 0; index < 22; index++) {
      await f.announcement("2026-11-30", { status: "ARCHIVED" });
    }
    const result = value(await f.actor.query(getTasks, {}));
    expect(result.items).toMatchObject([
      { kind: "acknowledgment", id: old.id },
    ]);
    expect(result.count).toBe(1);
  });

  it("keeps READ as a task and only ACKNOWLEDGE clears the current recipient version", async () => {
    const f = await fixture();
    const current = await f.announcement("2026-11-30");
    await f.announcement("2026-11-30", { version: 1 });
    await f.announcement("2026-11-30", { status: "ARCHIVED" });
    await f.announcement("2026-11-30", { required: false });
    await f.announcement("2026-11-30", { acknowledgedAt: NOW });
    await f.announcement("2026-11-30", { employeeId: f.other });
    await f.announcement("2026-11-30", { employeeId: f.foreign });
    const receipt = { announcementId: current.id, contentVersion: 2 };
    expect(value(await f.actor.query(getTasks, {})).items).toEqual([
      {
        kind: "acknowledgment",
        id: current.id,
        date: TODAY,
        title: "Action required",
      },
    ]);
    expect(
      await f.actor.mutation(recordReceipt, {
        ...receipt,
        requestId: "hr_assistant_read_001",
        action: "READ",
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    expect(value(await f.actor.query(getTasks, {})).count).toBe(1);
    expect(
      await f.actor.mutation(recordReceipt, {
        ...receipt,
        requestId: "hr_assistant_ack_001",
        action: "ACKNOWLEDGE",
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    expect(value(await f.actor.query(getTasks, {})).count).toBe(0);
    await f.world.t.run(async ({ db }) => {
      await db.patch(current.id, { publishedVersion: 3 });
      await db.patch(current.receiptId, {
        contentVersion: 3,
        acknowledgedAt: undefined,
      });
    });
    expect(value(await f.actor.query(getTasks, {})).count).toBe(1);
  });

  it("bounds the feeds and sets independent overflow flags for omitted real tasks", async () => {
    const f = await fixture();
    for (let offset = 0; offset < 26; offset++) {
      await f.leave(addDays("2026-12-01", offset));
      await f.leave(addDays("2027-01-01", offset), "PENDING");
    }
    await f.announcement("2026-11-28");
    await f.correction("2026-11-27");
    const { outcome, meter } = await meteredCall<
      TenantFunctionOutcome<TaskResult>
    >(f.world, tasks, {}, ACTOR);
    const result = value(outcome);
    expect(meter.docs.hrLeaveRequests).toBe(21);
    expect(result.items.map((task) => task.date)).toEqual(
      Array.from({ length: 20 }, (_, i) => addDays("2026-12-26", -i)),
    );
    expect(result.hidden).toEqual({
      leave: true,
      correction: true,
      acknowledgment: true,
    });
    expect(result.count).toBe(23);
  });

  it("returns an empty list for an inactive or unlinked employee and denies members without SELF", async () => {
    const f = await fixture();
    await f.leave(TODAY);
    await f.world.t.run(({ db }) => db.patch(f.own, { status: "INACTIVE" }));
    expect(value(await f.actor.query(getTasks, {})).items).toEqual([]);
    await f.world.t.run(({ db }) =>
      db.patch(f.own, { userId: undefined, status: "ACTIVE" }),
    );
    expect(value(await f.actor.query(getTasks, {})).items).toEqual([]);
    const denied = await fixture("SUPERVISOR");
    expect(await denied.actor.query(getTasks, {})).toMatchObject({ ok: false });
  });
});

describe("HR assistant action", () => {
  it("uses the organization's Bangkok date and skips the provider for a clear request", async () => {
    const f = await fixture();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("OPENROUTER_API_KEY", "mock");
    vi.stubEnv("OPENROUTER_SEARCH_MODEL", "mock-model");
    const answer = await f.actor.action(resolve, {
      orgId: f.world.orgA,
      text: "ขอลากิจพรุ่งนี้",
    });
    expect(value(answer)).toEqual({
      kind: "result",
      action: {
        target: "leave",
        leaveType: "PERSONAL",
        from: "2026-12-01",
        to: "2026-12-01",
      },
    });
    expect(
      value(
        await f.actor.action(resolve, { orgId: f.world.orgB, text: "ขอลา" }),
      ),
    ).toEqual({ kind: "unsupported" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("passes only reduced signals to a mock provider and grounds the response locally", async () => {
    const f = await fixture();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"category":"LEAVE","clarify":null,"unsupported":null}',
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("OPENROUTER_API_KEY", "mock");
    vi.stubEnv("OPENROUTER_SEARCH_MODEL", "mock-model");
    const request = "ขอลากิจพรุ่งนี้หรือดูวันหยุด วันเกิด Dec 7";
    expect(
      value(await f.actor.action(resolve, { text: request })),
    ).toMatchObject({
      kind: "result",
      action: { target: "leave", leaveType: "PERSONAL", from: "2026-12-01" },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = String(fetcher.mock.calls[0]?.[1]?.body);
    expect(JSON.parse(body).messages[1].content).toBe(
      '{"v":1,"categories":["HOLIDAYS","LEAVE"],"leaveTypeMentioned":true,"roleDates":1,"rangeMarker":false,"negation":false}',
    );
    for (const privateValue of [
      request,
      "Dec 7",
      "PERSONAL",
      TODAY,
      f.world.userA,
      f.own,
    ])
      expect(body).not.toContain(privateValue);
  });

  it("falls back to local choices without configuration and after an invalid or failed provider reply", async () => {
    const f = await fixture();
    const args = { text: "หยุดวันศุกร์" };
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("OPENROUTER_SEARCH_MODEL", "");
    const fallback = value(await f.actor.action(resolve, args));
    expect(fallback).toMatchObject({
      kind: "clarify",
      actions: [{ target: "holidays" }, { target: "leave" }],
    });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"category":"PAYSLIP"}' } }],
          }),
        ),
      )
      .mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("OPENROUTER_API_KEY", "mock");
    vi.stubEnv("OPENROUTER_SEARCH_MODEL", "mock-model");
    expect(value(await f.actor.action(resolve, args))).toEqual(fallback);
    expect(value(await f.actor.action(resolve, args))).toEqual(fallback);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("denies callers without SELF and applies an independent persisted 20-per-10-minute quota", async () => {
    const denied = await fixture("SUPERVISOR");
    expect(await denied.actor.action(resolve, { text: "ขอลา" })).toMatchObject({
      ok: false,
    });
    const f = await fixture();
    for (let i = 0; i < 20; i++)
      expect(value(await f.actor.action(resolve, { text: "ขอลา" })).kind).toBe(
        "result",
      );
    expect(value(await f.actor.action(resolve, { text: "ขอลา" }))).toEqual({
      kind: "rate_limited",
      retryAfterMs: 600_000,
    });
    const quotas = await f.world.t.run(({ db }) =>
      db.query("actionQuotas").collect(),
    );
    expect(quotas).toHaveLength(1);
    expect(quotas[0]?.key).toBe("hr.assistant.ai");
  });
});
