import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as clockDevices from "../../../convex/hr/clockDevices";
import * as documentNumbers from "../../../convex/hr/documentNumbers";
import * as requests from "../../../convex/hr/requests";
import * as review from "../../../convex/hr/review";
import * as self from "../../../convex/hr/self";
import { HR_USER, hrRequestId, saved } from "../../fixtures/hr-backend";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

/** From midnight to eight, every day of the week. */
const MIDNIGHT = {
  workDays: [1, 2, 3, 4, 5, 6, 7],
  startTime: "00:00",
  endTime: "08:00",
  endsNextDay: false,
  breakMinutes: 60,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(20, 12));
});
afterEach(() => vi.useRealTimers());

async function fixture(schedule?: object) {
  const hr = await timeWorld({
    "hr/approvalFlows": approvalFlows,
    "hr/clockDevices": clockDevices,
    "hr/documentNumbers": documentNumbers,
    "hr/requests": requests,
    "hr/review": review,
  });
  if (schedule !== undefined)
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person().id, { schedule: schedule as never }),
    );
  const today = async (when: number) => {
    vi.setSystemTime(when);
    return (await hr.call(hr.person().subject, self.today, {})) as {
      state: string;
      businessDate: string;
      nextAction: string;
      openDay?: { businessDate: string };
    };
  };
  const version = async (id: Id<"hrRequests">) =>
    (await hr.world.t.run((ctx) => ctx.db.get(id)))!.version;
  /** Overtime on the 21st, sent and approved now. */
  const overtime = async (startTime: string, endTime: string) => {
    const id = saved(
      await hr.call(hr.person().subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "OVERTIME",
          date: dec(21),
          intervals: [{ startTime, endTime, endsNextDay: false }],
        },
        reason: "Month end stock count",
      }),
    ).documentId as Id<"hrRequests">;
    saved(
      await hr.call(HR_USER, requests.decide, {
        requestId: hrRequestId(),
        id,
        outcome: "APPROVED",
        expectedVersion: await version(id),
      }),
    );
    return id;
  };
  const cancelled = async (id: Id<"hrRequests">) => {
    saved(
      await hr.call(hr.person().subject, requests.cancel, {
        requestId: hrRequestId(),
        id,
        reason: "Not needed",
        expectedVersion: await version(id),
      }),
    );
    saved(
      await hr.call(HR_USER, requests.decideCancellation, {
        requestId: hrRequestId(),
        id,
        confirm: true,
        expectedVersion: await version(id),
      }),
    );
  };
  const minutes = async () =>
    (
      await hr.rows<{ status: string; payableMinutes: number }>(
        "hrOvertimeEntries",
      )
    )
      .filter((entry) => entry.status !== "VOID")
      .map((entry) => entry.payableMinutes);
  /** A reader at the gate that knows E001 as "1". */
  const device = async () => {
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
    saved(
      await hr.call(HR_USER, clockDevices.enroll, {
        requestId: hrRequestId(),
        deviceId,
        deviceUserCode: "1",
        employeeId: hr.person().id,
      }),
    );
    return deviceId;
  };
  const punches = async (
    deviceId: Id<"hrClockDevices">,
    times: readonly number[],
  ) =>
    (
      saved(
        await hr.call(HR_USER, clockDevices.importPunches, {
          requestId: hrRequestId(),
          deviceId,
          rows: times.map((occurredAt) => ({
            deviceUserCode: "1",
            occurredAt,
          })),
        }),
      ) as unknown as { summary: object }
    ).summary;
  return { ...hr, today, overtime, cancelled, minutes, device, punches };
}

describe("called in after the shift was over", () => {
  it("lets them clock out late in the night", async () => {
    const hr = await fixture();
    saved(await hr.clockIn("E001", at(21, 21)));
    expect(await hr.today(at(22, 3))).toMatchObject({
      businessDate: dec(21),
      nextAction: "CLOCK_OUT",
    });
    expect(saved(await hr.clockOut("E001", at(22, 3)))).toMatchObject({
      businessDate: dec(21),
    });
    expect(saved(await hr.clockIn("E001", at(22, 8)))).toMatchObject({
      businessDate: dec(22),
    });
  });

  it("does not turn a forgotten clock-out into a night of work", async () => {
    const hr = await fixture();
    saved(await hr.clockIn("E001", at(21, 21)));
    expect(await hr.today(at(22, 7, 55))).toMatchObject({
      state: "UNRESOLVED_OPEN",
      businessDate: dec(22),
      nextAction: "CLOCK_IN",
      openDay: { businessDate: dec(21) },
    });
    expect(
      saved(
        await hr.clockIn("E001", at(22, 7, 55), {
          expectedBusinessDate: dec(22),
        }),
      ),
    ).toMatchObject({ businessDate: dec(22) });
  });
});

