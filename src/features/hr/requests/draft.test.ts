import { describe, expect, it } from "vitest";

import { lacksTime, nextRange, stripStart } from "./DayStrip";
import {
  carried,
  draftOf,
  EMPTY,
  kindOf,
  overtimeOf,
  type OwnDay,
} from "./draft";
import { fixOf } from "./fix";
import type { MyRequest } from "./look";
import { detailsOf, leavePayload, missingOf } from "./payload";

const ZONE = "Asia/Bangkok";
const at = (date: string, time: string) => Date.parse(`${date}T${time}+07:00`);
const day = (fields: object = {}): OwnDay =>
  ({
    date: "2026-12-24",
    kind: "WORK",
    startTime: "08:00",
    endTime: "17:00",
    endsNextDay: false,
    startAt: at("2026-12-24", "08:00"),
    endAt: at("2026-12-24", "17:00"),
    leave: false,
    noFix: null,
    ...fields,
  }) as OwnDay;
const night = (fields: object = {}) =>
  day({
    startTime: "20:00",
    endTime: "05:00",
    endsNextDay: true,
    startAt: at("2026-12-24", "20:00"),
    endAt: at("2026-12-25", "05:00"),
    ...fields,
  });

describe("days", () => {
  it("takes a day, then the last day, then starts again", () => {
    let chosen = nextRange({ from: "", to: "" }, "2026-12-28", true);
    expect(chosen).toEqual({ from: "2026-12-28", to: "2026-12-28" });
    chosen = nextRange(chosen, "2026-12-30", true);
    expect(chosen).toEqual({ from: "2026-12-28", to: "2026-12-30" });
    expect(nextRange(chosen, "2026-12-29", true)).toEqual({
      from: "2026-12-29",
      to: "2026-12-29",
    });
  });
  it("turns a range round when the earlier day comes second", () => {
    const from = { from: "2026-12-28", to: "2026-12-28" };
    expect(nextRange(from, "2026-12-26", true)).toEqual({
      from: "2026-12-26",
      to: "2026-12-28",
    });
    expect(nextRange(from, "2026-12-28", true)).toEqual({ from: "", to: "" });
    expect(nextRange(from, "2026-12-30", false)).toEqual({
      from: "2026-12-30",
      to: "2026-12-30",
    });
  });
  it("opens the two weeks that hold a day", () => {
    expect(stripStart("2026-12-26", "2026-12-26")).toBe("2026-12-26");
    expect(stripStart("2026-12-26", "2027-01-09")).toBe("2027-01-09");
    expect(stripStart("2026-12-13", "2026-12-12")).toBe("2026-11-29");
  });
  it("marks a past day without a time, unless it takes no fix", () => {
    const today = "2026-12-26";
    const now = Date.parse("2026-12-26T12:00:00+07:00");
    const lacks = (patch?: Parameters<typeof day>[0]) =>
      lacksTime(day(patch), today, now);
    expect(lacks()).toBe(true);
    expect(lacks({ workedFromAt: 1, workedToAt: 2 })).toBe(false);
    expect(lacks({ noFix: "HR_PERIOD_CLOSED" })).toBe(false);
  });
  it("marks today only once its shift is over and nobody clocked in", () => {
    const today = "2026-12-26";
    const now = Date.parse("2026-12-26T18:00:00+07:00");
    const lacks = (patch: Parameters<typeof day>[0]) =>
      lacksTime(day({ date: today, ...patch }), today, now);
    expect(lacks({ endAt: now + 1 })).toBe(false);
    expect(lacks({ endAt: now })).toBe(true);
    expect(lacks({ endAt: now, clockInAt: 1, workedFromAt: 1 })).toBe(false);
  });
});

