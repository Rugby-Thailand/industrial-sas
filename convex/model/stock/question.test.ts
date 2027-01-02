import { describe, expect, it } from "vitest";

import {
  asksAt,
  byDay,
  leavesAt,
  QUESTION_BUTTON,
  questionText,
  TO_UNDO_MS,
} from "./question";

const BANGKOK = "Asia/Bangkok";
const at = (text: string) => Date.parse(`${text}+07:00`);

describe("when a customer is asked", () => {
  it.each([
    ["2026-12-10T08:00:00", "2026-12-10T08:00:00"],
    ["2026-12-10T19:59:59", "2026-12-10T19:59:59"],
    ["2026-12-10T20:00:00", "2026-12-11T08:00:00"],
    ["2026-12-31T23:30:00", "2027-01-01T08:00:00"],
    ["2026-12-10T00:00:00", "2026-12-10T08:00:00"],
    ["2026-12-10T07:59:59", "2026-12-10T08:00:00"],
  ])("at %s it is %s", (from, asked) => {
    expect(byDay(at(from), BANGKOK)).toBe(at(asked));
  });

  it("is a minute after 'Delivered', and else when it should be there", () => {
    const [deliveredAt, expectedAt] = [
      at("2026-12-10T10:00:00"),
      at("2026-12-10T15:00:00"),
    ];
    expect(asksAt({ deliveredAt, expectedAt }, BANGKOK)).toBe(
      deliveredAt + TO_UNDO_MS,
    );
    expect(asksAt({ deliveredAt: null, expectedAt }, BANGKOK)).toBe(expectedAt);
    expect(asksAt({ deliveredAt: null, expectedAt: null }, BANGKOK)).toBeNull();
    // The minute goes over the last moment of the day.
    const late = at("2026-12-10T19:59:30");
    expect(asksAt({ deliveredAt: late, expectedAt }, BANGKOK)).toBe(
      at("2026-12-11T08:00:00"),
    );
  });
});

it("leaves a minute to put something right when its time is over", () => {
  const now = at("2026-12-10T10:00:00");
  expect(leavesAt(now + 1, now, BANGKOK)).toBe(now + 1);
  expect(leavesAt(now, now, BANGKOK)).toBe(now);
  expect(leavesAt(now - 1, now, BANGKOK)).toBe(now + TO_UNDO_MS);
  const late = at("2026-12-10T19:59:30");
  expect(leavesAt(now, late, BANGKOK)).toBe(at("2026-12-11T08:00:00"));
});

it("says what it is about in two languages, within LINE's limits", () => {
  const text = questionText({ number: `S-${"9".repeat(12)}`, pallets: 99_999 });
  expect(text).toContain("S-999999999999");
  expect(text).toContain("99999 พาเลท");
  expect(text).toContain("Did everything arrive? If not, write it here.");
  expect(text.length).toBeLessThanOrEqual(160);
  expect(QUESTION_BUTTON.length).toBeLessThanOrEqual(20);
});
