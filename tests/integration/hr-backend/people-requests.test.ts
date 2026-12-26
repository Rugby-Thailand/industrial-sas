import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as requestEvents from "../../../convex/hr/requestEvents";
import * as requestOutbox from "../../../convex/hr/requestOutbox";
import * as requestReads from "../../../convex/hr/requestReads";
import * as requests from "../../../convex/hr/requests";
import * as requestSettings from "../../../convex/hr/requestSettings";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";

const TODAY = "2026-12-19"; // Saturday
const MONDAY = "2026-12-21";
const TUESDAY = "2026-12-22";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Details = object;

async function fixture() {
  const hr = await hrWorld({
    "hr/requests": requests,
    "hr/requestReads": requestReads,
    "hr/requestSettings": requestSettings,
    "hr/requestEvents": requestEvents,
    "hr/requestOutbox": requestOutbox,
  });
  const boss = await hr.member("boss");
  const staff = await hr.member("staff");
  const mate = await hr.member("mate");
  const bossId = await hr.employee("B001", { userId: boss.userId });
  const staffId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  const mateId = await hr.employee("E002", {
    userId: mate.userId,
    supervisorUserId: boss.userId,
  });
  const submit = (details: Details, subject = staff.subject, reason = "Need") =>
    hr.call(subject, requests.submit, {
      requestId: hrRequestId(),
      details: details as never,
      reason,
    });
  const decide = async (
    subject: string,
    id: string,
    outcome: "APPROVED" | "RETURNED" | "REJECTED" = "APPROVED",
  ) => {
    const row = await hr.world.t.run((ctx) =>
      ctx.db.get(id as Id<"hrRequests">),
    );
    return await hr.call(subject, requests.decide, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      outcome,
      expectedVersion: row!.version,
      ...(outcome === "APPROVED" ? {} : { reason: "Not now" }),
    });
  };
  const cancelApproved = async (id: string) => {
    const version = async () =>
      (await hr.world.t.run((ctx) => ctx.db.get(id as Id<"hrRequests">)))!
        .version;
    saved(
      await hr.call(staff.subject, requests.cancel, {
        requestId: hrRequestId(),
        id: id as Id<"hrRequests">,
        reason: "Plans changed",
        expectedVersion: await version(),
      }),
    );
    return await hr.call(boss.subject, requests.decideCancellation, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      confirm: true,
      expectedVersion: await version(),
    });
  };
  const shift = (code: string, startTime: string, endTime: string) =>
    hr.world.t.run((ctx) =>
      ctx.db.insert("hrShifts", {
        orgId: hr.world.orgA,
        warehouseId: hr.world.warehouses.alphaA,
        code,
        name: code,
        color: "sky",
        startTime,
        endTime,
        endsNextDay: false,
        breakMinutes: 60,
        status: "ACTIVE",
        version: 1,
        createdAt: 0,
        createdByUserId: hr.world.userA,
        updatedAt: 0,
        updatedByUserId: hr.world.userA,
      }),
    );
  const roster = async (
    employeeId: Id<"hrEmployees">,
    date: string,
    shiftId?: Id<"hrShifts">,
  ) =>
    await hr.world.t.run(async (ctx) => {
      const row = shiftId && (await ctx.db.get(shiftId));
      await ctx.db.insert("hrRosterAssignments", {
        orgId: hr.world.orgA,
        warehouseId: hr.world.warehouses.alphaA,
        employeeId,
        businessDate: date,
        kind: row ? "SHIFT" : "OFF",
        ...(row
          ? {
              shift: {
                shiftId: row._id,
                code: row.code,
                name: row.name,
                color: row.color,
                version: row.version,
                startTime: row.startTime,
                endTime: row.endTime,
                endsNextDay: row.endsNextDay,
                breakMinutes: row.breakMinutes,
              },
            }
          : {}),
        revision: 1,
        createdAt: 0,
        updatedAt: 0,
        updatedByUserId: hr.world.userA,
      });
    });
  const rosterOf = (employeeId: Id<"hrEmployees">, date: string) =>
    hr.world.t.run((ctx) =>
      ctx.db
        .query("hrRosterAssignments")
        .filter((q) =>
          q.and(
            q.eq(q.field("employeeId"), employeeId),
            q.eq(q.field("businessDate"), date),
          ),
        )
        .unique(),
    );
  return {
    ...hr,
    boss,
    staff,
    mate,
    bossId,
    staffId,
    mateId,
    submit,
    decide,
    cancelApproved,
    shift,
    roster,
    rosterOf,
  };
}

const offsite = (from = MONDAY, to = from) => ({
  kind: "OFFSITE",
  place: "HOME",
  from,
  to,
});