describe("a time fix", () => {
  const came = {
    clockInAt: at("2026-12-24", "07:55"),
    workedFromAt: at("2026-12-24", "07:55"),
  };
  it("suggests the planned end and sends only what is new", () => {
    const fix = fixOf(EMPTY, day(came), ZONE);
    expect(fix).toMatchObject({
      timeIn: "07:55",
      timeOut: "17:00",
      ready: true,
      end: { minute: 1020, nextDay: false },
    });
    // The recorded arrival stays that exact event.
    expect(fix).not.toHaveProperty("start");
    expect(fix.marks.map(({ kind }) => kind)).toEqual(["SHIFT", "ADDED"]);
  });
  it("draws the part that is added around the time that counts", () => {
    const fix = fixOf(
      { timeIn: "08:00", timeOut: "19:00" },
      day({
        workedFromAt: at("2026-12-24", "09:00"),
        workedToAt: at("2026-12-24", "17:00"),
      }),
      ZONE,
    );
    expect(fix.marks.slice(1)).toEqual([
      { kind: "ADDED", from: 480, to: 540 },
      { kind: "WORKED", from: 540, to: 1020 },
      { kind: "ADDED", from: 1020, to: 1140 },
    ]);
  });
  it("puts the end of a night shift on the next day, and a late arrival too", () => {
    expect(fixOf(EMPTY, night(), ZONE)).toMatchObject({
      outNextDay: true,
      start: { minute: 1200, nextDay: false },
      end: { minute: 300, nextDay: true },
    });
    expect(
      fixOf({ timeIn: "00:30", timeOut: null }, night(), ZONE).start,
    ).toEqual({ minute: 30, nextDay: true });
  });
  describe("on a shift that starts at midnight", () => {
    const midnight = (fields: object = {}) =>
      day({
        startTime: "00:00",
        endTime: "08:00",
        startAt: at("2026-12-24", "00:00"),
        endAt: at("2026-12-24", "08:00"),
        ...fields,
      });
    const early = { workedFromAt: at("2026-12-23", "23:45") };

    it("ends the morning after an arrival before midnight", () => {
      const fix = fixOf(
        EMPTY,
        midnight({ ...early, clockInAt: early.workedFromAt }),
        ZONE,
      );
      expect(fix).toMatchObject({
        timeIn: "23:45",
        timeOut: "08:00",
        inDayBefore: true,
        outNextDay: false,
        end: { minute: 480, nextDay: false },
      });
      expect(fix).not.toHaveProperty("start");
      expect(fix.marks.at(-1)).toEqual({ kind: "ADDED", from: -15, to: 480 });
    });
    it("takes a typed arrival before midnight as the evening before", () => {
      expect(
        fixOf({ timeIn: "23:50", timeOut: null }, midnight(), ZONE),
      ).toMatchObject({
        inDayBefore: true,
        start: { minute: 1430, nextDay: false, previousDay: true },
        end: { minute: 480, nextDay: false },
      });
    });
  });
  it("does not send a day longer than sixteen hours, and says which times are only planned", () => {
    const early = fixOf({ timeIn: "04:00", timeOut: "20:30" }, day(), ZONE);
    expect(early).toMatchObject({ tooLong: true, ready: false });
    expect(
      fixOf({ timeIn: "04:00", timeOut: "20:00" }, day(), ZONE),
    ).toMatchObject({ tooLong: false, ready: true, fromShift: false });
    // The arrival is recorded and the end is the shift's.
    expect(fixOf(EMPTY, day(came), ZONE).fromShift).toBe(true);
    expect(
      fixOf({ timeIn: null, timeOut: "18:00" }, day(came), ZONE).fromShift,
    ).toBe(false);
  });
  it("is not ready while nothing changes", () => {
    const full = day({
      workedFromAt: at("2026-12-24", "08:00"),
      workedToAt: at("2026-12-24", "17:00"),
    });
    expect(fixOf(EMPTY, full, ZONE).ready).toBe(false);
    expect(fixOf({ timeIn: "", timeOut: null }, full, ZONE).ready).toBe(false);
  });
});