describe("a shift that starts at midnight", () => {
  it("keeps an early arrival for the coming shift after a missed night", async () => {
    const hr = await fixture(MIDNIGHT);
    // Nobody came on the 21st; on that evening they are early for the 22nd.
    expect(await hr.today(at(21, 23, 45))).toMatchObject({
      businessDate: dec(22),
      nextAction: "CLOCK_IN",
    });
    expect(saved(await hr.clockIn("E001", at(21, 23, 45)))).toMatchObject({
      businessDate: dec(22),
    });
    expect(saved(await hr.clockOut("E001", at(22, 8, 5)))).toMatchObject({
      businessDate: dec(22),
    });
    // The next night is an ordinary one again.
    expect(saved(await hr.clockIn("E001", at(22, 23, 45)))).toMatchObject({
      businessDate: dec(23),
    });
    saved(await hr.clockOut("E001", at(23, 8, 5)));
  });

  it("keeps it too after a night that was never clocked out", async () => {
    const hr = await fixture(MIDNIGHT);
    saved(await hr.clockIn("E001", at(21, 0, 5)));
    expect(await hr.today(at(21, 23, 45))).toMatchObject({
      state: "UNRESOLVED_OPEN",
      businessDate: dec(22),
      nextAction: "CLOCK_IN",
      openDay: { businessDate: dec(21) },
    });
    saved(
      await hr.clockIn("E001", at(21, 23, 45), {
        expectedBusinessDate: dec(22),
      }),
    );
    expect(saved(await hr.clockOut("E001", at(22, 8, 5)))).toMatchObject({
      businessDate: dec(22),
    });
  });

  it("takes an arrival of the evening, whatever became of the night before", async () => {
    const nights = {
      missed: async () => {},
      worked: (hr: Awaited<ReturnType<typeof fixture>>) =>
        hr.work("E001", at(20, 23, 45), at(21, 8, 5)),
      open: async (hr: Awaited<ReturnType<typeof fixture>>) => {
        saved(await hr.clockIn("E001", at(21, 0, 5)));
      },
    };
    for (const night of Object.values(nights)) {
      const hr = await fixture(MIDNIGHT);
      await night(hr);
      expect(await hr.today(at(21, 23, 20))).toMatchObject({
        businessDate: dec(22),
        nextAction: "CLOCK_IN",
      });
      saved(
        await hr.clockIn("E001", at(21, 23, 20), {
          expectedBusinessDate: dec(22),
        }),
      );
      expect(saved(await hr.clockOut("E001", at(22, 8, 5)))).toMatchObject({
        businessDate: dec(22),
      });
    }
  });

  it("takes it on the evening of a day off", async () => {
    // Off on the Sunday, the 20th.
    const hr = await fixture({ ...MIDNIGHT, workDays: [1, 2, 3, 4, 5, 6] });
    expect(saved(await hr.clockIn("E001", at(20, 22, 5)))).toMatchObject({
      businessDate: dec(21),
    });
  });

  it("leaves somebody called in earlier in the evening on the day itself", async () => {
    const hr = await fixture(MIDNIGHT);
    expect(saved(await hr.clockIn("E001", at(21, 21, 30)))).toMatchObject({
      businessDate: dec(21),
    });
    saved(await hr.clockOut("E001", at(21, 23, 10)));
    // Their own shift is still ahead of them.
    expect(saved(await hr.clockIn("E001", at(21, 23, 30)))).toMatchObject({
      businessDate: dec(22),
    });
    saved(await hr.clockOut("E001", at(22, 8, 5)));
  });

  it("leaves somebody who comes for approved overtime on its day", async () => {
    // Off on the Monday, the 21st, with overtime that evening.
    const hr = await fixture({ ...MIDNIGHT, workDays: [2, 3, 4, 5, 6, 7] });
    await hr.overtime("22:30", "23:30");
    expect(await hr.today(at(21, 22, 20))).toMatchObject({
      businessDate: dec(21),
      nextAction: "CLOCK_IN",
    });
    await hr.work("E001", at(21, 22, 20), at(21, 23, 31));
    expect(await hr.minutes()).toEqual([60]);
    expect(saved(await hr.clockIn("E001", at(21, 23, 40)))).toMatchObject({
      businessDate: dec(22),
    });
  });

  it("reads the punches of a device by the same rule", async () => {
    const hr = await fixture(MIDNIGHT);
    const deviceId = await hr.device();
    vi.setSystemTime(at(22, 9));
    expect(
      await hr.punches(deviceId, [at(21, 23, 20), at(22, 8, 5)]),
    ).toMatchObject({ clockIn: 1, clockOut: 1, refused: 0 });
    expect(
      (await hr.rows<{ businessDate: string }>("hrAttendanceDays")).map(
        ({ businessDate }) => businessDate,
      ),
    ).toEqual([dec(22)]);
  });

  it("leaves a shift that is still running on its own date", async () => {
    const hr = await fixture({
      ...MIDNIGHT,
      startTime: "16:00",
      endTime: "00:00",
      endsNextDay: true,
    });
    // Very late, but the shift of the 21st has a quarter of an hour left.
    expect(saved(await hr.clockIn("E001", at(21, 23, 45)))).toMatchObject({
      businessDate: dec(21),
    });
  });
});

