import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as clockDevices from "../../../convex/hr/clockDevices";
import { HR_USER, hrRequestId, saved } from "../../fixtures/hr-backend";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(21, 7));
});
afterEach(() => vi.useRealTimers());

const NIGHT = {
  workDays: [1, 2, 3, 4, 5, 6, 7],
  startTime: "22:00",
  endTime: "06:00",
  endsNextDay: true,
  breakMinutes: 60,
};

interface Day {
  employeeId: string;
  businessDate: string;
  clockInAt?: number;
  clockOutAt?: number;
}

async function fixture() {
  const hr = await timeWorld({ "hr/clockDevices": clockDevices });
  const deviceId = saved(
    await hr.call(HR_USER, clockDevices.saveDevice, {
      requestId: hrRequestId(),
      warehouseId: hr.siteId,
      expectedVersion: 0,
      name: "Gate reader",
      serial: "zk-01",
      status: "ACTIVE",
    }),
  ).documentId as Id<"hrClockDevices">;
  const enroll = (deviceUserCode: string, employeeId: Id<"hrEmployees">) =>
    hr.call(HR_USER, clockDevices.enroll, {
      requestId: hrRequestId(),
      deviceId,
      deviceUserCode,
      employeeId,
    });
  saved(await enroll("7", hr.person().id));
  const send = async (rows: [string, number][]) =>
    (
      saved(
        await hr.call(HR_USER, clockDevices.importPunches, {
          requestId: hrRequestId(),
          deviceId,
          rows: rows.map(([deviceUserCode, occurredAt]) => ({
            deviceUserCode,
            occurredAt,
          })),
        }),
      ) as unknown as { summary: Record<string, unknown> }
    ).summary;
  const days = async (employeeId: string = hr.person().id) =>
    (await hr.rows<Day>("hrAttendanceDays"))
      .filter((day) => day.employeeId === employeeId)
      .map(({ businessDate, clockInAt, clockOutAt }) => ({
        businessDate,
        clockInAt,
        clockOutAt,
      }));
  const nightShift = () =>
    hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person().id, { schedule: NIGHT } as never),
    );
  return { ...hr, deviceId, enroll, send, days, nightShift };
}

describe("device punches on a night shift", () => {
  it("refuses the end of a shift whose clock-in was missed and keeps every later day", async () => {
    const hr = await fixture();
    await hr.nightShift();
    vi.setSystemTime(at(24, 9));
    expect(
      await hr.send([
        // The 21st's clock-in was never scanned; this ends that shift.
        ["7", at(22, 6, 5)],
        ["7", at(22, 21, 55)],
        ["7", at(23, 6, 2)],
        ["7", at(23, 21, 57)],
        ["7", at(24, 6, 1)],
      ]),
    ).toMatchObject({
      clockIn: 2,
      clockOut: 2,
      refused: 1,
      refusals: [{ row: 0, code: "PUNCH_UNMATCHED" }],
    });
    expect(await hr.days()).toEqual([
      {
        businessDate: dec(22),
        clockInAt: at(22, 21, 55),
        clockOutAt: at(23, 6, 2),
      },
      {
        businessDate: dec(23),
        clockInAt: at(23, 21, 57),
        clockOutAt: at(24, 6, 1),
      },
    ]);
    // The refused scan is kept on the shift it ended, for HR to review.
    const punches = await hr.rows<{
      occurredAt: number;
      businessDate?: string;
      outcome: string;
    }>("hrDevicePunches");
    expect(
      punches.find((punch) => punch.occurredAt === at(22, 6, 5)),
    ).toMatchObject({ businessDate: dec(21), outcome: "REFUSED" });
  });

  it("never ends a day whose clock-in came long before its shift", async () => {
    const hr = await fixture();
    await hr.nightShift();
    // A start 16 hours early: the end of the night before, not an arrival.
    saved(await hr.clockIn("E001", at(22, 6, 5)));
    vi.setSystemTime(at(23, 9));
    expect(await hr.send([["7", at(22, 21, 55)]])).toMatchObject({
      clockOut: 0,
      refused: 1,
      refusals: [{ code: "PUNCH_OUT_OF_ORDER" }],
    });
    expect(await hr.days()).toEqual([
      { businessDate: dec(22), clockInAt: at(22, 6, 5), clockOutAt: undefined },
    ]);
  });

  it("keeps early arrivals on a day shift and refuses a lone scan after its end", async () => {
    const hr = await fixture();
    vi.setSystemTime(at(23, 9));
    expect(
      await hr.send([
        // Three hours early, for overtime before the shift.
        ["7", at(21, 5)],
        ["7", at(21, 17, 5)],
        // The 22nd's clock-in was missed: this scan ended that day.
        ["7", at(22, 17, 10)],
      ]),
    ).toMatchObject({
      clockIn: 1,
      clockOut: 1,
      refusals: [{ row: 2, code: "PUNCH_UNMATCHED" }],
    });
    expect(await hr.days()).toEqual([
      {
        businessDate: dec(21),
        clockInAt: at(21, 5),
        clockOutAt: at(21, 17, 5),
      },
    ]);
  });
});

describe("device punches for the importer's own record", () => {
  it("refuses to enroll or import punches for the actor's employee record", async () => {
    const hr = await fixture();
    const own = await hr.employee("E009", { userId: hr.world.userA });
    expect(await hr.enroll("9", own)).toMatchObject({
      written: false,
      error: { code: "SELF_REVIEW" },
    });
    // An enrollment made before the account was linked.
    await hr.world.t.run((ctx) =>
      ctx.db.insert("hrDeviceEnrollments", {
        orgId: hr.world.orgA,
        deviceId: hr.deviceId,
        deviceUserCode: "9",
        employeeId: own,
        createdAt: 0,
        createdByUserId: hr.world.userA,
      } as never),
    );
    vi.setSystemTime(at(22, 9));
    expect(
      await hr.send([
        ["9", at(21, 8)],
        ["7", at(21, 8)],
        ["9", at(21, 17)],
      ]),
    ).toMatchObject({
      clockIn: 1,
      refused: 2,
      refusals: [
        { row: 0, code: "SELF_REVIEW" },
        { row: 2, code: "SELF_REVIEW" },
      ],
    });
    expect(await hr.days(own)).toEqual([]);
    expect(await hr.days()).toHaveLength(1);
  });
});