describe("overtime", () => {
  it("starts when the shift ends, and before a night shift", () => {
    expect(overtimeOf(EMPTY, day())).toEqual({
      start: "17:00",
      end: "19:00",
      endsNextDay: false,
    });
    expect(overtimeOf(EMPTY, night())).toMatchObject({
      start: "18:00",
      end: "20:00",
    });
    expect(
      overtimeOf({ otStart: "22:30", otMinutes: 180 }, day()),
    ).toMatchObject({ end: "01:30", endsNextDay: true });
  });
  it("goes on after a night shift on the next day", () => {
    const after = { start: "05:00", end: "07:00", endsNextDay: true };
    expect(overtimeOf({ otStart: "05:00", otMinutes: 120 }, night())).toEqual({
      ...after,
      startsNextDay: true,
    });
    const evening = day({
      startTime: "16:00",
      endTime: "00:00",
      endsNextDay: true,
      startAt: at("2026-12-24", "16:00"),
      endAt: at("2026-12-25", "00:00"),
    });
    expect(
      overtimeOf({ otStart: "00:00", otMinutes: 120 }, evening),
    ).toMatchObject({ end: "02:00", startsNextDay: true, endsNextDay: true });
    expect(
      detailsOf(
        "OVERTIME",
        { ...EMPTY, from: "2026-12-24", otStart: "05:00" },
        night(),
      ),
    ).toMatchObject({
      intervals: [
        {
          startTime: "05:00",
          endTime: "07:00",
          startsNextDay: true,
          endsNextDay: true,
        },
      ],
    });
    // The hours before a shift stay on its own day.
    expect(
      overtimeOf({ otStart: "05:00", otMinutes: 120 }, day()),
    ).not.toHaveProperty("startsNextDay");
  });
});

describe("the draft", () => {
  const written = {
    ...EMPTY,
    from: "2026-12-28",
    to: "2026-12-30",
    reason: "Doctor",
    files: [{ id: "f", name: "a.pdf" }],
    otStart: "18:00",
    colleague: "thana",
  };
  it("keeps the reason, the files and the days for another kind", () => {
    expect(carried(written, "LEAVE", "OFFSITE")).toMatchObject({
      from: "2026-12-28",
      to: "2026-12-30",
      reason: "Doctor",
      files: written.files,
      colleague: "",
      otStart: null,
    });
    expect(carried(written, "LEAVE", "OVERTIME").to).toBe("2026-12-28");
    expect(carried(written, "LEAVE", "TIME_FIX")).toMatchObject({
      from: "",
      reason: "Doctor",
    });
  });
  it("knows a kind by its name in the address", () => {
    expect(kindOf("fix")).toBe("TIME_FIX");
    expect(kindOf("nothing")).toBeUndefined();
    expect(kindOf(null)).toBeUndefined();
  });
  it("opens a request that was sent back with what was asked", () => {
    const item = { from: "2026-12-24", to: "2026-12-24", reason: "Stock" };
    const toTime = () => "09:00";
    expect(
      draftOf(
        {
          ...item,
          source: "REQUEST",
          details: {
            kind: "OVERTIME",
            date: "2026-12-24",
            intervals: [
              { startTime: "22:00", endTime: "01:00", endsNextDay: true },
            ],
          },
        } as unknown as MyRequest,
        toTime,
      ),
    ).toMatchObject({ reason: "Stock", otStart: "22:00", otMinutes: 180 });
    expect(
      draftOf(
        {
          ...item,
          source: "REQUEST",
          from: "2027-01-04",
          to: "2027-01-04",
          details: {
            kind: "HOLIDAY_CHANGE",
            holidayDate: "2027-01-01",
            substituteDate: "2027-01-04",
          },
        } as unknown as MyRequest,
        toTime,
      ),
    ).toMatchObject({ from: "2027-01-04", holiday: "2027-01-01" });
    expect(
      draftOf(
        { ...item, source: "CORRECTION", startAt: 1, endAt: 2 } as MyRequest,
        toTime,
      ),
    ).toMatchObject({ timeIn: "09:00", timeOut: "09:00" });
  });
});