describe("typed times of a shift that starts at midnight", () => {
  const early = { minute: 1425, nextDay: false, previousDay: true };
  const end = { minute: 480, nextDay: false };

  it("takes the evening before from the person and from a reviewer", async () => {
    const hr = await fixture(MIDNIGHT);
    vi.setSystemTime(at(23, 12));
    const ask = (start: object | undefined) =>
      hr.call(hr.person().subject, self.submitCorrection, {
        requestId: hrRequestId(),
        businessDate: dec(22),
        ...(start === undefined ? {} : { start: start as never }),
        end,
        reason: "Forgot to clock",
      });
    expect(await ask({ ...early, minute: 1140 })).toMatchObject({
      written: false,
      error: { code: "CORRECTION_DATE_INVALID" },
    });
    expect(await ask({ ...early, nextDay: true })).toMatchObject({
      written: false,
      error: { code: "CORRECTION_TIME_INVALID" },
    });
    saved(await ask(early));
    const [sent] = await hr.rows<{ proposedStartAt: number }>(
      "hrCorrectionRequests",
    );
    expect(sent!.proposedStartAt).toBe(at(21, 23, 45));
    saved(
      await hr.call(HR_USER, review.disposeDay, {
        requestId: hrRequestId(),
        employeeId: hr.person().id,
        businessDate: dec(21),
        expectedRevision: 0,
        disposition: "WORKED",
        start: early,
        end,
        reason: "Forgot to clock",
      }),
    );
  });

  it("ends a day that began before midnight", async () => {
    const hr = await fixture(MIDNIGHT);
    saved(await hr.clockIn("E001", at(21, 23, 45)));
    vi.setSystemTime(at(22, 13));
    saved(
      await hr.call(hr.person().subject, self.submitCorrection, {
        requestId: hrRequestId(),
        businessDate: dec(22),
        end,
        reason: "Forgot to clock out",
      }),
    );
  });
});

describe("approved overtime long after the shift", () => {
  it("keeps the day open until its end, whenever it was approved", async () => {
    for (const before of [true, false]) {
      const hr = await fixture();
      if (before) await hr.overtime("17:00", "22:00");
      saved(await hr.clockIn("E001", at(21, 8)));
      vi.setSystemTime(at(21, 16));
      if (!before) await hr.overtime("17:00", "22:00");
      // Four hours after the shift nobody has to put anything right yet.
      expect(await hr.today(at(21, 21, 30))).toMatchObject({
        state: "CLOCKED_IN",
        nextAction: "CLOCK_OUT",
        expectedClockOutAt: at(21, 22),
      });
      expect(
        await hr.call(HR_USER, review.disposeDay, {
          requestId: hrRequestId(),
          employeeId: hr.person().id,
          businessDate: dec(21),
          expectedRevision: 1,
          disposition: "ABSENT",
          reason: "Looked as if nobody clocked out",
        }),
      ).toMatchObject({ written: false, error: { code: "DAY_NOT_EXCEPTION" } });
      saved(await hr.clockOut("E001", at(21, 22, 10)));
      expect(await hr.minutes()).toEqual([300]);
    }
  });

  it("closes again where the overtime was taken back", async () => {
    const hr = await fixture();
    const id = await hr.overtime("17:00", "22:00");
    saved(await hr.clockIn("E001", at(21, 8)));
    vi.setSystemTime(at(21, 15));
    await hr.cancelled(id);
    expect(await hr.clockOut("E001", at(21, 21, 30))).toMatchObject({
      written: false,
      error: { code: "HR_OPEN_DAY_EXPIRED" },
    });
  });

  it("ends the day with a punch read from a device", async () => {
    const hr = await fixture();
    await hr.overtime("17:00", "22:00");
    const deviceId = await hr.device();
    vi.setSystemTime(at(22, 9));
    expect(
      await hr.punches(deviceId, [at(21, 8), at(21, 22, 10)]),
    ).toMatchObject({ clockIn: 1, clockOut: 1, refused: 0 });
    expect(await hr.minutes()).toEqual([300]);
  });
});

it("takes the fix of a day without a shift while it still runs into the next", async () => {
  const f = await fixture({ ...MIDNIGHT, workDays: [] });
  saved(await f.clockIn("E001", at(21, 13)));
  expect(await f.today(at(22, 4))).toMatchObject({
    state: "CLOCKED_IN",
    businessDate: dec(21),
    nextAction: "CLOCK_OUT",
  });
  saved(
    await f.call(f.person().subject, self.submitCorrection, {
      requestId: hrRequestId(),
      businessDate: dec(21),
      end: { minute: 18 * 60, nextDay: false },
      reason: "Forgot to clock out",
    }),
  );
  expect(await f.today(at(22, 8))).toMatchObject({
    nextAction: "CLOCK_IN",
    businessDate: dec(22),
    openDay: { businessDate: dec(21), pendingCorrection: true },
  });
});
