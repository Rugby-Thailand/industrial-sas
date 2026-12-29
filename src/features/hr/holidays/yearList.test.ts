import { describe, expect, it } from "vitest";

import {
  OFFICE_WEEK,
  UNKNOWN_WEEK,
} from "../../../../convex/model/hr/thaiHolidays";
import {
  chooseFrom,
  countDays,
  daysToSave,
  isStart,
  placed,
  problemOf,
  startList,
  type Holiday,
  type ListDay,
} from "./yearList";

const holiday = (date: string, name: string, nameEn?: string): Holiday => ({
  id: `${date} ${name}`,
  date,
  name,
  ...(nameEn === undefined ? {} : { nameEn }),
});
const saved = (days: readonly ListDay[], week = OFFICE_WEEK) =>
  daysToSave(days, week).map((day) => `${day.date.slice(5)} ${day.name}`);
const change = (
  days: readonly ListDay[],
  key: string,
  patch: Partial<ListDay>,
) => days.map((day) => (day.key === key ? { ...day, ...patch } : day));

describe("an empty year with no last year", () => {
  const days = startList(2027, [], []);

  it("starts with the usual public holidays and their substitute days", () => {
    expect(countDays(days, OFFICE_WEEK)).toBe(18);
    expect(saved(days)).toEqual(
      expect.arrayContaining([
        "02-22 ชดเชยวันมาฆบูชา",
        "05-03 ชดเชยวันแรงงานแห่งชาติ",
        "07-19 ชดเชยวันอาสาฬหบูชา",
        "12-31 วันสิ้นปี",
      ]),
    );
    expect(problemOf(days, 2027, OFFICE_WEEK)).toBeNull();
    // Khao Phansa is offered, not chosen.
    expect(days.find((day) => day.key === "khaoPhansa")).toMatchObject({
      on: false,
      base: "2027-07-19",
    });
  });

  it("moves a substitute day on when its place is a holiday too", () => {
    const both = change(days, "khaoPhansa", { on: true });
    expect(placed(both, OFFICE_WEEK).get("asanha")).toBe("2027-07-20");
    expect(problemOf(both, 2027, OFFICE_WEEK)).toBeNull();
  });

  it("keeps the day itself where people work on Saturdays", () => {
    const six = { complete: true, people: [12, 12, 12, 12, 12, 12, 0] };
    const own = saved(days, six);
    // Saturday 1 May stays; Sundays still move, to a day people work.
    expect(own).toContain("05-01 วันแรงงานแห่งชาติ");
    expect(own).toContain("02-22 ชดเชยวันมาฆบูชา");
    // Somebody may still move it.
    expect(saved(change(days, "labour", { move: true }), six)).toContain(
      "05-03 ชดเชยวันแรงงานแห่งชาติ",
    );
  });

  it("moves nothing by itself while it is not known who works", () => {
    expect(saved(days, UNKNOWN_WEEK).join()).not.toContain("ชดเชย");
  });

  it("keeps the day itself when asked to", () => {
    const kept = change(days, "labour", { move: false });
    expect(saved(kept)).toContain("05-01 วันแรงงานแห่งชาติ");
    expect(countDays(kept, OFFICE_WEEK)).toBe(18);
  });
});

it("asks for a date by the moon that nobody has confirmed, and never fills it in", () => {
  const days = startList(2028, [], []);
  expect(days.filter((day) => day.base === "").map((day) => day.key)).toEqual([
    "makha",
    "visakha",
    "asanha",
    "khaoPhansa",
  ]);
  expect(problemOf(days, 2028, OFFICE_WEEK)).toMatchObject({
    kind: "DATE",
    day: { key: "makha" },
  });
  expect(countDays(days, OFFICE_WEEK)).toBe(15);
});

describe("a year made from last year's list", () => {
  const last = [
    holiday("2026-01-01", "ปีใหม่", "New Year"),
    holiday("2026-01-02", "หยุดพิเศษ"),
    holiday("2026-03-03", "มาฆบูชา"),
    holiday("2026-06-01", "ชดเชยวันวิสาขบูชา"),
    holiday("2026-08-20", "วันก่อตั้งบริษัท"),
    holiday("2026-12-07", "หยุดชดเชย"),
  ];
  const days = startList(2027, [], last);

  it("finds each holiday's day this year, and keeps the company's own", () => {
    expect(saved(days)).toEqual([
      "01-01 ปีใหม่",
      // 2 January 2027 is a Saturday.
      "01-04 ชดเชยหยุดพิเศษ",
      "02-22 ชดเชยมาฆบูชา",
      "05-20 วันวิสาขบูชา",
      "08-20 วันก่อตั้งบริษัท",
      "12-06 ชดเชยวันพ่อแห่งชาติ",
    ]);
    expect(countDays(days, OFFICE_WEEK)).toBe(6);
  });

  it("offers the other public holidays, and both quick starts", () => {
    expect(days.filter((day) => !day.on)).toHaveLength(15);
    expect(isStart(days, "LAST")).toBe(true);
    const all = chooseFrom(days, "PUBLIC");
    expect(countDays(all, OFFICE_WEEK)).toBe(18);
    expect(isStart(all, "PUBLIC")).toBe(true);
  });
});

it("leaves a saved year as it is and does not offer its holidays twice", () => {
  const list = [
    holiday("2027-01-01", "ปีใหม่"),
    holiday("2027-05-03", "ชดเชยวันแรงงาน"),
    holiday("2027-07-19", "ชดเชยวันอาสาฬหบูชา"),
  ];
  const days = startList(2027, list, [holiday("2026-05-01", "วันแรงงาน")]);
  expect(saved(days)).toEqual([
    "01-01 ปีใหม่",
    "05-03 ชดเชยวันแรงงาน",
    "07-19 ชดเชยวันอาสาฬหบูชา",
  ]);
  const offered = days.filter((day) => !day.on).map((day) => day.key);
  expect(offered).not.toContain("labour");
  expect(offered).not.toContain("asanha");
  expect(offered).toContain("khaoPhansa");
});

it("says what is wrong with a line before it can be saved", () => {
  const days = startList(2027, [holiday("2027-01-01", "ปีใหม่")], []);
  const key = days[0]!.key;
  const wrong = (patch: Partial<ListDay>) =>
    problemOf(change(days, key, patch), 2027, OFFICE_WEEK)?.kind;
  expect(wrong({ name: " " })).toBe("NAME");
  expect(wrong({ base: "" })).toBe("DATE");
  expect(wrong({ base: "2028-01-03" })).toBe("YEAR");
  expect(
    problemOf(
      change(days, "chakri", { on: true, base: "2027-01-01" }),
      2027,
      OFFICE_WEEK,
    ),
  ).toMatchObject({ kind: "TWICE", date: "2027-01-01" });
});