it("checks off-site hours, places and overlaps", async () => {
  const f = await fixture();
  expect(
    await f.submit({ ...offsite(), place: "OFFSITE", location: " " }),
  ).toMatchObject({ error: { code: "LOCATION_REQUIRED" } });
  expect(
    await f.submit({
      ...offsite(MONDAY, TUESDAY),
      hours: { startTime: "09:00", endTime: "12:00", endsNextDay: false },
    }),
  ).toMatchObject({ error: { code: "HOURS_SINGLE_DATE" } });
  saved(await f.submit(offsite(MONDAY, TUESDAY)));
  expect(await f.submit(offsite(TUESDAY))).toMatchObject({
    error: { code: "REQUEST_OVERLAP" },
  });
});

it("applies a shift change and puts the earlier plan back on cancellation", async () => {
  const f = await fixture();
  const late = await f.shift("LATE", "12:00", "21:00");
  const { documentId: id } = saved(
    await f.submit({
      kind: "SHIFT_CHANGE",
      from: MONDAY,
      to: TUESDAY,
      shiftId: late,
    }),
  );
  expect(await f.rosterOf(f.staffId, MONDAY)).toBeNull();
  saved(await f.decide(f.boss.subject, id));
  expect(await f.rosterOf(f.staffId, MONDAY)).toMatchObject({
    kind: "SHIFT",
    shift: { code: "LATE", startTime: "12:00" },
  });
  saved(await f.cancelApproved(id));
  expect(await f.rosterOf(f.staffId, MONDAY)).toMatchObject({
    kind: "CLEARED",
  });
});

it("refuses to undo a shift change somebody edited since", async () => {
  const f = await fixture();
  const late = await f.shift("LATE", "12:00", "21:00");
  const { documentId: id } = saved(
    await f.submit({
      kind: "SHIFT_CHANGE",
      from: MONDAY,
      to: MONDAY,
      shiftId: late,
    }),
  );
  saved(await f.decide(f.boss.subject, id));
  const row = await f.rosterOf(f.staffId, MONDAY);
  await f.world.t.run((ctx) =>
    ctx.db.patch(row!._id, { revision: row!.revision + 1 }),
  );
  expect(await f.cancelApproved(id)).toMatchObject({
    error: { code: "ROSTER_STALE" },
  });
});

it("swaps two shifts only after the colleague agrees", async () => {
  const f = await fixture();
  const day = await f.shift("DAY", "08:00", "17:00");
  const late = await f.shift("LATE", "12:00", "21:00");
  await f.roster(f.staffId, MONDAY, day);
  await f.roster(f.mateId, MONDAY, late);
  const { documentId: id } = saved(
    await f.submit({
      kind: "SHIFT_SWAP",
      date: MONDAY,
      colleagueEmployeeId: f.mateId,
    }),
  );
  // The supervisor cannot skip the colleague.
  expect(await f.decide(f.boss.subject, id)).toMatchObject({
    error: { code: "NOT_CURRENT_APPROVER" },
  });
  expect(await f.decide(f.mate.subject, id)).toMatchObject({
    status: "PENDING",
  });
  expect(await f.rosterOf(f.staffId, MONDAY)).toMatchObject({
    shift: { code: "DAY" },
  });
  expect(await f.decide(f.boss.subject, id)).toMatchObject({
    status: "APPROVED",
  });
  expect(await f.rosterOf(f.staffId, MONDAY)).toMatchObject({
    shift: { code: "LATE" },
  });
  expect(await f.rosterOf(f.mateId, MONDAY)).toMatchObject({
    shift: { code: "DAY" },
  });
  saved(await f.cancelApproved(id));
  expect(await f.rosterOf(f.staffId, MONDAY)).toMatchObject({
    shift: { code: "DAY" },
  });
});

it("refuses a swap when either shift changed after the colleague agreed", async () => {
  const f = await fixture();
  const day = await f.shift("DAY", "08:00", "17:00");
  const late = await f.shift("LATE", "12:00", "21:00");
  const night = await f.shift("NIGHT", "13:00", "22:00");
  await f.roster(f.staffId, MONDAY, day);
  await f.roster(f.mateId, MONDAY, late);
  const swap = {
    kind: "SHIFT_SWAP" as const,
    date: MONDAY,
    colleagueEmployeeId: f.mateId,
  };
  const { documentId: id } = saved(await f.submit(swap));
  // The colleague's own swap that day would move the same shift.
  expect(
    await f.call(f.mate.subject, requests.submit, {
      requestId: hrRequestId(),
      details: { ...swap, colleagueEmployeeId: f.staffId },
      reason: "Swap back",
    }),
  ).toMatchObject({ error: { code: "REQUEST_OVERLAP" } });
  saved(await f.decide(f.mate.subject, id));
  const row = await f.rosterOf(f.mateId, MONDAY);
  const replacement = await f.world.t.run((ctx) => ctx.db.get(night));
  await f.world.t.run((ctx) =>
    ctx.db.patch(row!._id, {
      shift: { ...row!.shift!, shiftId: night, code: replacement!.code },
      revision: row!.revision + 1,
    }),
  );
  expect(await f.decide(f.boss.subject, id)).toMatchObject({
    error: { code: "SWAP_STALE" },
  });
  expect(await f.rosterOf(f.staffId, MONDAY)).toMatchObject({
    shift: { code: "DAY" },
  });
});

