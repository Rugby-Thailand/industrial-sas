import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as attachments from "../../../convex/hr/attachments";
import * as clockDevices from "../../../convex/hr/clockDevices";
import * as clockPlaces from "../../../convex/hr/clockPlaces";
import * as clockReminders from "../../../convex/hr/clockReminders";
import * as timeReports from "../../../convex/hr/timeReports";
import { internal } from "../../../convex/_generated/api";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, range, timeWorld } from "../../fixtures/hr-time";

const SITE = { latitude: 13.7563, longitude: 100.5018 };
/** About 111 metres per 0.001 degree of latitude. */
const north = (meters: number) => ({
  ...SITE,
  latitude: SITE.latitude + meters / 111_195,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(21, 7, 50));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function fixture(rules?: object) {
  const hr = await timeWorld(
    {
      "hr/attachments": attachments,
      "hr/clockPlaces": clockPlaces,
      "hr/clockDevices": clockDevices,
      "hr/clockReminders": clockReminders,
      "hr/timeReports": timeReports,
    },
    rules === undefined ? {} : { rules },
  );
  const place = (fields: object = {}) =>
    hr.call(HR_USER, clockPlaces.savePlace, {
      requestId: hrRequestId(),
      warehouseId: hr.siteId,
      expectedVersion: 0,
      name: "Main gate",
      method: "GPS",
      placeType: "FACTORY",
      status: "ACTIVE",
      ...SITE,
      radiusMeters: 100,
      ...fields,
    });
  const settings = (placeRequired: boolean, selfie = "OFF", version = 0) =>
    hr.call(HR_USER, clockPlaces.saveSettings, {
      requestId: hrRequestId(),
      warehouseId: hr.siteId,
      expectedVersion: version,
      placeRequired,
      selfie,
    } as never) as Promise<{ written: boolean; error?: { code: string } }>;
  const codeOf = (result: unknown) =>
    (result as { error?: { code: string } }).error?.code ?? "WRITTEN";
  return { ...hr, place, settings, codeOf };
}

describe("clock-in places", () => {
  it("checks the distance only where a place is required", async () => {
    const hr = await fixture();
    expect(hr.codeOf(await hr.settings(true))).toBe("CLOCK_NO_PLACE");
    const placeId = saved(await hr.place()).documentId as Id<"hrClockPlaces">;
    // Nothing is required yet: a far-away punch passes as before.
    saved(
      await hr.clockIn("E001", at(21, 8), {
        proof: { location: north(5000) },
      }),
    );
    saved(await hr.settings(true));
    const attempt = async (proof?: object) =>
      hr.codeOf(
        await hr.clockIn(
          "E002",
          at(21, 8),
          proof === undefined ? {} : { proof },
        ),
      );
    expect(await attempt()).toBe("CLOCK_PLACE_REQUIRED");
    expect(await attempt({ location: north(140) })).toBe("CLOCK_OUTSIDE_PLACE");
    expect(
      await attempt({ location: { ...north(10), accuracyMeters: 900 } }),
    ).toBe("CLOCK_LOCATION_INACCURATE");
    expect(await attempt({ location: north(60) })).toBe("WRITTEN");
    const events = await hr.rows<Record<string, unknown>>("hrAttendanceEvents");
    expect(events[1]).toMatchObject({ method: "GPS", placeId });
    expect(events[1]!.distanceMeters).toBeCloseTo(60, 0);
    expect(events[1]).not.toHaveProperty("latitude");
    // The last active place of a site that needs one cannot be switched off.
    expect(
      hr.codeOf(
        await hr.place({ placeId, expectedVersion: 1, status: "INACTIVE" }),
      ),
    ).toBe("CLOCK_LAST_PLACE");
  });

  it("accepts a rotating code for one minute at most", async () => {
    vi.stubEnv("HR_CLOCK_CODE_KEY", "k".repeat(40));
    const hr = await fixture();
    const placeId = saved(
      await hr.place({
        method: "QR",
        latitude: undefined,
        longitude: undefined,
        radiusMeters: undefined,
      }),
    ).documentId as Id<"hrClockPlaces">;
    saved(await hr.settings(true));
    const show = async () =>
      ready(await hr.call(HR_USER, clockPlaces.qrCode, { placeId })) as {
        code: string;
        refreshAt: number;
      };
    vi.setSystemTime(at(21, 8));
    const first = await show();
    const attempt = async (qrCode: string, when: number, code = "E001") =>
      hr.codeOf(await hr.clockIn(code, when, { proof: { qrCode } }));
    expect(await attempt(first.code, at(21, 8, 1, 1))).toBe("CLOCK_QR_INVALID");
    expect(await attempt(`${placeId}.${"0".repeat(64)}`, at(21, 8))).toBe(
      "CLOCK_QR_INVALID",
    );
    expect(await attempt(first.code, at(21, 8, 0, 45))).toBe("WRITTEN");
    // Renewing the place's code stops the one on an old photo at once.
    const second = await show();
    saved(
      await hr.place({
        placeId,
        expectedVersion: 1,
        method: "QR",
        latitude: undefined,
        longitude: undefined,
        radiusMeters: undefined,
        renewQr: true,
      }),
    );
    expect(await attempt(second.code, at(21, 8, 0, 46), "E002")).toBe(
      "CLOCK_QR_INVALID",
    );
    expect(await attempt((await show()).code, at(21, 8, 0, 47), "E002")).toBe(
      "WRITTEN",
    );
    const stored = JSON.stringify(await hr.rows("hrClockPlaces"));
    expect(stored).not.toContain(first.code.split(".")[1]);
  });

  it("is unavailable without a server key", async () => {
    vi.stubEnv("HR_CLOCK_CODE_KEY", "");
    const hr = await fixture();
    const placeId = saved(await hr.place({ method: "QR" })).documentId;
    expect(
      await hr.call(HR_USER, clockPlaces.qrCode, { placeId }),
    ).toMatchObject({ ok: false, code: "CLOCK_QR_UNAVAILABLE" });
  });

  it("asks for a selfie and keeps it with the punch", async () => {
    const hr = await fixture();
    saved(await hr.settings(false, "REQUIRED"));
    expect(hr.codeOf(await hr.clockIn("E001", at(21, 8)))).toBe(
      "CLOCK_SELFIE_REQUIRED",
    );
    const person = hr.person();
    const selfieId = await hr.world.t.run((ctx) =>
      ctx.db.insert("hrAttachments", {
        orgId: hr.world.orgA,
        purpose: "CLOCK_SELFIE",
        uploadedByUserId: person.userId,
        objectKey: "selfie/one",
        fileName: "face.jpg",
        contentType: "image/jpeg",
        size: 1200,
        createdAt: Date.now(),
      }),
    );
    const result = await hr.clockIn("E001", at(21, 8), {
      proof: { selfieId },
    });
    if (!result.written) throw new Error(JSON.stringify(result));
    const [event] =
      await hr.rows<Record<string, unknown>>("hrAttendanceEvents");
    expect(event).toMatchObject({ selfieId });
    const photo = await hr.world.t.run((ctx) =>
      ctx.db.get(selfieId as Id<"hrAttachments">),
    );
    expect(JSON.stringify(photo)).toContain(event!._id as string);
  });

  it("enforces mobile-only and the repeat-scan guard", async () => {
    const hr = await fixture({
      attendance: {
        lateAfterMinutes: 0,
        mobileOnly: true,
        repeatScanSeconds: 60,
      },
    });
    expect(hr.codeOf(await hr.clockIn("E001", at(21, 8)))).toBe(
      "CLOCK_MOBILE_ONLY",
    );
    const proof = { device: "MOBILE" };
    saved(await hr.clockIn("E001", at(21, 8), { proof }));
    expect(
      hr.codeOf(await hr.clockOut("E001", at(21, 8, 0, 59), { proof })),
    ).toBe("CLOCK_REPEATED");
    saved(await hr.clockOut("E001", at(21, 8, 1), { proof }));
  });
});

describe("fingerprint import", () => {
  const device = async (hr: Awaited<ReturnType<typeof fixture>>) => {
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
        deviceUserCode: "7",
        employeeId: hr.person().id,
      }),
    );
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
    return { deviceId, send };
  };

  it("starts a day with the first punch, ends it with the last and skips repeats", async () => {
    const hr = await fixture();
    const { send, deviceId } = await device(hr);
    vi.setSystemTime(at(22, 9));
    const rows: [string, number][] = [
      ["7", at(21, 17, 5)],
      ["7", at(21, 7, 58)],
      ["7", at(21, 12)],
      ["99", at(21, 8)],
    ];
    expect(await send(rows)).toMatchObject({
      clockIn: 1,
      clockOut: 2,
      refused: 1,
      duplicate: 0,
      refusals: [{ row: 3, code: "DEVICE_USER_UNKNOWN" }],
    });
    expect(await send(rows)).toMatchObject({ duplicate: 3, refused: 1 });
    expect(await hr.rows("hrAttendanceDays")).toMatchObject([
      {
        businessDate: dec(21),
        clockInAt: at(21, 7, 58),
        clockOutAt: at(21, 17, 5),
        open: false,
      },
    ]);
    const history = await hr.all<{ punches: object[] }>(
      timeReports.history,
      range(21),
    );
    expect(history[0]!.punches[0]).toMatchObject({
      method: "FINGERPRINT",
      source: "DEVICE_IMPORT",
      deviceName: "Gate reader",
    });
    const list = ready(
      await hr.call(HR_USER, clockDevices.punches, { deviceId }),
    );
    expect(list.items).toHaveLength(4);
  });

  it("keeps closed periods and refuses times from the future", async () => {
    const hr = await fixture();
    const { send, deviceId } = await device(hr);
    for (const code of ["E001", "E002", "E003"])
      await hr.work(code, at(21, 8), at(21, 17));
    vi.setSystemTime(at(22, 9));
    await hr.close(21, 21);
    expect(await send([["7", at(21, 18)]])).toMatchObject({
      refused: 1,
      refusals: [{ code: "HR_PERIOD_CLOSED" }],
    });
    expect(
      await hr.call(HR_USER, clockDevices.importPunches, {
        requestId: hrRequestId(),
        deviceId,
        rows: [{ deviceUserCode: "7", occurredAt: at(22, 10) }],
      }),
    ).toMatchObject({ written: false, error: { code: "IMPORT_ROW_INVALID" } });
  });
});

