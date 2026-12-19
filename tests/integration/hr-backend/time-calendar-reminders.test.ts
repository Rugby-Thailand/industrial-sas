import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as clockReminders from "../../../convex/hr/clockReminders";
import * as holidayCalendars from "../../../convex/hr/holidayCalendars";
import { HR_USER, hrRequestId, saved } from "../../fixtures/hr-backend";
import { meteredCall } from "../../fixtures/hr-read-meter";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

describe("holidays of a closed period", () => {
  it("refuses to add a holiday or change its rates once the period closed", async () => {
    const hr = await timeWorld(
      { "hr/holidayCalendars": holidayCalendars },
      { people: 1 },
    );
    const sunday = await hr.world.t.run((ctx) =>
      ctx.db.insert("hrHolidays", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        date: dec(20),
        name: "Factory day",
        createdAt: 0,
        createdByUserId: hr.world.userA,
      }),
    );
    await hr.work("E001", at(21, 8), at(21, 17));
    vi.setSystemTime(at(22, 9));
    await hr.close(20, 21);
    const calendarId = saved(
      await hr.call(HR_USER, holidayCalendars.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        name: "Head office",
        year: 2026,
        status: "ACTIVE",
        days: [
          {
            date: dec(21),
            name: "วันหยุดชดเชย",
            type: "PUBLIC" as const,
            status: "ACTIVE" as const,
          },
        ],
      }),
    ).documentId as Id<"hrHolidayCalendars">;
    expect(
      await hr.call(HR_USER, holidayCalendars.applyToSites, {
        requestId: hrRequestId(),
        calendarId,
        expectedVersion: 1,
        warehouseIds: [hr.siteId],
      }),
    ).toMatchObject({ written: false, error: { code: "HR_PERIOD_CLOSED" } });
    expect(
      await hr.call(HR_USER, holidayCalendars.saveDetails, {
        requestId: hrRequestId(),
        holidayId: sunday,
        workBasisPoints: 30_000,
      }),
    ).toMatchObject({ written: false, error: { code: "HR_PERIOD_CLOSED" } });
    expect(
      (await hr.rows<{ date: string }>("hrHolidays")).map((row) => row.date),
    ).toEqual([dec(20)]);
  });
});

describe("clock reminders", () => {
  it("reads only active staff, even when leavers come first", async () => {
    const hr = await timeWorld(
      { "hr/clockReminders": clockReminders },
      {
        rules: {
          attendance: { lateAfterMinutes: 0 },
          reminders: { missingClockIn: 10 },
        },
      },
    );
    // More leavers than one page, all before E001 by code.
    for (let index = 1; index <= 60; index += 1)
      await hr.employee(`A${String(index).padStart(3, "0")}`, {
        status: "INACTIVE",
      });
    saved(await hr.clockIn("E001", at(21, 8)));
    vi.setSystemTime(at(21, 8, 15));
    const { meter } = await meteredCall(
      hr.world,
      clockReminders.runOrg,
      { orgId: hr.world.orgA as Id<"organizations"> },
      { subject: HR_USER, org_id: "org_fixture_a" },
    );
    expect(meter.docs.hrEmployees).toBe(3);
    expect(
      (
        await hr.rows<{ event: string; employeeId: string }>("hrNotifications")
      ).map((row) => [row.event, row.employeeId]),
    ).toEqual([
      ["CLOCK_IN_MISSING", hr.person("E002").id],
      ["CLOCK_IN_MISSING", hr.person("E003").id],
    ]);
  });
});