it("moves a holiday and refuses to move it back once the day was worked", async () => {
  const f = await fixture();
  await f.world.t.run((ctx) =>
    ctx.db.insert("hrHolidays", {
      orgId: f.world.orgA,
      warehouseId: f.world.warehouses.alphaA,
      date: MONDAY,
      name: "Founders",
      createdAt: 0,
      createdByUserId: f.world.userA,
    }),
  );
  const change = {
    kind: "HOLIDAY_CHANGE",
    holidayDate: MONDAY,
    substituteDate: TUESDAY,
  };
  expect(
    await f.submit({ ...change, holidayDate: "2026-12-23" }),
  ).toMatchObject({ error: { code: "NOT_A_HOLIDAY" } });
  const { documentId: id } = saved(await f.submit(change));
  saved(await f.decide(f.boss.subject, id));
  const days = () =>
    f.world.t.run((ctx) => ctx.db.query("hrAttendanceDays").collect());
  expect(await days()).toMatchObject([
    { businessDate: MONDAY, plan: { kind: "SCHEDULED" } },
    {
      businessDate: TUESDAY,
      plan: { kind: "NONWORKING", reason: "HOLIDAY", holidayName: "Founders" },
    },
  ]);
  const [worked] = await days();
  await f.world.t.run((ctx) => ctx.db.patch(worked!._id, { revision: 1 }));
  expect(await f.cancelApproved(id)).toMatchObject({
    error: { code: "REQUEST_DAY_USED" },
  });
});

it("enforces the catalogue settings of a kind", async () => {
  const f = await fixture();
  saved(
    await f.call(HR_USER, requestSettings.save, {
      requestId: hrRequestId(),
      key: "OFFSITE",
      enabled: true,
      name: "ทำงานนอกสถานที่",
      nameEn: "Off-site work",
      abbreviation: "WFH",
      minAdvanceDays: 3,
      maxPerWeek: 1,
      reasonRequired: true,
      attachmentRequired: false,
      expectedVersion: 0,
    }),
  );
  expect(await f.submit(offsite())).toMatchObject({
    error: { code: "REQUEST_NOTICE_REQUIRED" },
  });
  expect(await f.submit(offsite(TUESDAY), undefined, " ")).toMatchObject({
    error: { code: "REASON_REQUIRED" },
  });
  saved(await f.submit(offsite(TUESDAY)));
  expect(await f.submit(offsite("2026-12-24"))).toMatchObject({
    error: { code: "REQUEST_LIMIT_REACHED" },
  });
});

it("filters the queue and shows a supervisor their people's requests", async () => {
  const f = await fixture();
  saved(await f.submit(offsite()));
  saved(await f.submit(offsite(TUESDAY), f.mate.subject));
  const queue = async (filter: object) =>
    ready(
      await f.call(f.boss.subject, requestReads.queue, {
        today: TODAY,
        ...filter,
      }),
    );
  expect((await queue({})).items).toHaveLength(2);
  expect((await queue({ search: "e002" })).items).toMatchObject([
    { employee: { code: "E002" } },
  ]);
  expect((await queue({ to: MONDAY })).items).toHaveLength(1);
  expect((await queue({ group: "MONEY" })).items).toHaveLength(0);
  const team = (subject: string, relation: "REPORTING_LINE" | "DEPARTMENT") =>
    f.call(subject, requestReads.team, { relation, kind: "OFFSITE" });
  expect((await team(f.boss.subject, "REPORTING_LINE")).items).toHaveLength(2);
  expect((await team(f.mate.subject, "REPORTING_LINE")).items).toEqual([]);

  // A department manager sees the department without any reporting line.
  const manager = await f.member("manager");
  const managerId = await f.employee("M001", { userId: manager.userId });
  await f.world.t.run(async (ctx) => {
    const departmentId = await ctx.db.insert("hrDepartments", {
      orgId: f.world.orgA,
      name: "Packing",
      nameKey: "packing",
      status: "ACTIVE",
      managerEmployeeId: managerId,
      version: 1,
      createdAt: 0,
      createdByUserId: f.world.userA,
      updatedAt: 0,
      updatedByUserId: f.world.userA,
    });
    await ctx.db.patch(f.staffId, { departmentId });
  });
  const [seen] = (await team(manager.subject, "DEPARTMENT")).items;
  expect(seen).toMatchObject({ employee: { code: "E001" } });
  expect(
    await f.call(manager.subject, requestReads.detail, { id: seen!.id }),
  ).toMatchObject({ ok: true });
  // Reading is not deciding.
  expect(await f.decide(manager.subject, seen!.id)).toMatchObject({
    error: { code: "NOT_CURRENT_APPROVER" },
  });
});