describe("a request that was sent back and goes again", () => {
  const morning = { startTime: "09:00", endTime: "12:00", endsNextDay: false };
  const evening = { startTime: "19:00", endTime: "21:00", endsNextDay: false };
  const returned = (fields: object) =>
    draftOf(
      {
        from: "2026-12-24",
        to: "2026-12-24",
        reason: "Stock",
        ...fields,
      } as unknown as MyRequest,
      () => "09:00",
    );
  const offsite = {
    kind: "OFFSITE",
    from: "2026-12-24",
    to: "2026-12-24",
    place: "OFFSITE",
    location: "Bang Na",
    hours: morning,
  };
  const overtime = {
    kind: "OVERTIME",
    date: "2026-12-24",
    intervals: [
      { startTime: "17:00", endTime: "18:30", endsNextDay: false },
      evening,
    ],
  };
  it("keeps the hours of off-site work, and drops them for several days", () => {
    const draft = returned({ source: "REQUEST", details: offsite });
    expect(detailsOf("OFFSITE", draft, day())).toEqual(offsite);
    expect(
      detailsOf("OFFSITE", { ...draft, to: "2026-12-25" }, day()),
    ).not.toHaveProperty("hours");
    expect(
      detailsOf("OFFSITE", { ...draft, kept: [] }, day()),
    ).not.toHaveProperty("hours");
  });
  it("keeps every part of the overtime", () => {
    const draft = returned({ source: "REQUEST", details: overtime });
    expect(detailsOf("OVERTIME", draft, day())).toEqual(overtime);
  });
  it("keeps the hours of leave", () => {
    const draft = returned({
      source: "LEAVE",
      leaveType: "PERSONAL",
      partial: { ...morning, minutes: 180 },
    });
    expect(leavePayload(draft)).toMatchObject({ partial: morning });
    expect(leavePayload(draft).partial).not.toHaveProperty("minutes");
    expect(leavePayload({ ...draft, to: "2026-12-25" })).not.toHaveProperty(
      "partial",
    );
  });
});

describe("what is still missing", () => {
  const facts = {
    day: day(),
    fixReady: true,
    leaveDays: 0,
    reasonRequired: true,
    fileRequired: false,
  };
  const chosen = { ...EMPTY, from: "2026-12-28", to: "2026-12-28" };
  it("asks for one thing at a time, in the order of the form", () => {
    expect(missingOf("OFFSITE", EMPTY, facts)).toBe("days");
    expect(missingOf("OFFSITE", chosen, facts)).toBe("location");
    const placed = { ...chosen, location: "Bang Na" };
    expect(missingOf("OFFSITE", placed, facts)).toBe("reason");
    expect(missingOf("OFFSITE", { ...placed, reason: "x" }, facts)).toBeNull();
    expect(
      missingOf("OFFSITE", { ...chosen, place: "HOME", reason: "x" }, facts),
    ).toBeNull();
  });
  it("wants a certificate or a longer reason from three days of sick leave", () => {
    const sick = { ...chosen, leaveType: "SICK" as const, reason: "Fever" };
    const three = { ...facts, leaveDays: 3 };
    expect(missingOf("LEAVE", sick, facts)).toBeNull();
    expect(missingOf("LEAVE", sick, three)).toBe("certificate");
    expect(
      missingOf("LEAVE", { ...sick, certificateLater: true }, three),
    ).toBeNull();
    expect(
      missingOf("LEAVE", { ...sick, reason: "High fever, in bed" }, three),
    ).toBeNull();
  });
  it("does not move a holiday to a day off", () => {
    const moved = { ...chosen, holiday: "2027-01-01", reason: "x" };
    expect(missingOf("HOLIDAY_CHANGE", moved, facts)).toBeNull();
    expect(
      missingOf("HOLIDAY_CHANGE", moved, {
        ...facts,
        day: day({ kind: "OFF" }),
      }),
    ).toBe("workday");
  });
  it("counts the days before a reason is written, and sends the real one", () => {
    const draft = { ...chosen, reason: "  Trip  " };
    expect(leavePayload(EMPTY, true).reason.length).toBeGreaterThan(9);
    expect(leavePayload(draft).reason).toBe("Trip");
  });
});
