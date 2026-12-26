import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as self from "../../../convex/hr/self";
import { saved } from "../../fixtures/hr-backend";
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

async function fixture(schedule: object) {
  const hr = await timeWorld({});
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
  return { ...hr, today };
}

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