it("notifies in the app once per event and honours the switches", async () => {
  const f = await fixture();
  const notices = () =>
    f.world.t.run((ctx) => ctx.db.query("hrNotifications").collect());
  const { documentId: id } = saved(await f.submit(offsite()));
  expect(await notices()).toMatchObject([
    { employeeId: f.bossId, event: "REQUEST_WAITING", resourceId: id },
  ]);
  saved(await f.decide(f.boss.subject, id));
  expect((await notices()).map((row) => [row.employeeId, row.event])).toEqual([
    [f.bossId, "REQUEST_WAITING"],
    [f.staffId, "REQUEST_UPDATED"],
  ]);
  saved(
    await f.call(HR_USER, requestEvents.saveSwitch, {
      requestId: hrRequestId(),
      event: "SUBMITTED",
      inApp: false,
      external: false,
      expectedVersion: 0,
    }),
  );
  saved(await f.submit(offsite(TUESDAY)));
  expect(await notices()).toHaveLength(2);
});

it("queues nothing for outside channels unless the deployment allows it", async () => {
  const f = await fixture();
  const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => new Response(null, { status: 503 }),
  );
  vi.stubGlobal("fetch", fetched);
  const variableName = `HR_NOTIFY_${f.world.orgA.toUpperCase()}_OPS`;
  vi.stubEnv(variableName, "https://hooks.invalid/hr");
  saved(
    await f.call(HR_USER, requestOutbox.saveChannel, {
      requestId: hrRequestId(),
      name: "Ops",
      type: "WEBHOOK",
      variableName,
      active: true,
      expectedVersion: 0,
    }),
  );
  saved(
    await f.call(HR_USER, requestEvents.saveSwitch, {
      requestId: hrRequestId(),
      event: "SUBMITTED",
      inApp: true,
      external: true,
      expectedVersion: 0,
    }),
  );
  const outbox = () =>
    f.world.t.run((ctx) => ctx.db.query("hrNotificationOutbox").collect());
  saved(await f.submit(offsite()));
  expect(await outbox()).toEqual([]);

  vi.stubEnv("HR_EXTERNAL_NOTIFICATIONS", "on");
  saved(await f.submit(offsite(TUESDAY)));
  await f.world.t.finishInProgressScheduledFunctions();
  await vi.waitFor(async () =>
    expect(await outbox()).toMatchObject([
      { status: "QUEUED", attempts: 1, lastError: "HTTP_503" },
    ]),
  );
  const [row] = await outbox();
  expect(fetched).toHaveBeenCalledTimes(1);
  const [url, init] = fetched.mock.calls[0]!;
  expect(url).toBe("https://hooks.invalid/hr");
  // No name, reason or code of the person leaves the system.
  expect(String(init.body)).not.toMatch(/Need|E001|Employee/);

  const deliver = () =>
    f.world.t.action(
      makeFunctionReference<"action">("hr/requestOutbox:deliver"),
      { id: row!._id },
    );
  // Not due yet, so an early retry sends nothing.
  await deliver();
  expect(fetched).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 61_000);
  fetched.mockResolvedValueOnce(new Response(null, { status: 200 }));
  await deliver();
  await deliver();
  expect(fetched).toHaveBeenCalledTimes(2);
  expect(await outbox()).toMatchObject([{ status: "SENT", attempts: 2 }]);
});

it("accepts only variables made for this organization's channels", async () => {
  const f = await fixture();
  const save = (variableName: string) =>
    f.call(HR_USER, requestOutbox.saveChannel, {
      requestId: hrRequestId(),
      name: "Ops",
      type: "WEBHOOK",
      variableName,
      active: true,
      expectedVersion: 0,
    });
  for (const variableName of [
    "CLERK_SECRET_KEY",
    "HR_NOTIFY_OPS",
    `HR_NOTIFY_${f.world.orgB.toUpperCase()}_OPS`,
    `HR_NOTIFY_${f.world.orgA.toUpperCase()}_`,
  ])
    expect(await save(variableName)).toMatchObject({
      error: { code: "CHANNEL_INVALID" },
    });
});
