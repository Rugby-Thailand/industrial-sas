import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as recalculate from "../../../convex/hr/recalculate";
import * as requestEvents from "../../../convex/hr/requestEvents";
import * as requestOutbox from "../../../convex/hr/requestOutbox";
import * as requests from "../../../convex/hr/requests";
import * as roster from "../../../convex/hr/roster";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

interface Day {
  _id: Id<"hrAttendanceDays">;
  employeeId: string;
  businessDate: string;
  revision: number;
  plan: { kind: string; reason?: string; startTime?: string };
  approvedRequestId?: string;
}
type Preview = {
  recorded: number;
  changed: number;
  skippedItems: { date: string; code: string }[];
};

async function fixture() {
  const hr = await timeWorld(
    {
      "hr/roster": roster,
      "hr/recalculate": recalculate,
      "hr/requests": requests,
      "hr/requestEvents": requestEvents,
      "hr/requestOutbox": requestOutbox,
    },
    { people: 1 },
  );
  const boss = await hr.member("boss");
  await hr.world.t.run((ctx) =>
    ctx.db.patch(hr.person().id, { supervisorUserId: boss.userId } as never),
  );
  const shift = async (code: string, startTime: string, endTime: string) =>
    saved(
      await hr.call(HR_USER, roster.saveShift, {
        requestId: hrRequestId(),
        warehouseId: hr.siteId,
        code,
        name: `Shift ${code}`,
        color: "sky",
        status: "ACTIVE",
        startTime,
        endTime,
        endsNextDay: false,
        breakMinutes: 60,
      }),
    ).documentId as Id<"hrShifts">;
  const versionOf = async (id: string) =>
    (await hr.world.t.run((ctx) => ctx.db.get(id as Id<"hrRequests">)))!
      .version;
  const submit = async (details: object) =>
    saved(
      await hr.call(hr.person().subject, requests.submit, {
        requestId: hrRequestId(),
        details: details as never,
        reason: "Need",
      }),
    ).documentId as string;
  const approve = async (id: string) =>
    saved(
      await hr.call(boss.subject, requests.decide, {
        requestId: hrRequestId(),
        id: id as Id<"hrRequests">,
        outcome: "APPROVED",
        expectedVersion: await versionOf(id),
      }),
    );
  const cancel = async (id: string) => {
    saved(
      await hr.call(hr.person().subject, requests.cancel, {
        requestId: hrRequestId(),
        id: id as Id<"hrRequests">,
        reason: "Plans changed",
        expectedVersion: await versionOf(id),
      }),
    );
    return await hr.call(boss.subject, requests.decideCancellation, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      confirm: true,
      expectedVersion: await versionOf(id),
    });
  };
  const args = (action: object, from: number, to: number) => ({
    warehouseId: hr.siteId,
    employeeIds: [hr.person().id],
    from: dec(from),
    to: dec(to),
    action: action as { kind: "PLAN" },
  });
  const preview = async (action: object, from: number, to: number) =>
    ready(
      (await hr.call(HR_USER, recalculate.preview, args(action, from, to))) as {
        ok: boolean;
      },
    ) as unknown as Preview;
  const apply = (
    action: object,
    from: number,
    to: number,
    expectedChanged: number,
  ) =>
    hr.call(HR_USER, recalculate.apply, {
      requestId: hrRequestId(),
      ...args(action, from, to),
      reason: "Wrong shift was rostered",
      confirmRetroactive: true,
      expectedChanged,
    });
  const days = () => hr.rows<Day>("hrAttendanceDays");
  const rosterRows = () =>
    hr.rows<{ businessDate: string; revision: number; requestId?: string }>(
      "hrRosterAssignments",
    );
  return {
    ...hr,
    shift,
    submit,
    approve,
    cancel,
    preview,
    apply,
    days,
    rosterRows,
  };
}
const skips = (preview: Preview) =>
  preview.skippedItems.map(({ date, code }) => [date, code]);

describe("recalculation and approved requests", () => {
  it("keeps a moved holiday, and its cancellation still works", async () => {
    const hr = await fixture();
    await hr.world.t.run((ctx) =>
      ctx.db.insert("hrHolidays", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        date: dec(21),
        name: "Founders",
        createdAt: 0,
        createdByUserId: hr.world.userA,
      }),
    );
    const id = await hr.submit({
      kind: "HOLIDAY_CHANGE",
      holidayDate: dec(21),
      substituteDate: dec(22),
    });
    await hr.approve(id);
    const moved = await hr.days();
    expect(moved).toMatchObject([
      { businessDate: dec(21), plan: { kind: "SCHEDULED" } },
      {
        businessDate: dec(22),
        plan: { kind: "NONWORKING", reason: "HOLIDAY" },
      },
    ]);
    expect(moved.map((day) => day.approvedRequestId)).toEqual([id, id]);
    vi.setSystemTime(at(23, 9));
    const seen = await hr.preview({ kind: "PLAN" }, 21, 22);
    expect(seen.changed).toBe(0);
    expect(skips(seen)).toEqual([
      [dec(21), "HR_DAY_ON_APPROVED_REQUEST"],
      [dec(22), "HR_DAY_ON_APPROVED_REQUEST"],
    ]);
    expect(await hr.apply({ kind: "PLAN" }, 21, 22, 0)).toMatchObject({
      error: { code: "RECALCULATION_NOTHING_TO_DO" },
    });
    expect(await hr.days()).toEqual(moved);
    // Nothing was recorded on either date, so undoing the change works.
    saved(await hr.cancel(id));
    expect(await hr.days()).toEqual([]);
  });

  it("keeps the shift an approved shift change put on a worked day", async () => {
    const hr = await fixture();
    const late = await hr.shift("LATE", "10:00", "19:00");
    const early = await hr.shift("EARLY", "06:00", "15:00");
    const id = await hr.submit({
      kind: "SHIFT_CHANGE",
      from: dec(21),
      to: dec(21),
      shiftId: late,
    });
    await hr.approve(id);
    expect(await hr.rosterRows()).toMatchObject([
      { businessDate: dec(21), requestId: id },
    ]);
    await hr.work("E001", at(21, 10), at(21, 19));
    vi.setSystemTime(at(22, 9));
    const named = { kind: "SHIFT", shiftId: early, expectedShiftVersion: 1 };
    for (const action of [named, { kind: "OFF" }, { kind: "PLAN" }])
      expect(skips(await hr.preview(action, 21, 21))).toEqual([
        [dec(21), "HR_DAY_ON_APPROVED_REQUEST"],
      ]);
    expect((await hr.days())[0]!.plan.startTime).toBe("10:00");
  });
});

describe("recalculating with a named shift", () => {
  it("settles: a rerun reports nothing and writes no new revision", async () => {
    const hr = await fixture();
    const late = await hr.shift("LATE", "10:00", "19:00");
    await hr.work("E001", at(21, 10), at(21, 19));
    vi.setSystemTime(at(22, 9));
    const named = { kind: "SHIFT", shiftId: late, expectedShiftVersion: 1 };
    expect((await hr.preview(named, 21, 21)).changed).toBe(1);
    saved(await hr.apply(named, 21, 21, 1));
    const [day] = await hr.days();
    const [row] = await hr.rosterRows();
    expect(await hr.preview(named, 21, 21)).toMatchObject({
      recorded: 1,
      changed: 0,
    });
    expect(saved(await hr.apply(named, 21, 21, 0))).toMatchObject({
      changed: 0,
    });
    expect(await hr.days()).toEqual([day]);
    expect(await hr.rosterRows()).toEqual([row]);
  });
});