describe("clock reminders", () => {
  const sweep = async (
    hr: Awaited<ReturnType<typeof fixture>>,
    when: number,
  ) => {
    vi.setSystemTime(when);
    await hr.world.t.mutation(internal.hr.clockReminders.runOrg, {
      orgId: hr.world.orgA as Id<"organizations">,
    });
    return (
      await hr.rows<{ event: string; title: string; employeeId: string }>(
        "hrNotifications",
      )
    ).map((row) => [row.event, row.title, row.employeeId]);
  };

  it("reminds once per day and kind, and only when the rules ask", async () => {
    const quiet = await fixture();
    expect(await sweep(quiet, at(21, 9))).toEqual([]);
    const hr = await fixture({
      attendance: { lateAfterMinutes: 0 },
      reminders: { missingClockIn: 10, forgottenClockOut: 30 },
    });
    saved(await hr.clockIn("E001", at(21, 8)));
    expect(await sweep(hr, at(21, 8, 9))).toEqual([]);
    const missing = [2, 3].map((index) => [
      "CLOCK_IN_MISSING",
      dec(21),
      hr.person(`E00${index}`).id,
    ]);
    expect(await sweep(hr, at(21, 8, 15))).toEqual(missing);
    expect(await sweep(hr, at(21, 8, 30))).toEqual(missing);
    const late = await sweep(hr, at(21, 17, 30));
    expect(late).toEqual([
      ...missing,
      ["CLOCK_OUT_MISSING", dec(21), hr.person().id],
    ]);
    expect(await sweep(hr, at(21, 17, 45))).toEqual(late);
  });
});
