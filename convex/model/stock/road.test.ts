import { expect, it } from "vitest";

import { businessClock } from "../finishedGoods/dailyHistory";
import { byPart, isPast, roadPart } from "./road";

const BANGKOK = "Asia/Bangkok";
/** 23:30 on 10 December in Bangkok, and still the 10th in London. */
const NOW = Date.parse("2026-12-10T23:30:00+07:00");
const HOUR = 60 * 60 * 1000;
const row = (
  expectedAt: number | null,
  deliveredAt: number | null = null,
  leftAt = NOW - 48 * HOUR,
) => ({ leftAt, expectedAt, deliveredAt });

const MINUTE = 60 * 1000;
const clock = businessClock(BANGKOK, NOW);

it("is late once its minute came, unless it was delivered", () => {
  expect(isPast(NOW, clock, BANGKOK)).toBe(true);
  expect(isPast(NOW + MINUTE, clock, BANGKOK)).toBe(false);
  expect(roadPart(row(NOW), clock, BANGKOK)).toBe("late");
  expect(roadPart(row(NOW - HOUR, NOW), clock, BANGKOK)).toBe("delivered");
  expect(roadPart(row(null), clock, BANGKOK)).toBe("open");
});

it("ends the day where the business is", () => {
  expect(roadPart(row(NOW + HOUR / 4), clock, BANGKOK)).toBe("today");
  expect(roadPart(row(NOW + HOUR), clock, BANGKOK)).toBe("later");
  expect(roadPart(row(NOW + HOUR), businessClock("UTC", NOW), "UTC")).toBe(
    "today",
  );
});

it("has the late ones first, and of each part who waits longest", () => {
  const rows = [
    row(null, null, NOW - 3),
    row(NOW - 1, NOW - 5),
    row(NOW + 30 * HOUR),
    row(NOW - HOUR),
    row(null, NOW - 9),
    row(NOW + MINUTE),
    row(NOW - 2 * HOUR),
    row(null, null, NOW - 7),
  ];
  expect(
    byPart(rows, clock, BANGKOK).map(({ part, rows: own }) => [
      part,
      own.map((one) => rows.indexOf(one)),
    ]),
  ).toEqual([
    ["late", [6, 3]],
    ["today", [5]],
    ["later", [2]],
    ["open", [7, 0]],
    ["delivered", [4, 1]],
  ]);
  expect(byPart([], clock, BANGKOK)).toEqual([]);
});
