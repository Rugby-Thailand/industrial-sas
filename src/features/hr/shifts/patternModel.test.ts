import { describe, expect, it } from "vitest";

import {
  cycleName,
  daysAllowed,
  dealt,
  freeName,
  nextCrew,
  nextSlot,
  OUT,
  shiftByOf,
  slotOn,
  startingPoints,
  usualCrews,
  type SavedPattern,
  type Slot,
} from "./patternModel";
import type { ShiftRow } from "./types";

const shift = (id: string, startTime: string): ShiftRow => ({
  id,
  code: id,
  name: id,
  color: "sky",
  status: "ACTIVE",
  startTime,
  endTime: "00:00",
  endsNextDay: false,
  breakMinutes: 0,
  version: 1,
});
const am = shift("am", "08:00");
const pm = shift("pm", "20:00");
const TWO: readonly Slot[] = ["am", "am", "pm", "pm", null, null];

describe("starting points", () => {
  it("offers 2-2-2 and 6-1 from the shifts there are", () => {
    expect(startingPoints([pm, am])).toEqual([
      TWO,
      ["am", "am", "am", "am", "am", "am", null],
    ]);
    expect(startingPoints([am])).toEqual([
      ["am", "am", "am", "am", "am", "am", null],
    ]);
    expect(startingPoints([pm])).toEqual([
      ["pm", "pm", "pm", "pm", "pm", "pm", null],
    ]);
    expect(startingPoints([])).toEqual([]);
  });
});

describe("names of cycles", () => {
  const name = (slots: readonly Slot[]) =>
    cycleName(slots, (slot) => slot ?? "off");
  it("names runs of the same day, within what the server takes", () => {
    expect(name(TWO)).toBe("am 2 · pm 2 · off 2");
    const busy = Array.from({ length: 62 }, (_, i) => (i % 2 ? "am" : "pm"));
    expect(name(busy).length).toBeLessThanOrEqual(110);
  });
  it("numbers a name another cycle already has", () => {
    const taken = (value: string) =>
      ({ name: value, slots: [] }) as unknown as SavedPattern;
    expect(freeName("A", [])).toBe("A");
    expect(freeName("A", [taken("a"), taken("A (2)")])).toBe("A (3)");
  });
});

describe("crews", () => {
  it("three crews of 2-2-2 always have one on each shift", () => {
    expect(usualCrews(TWO)).toBe(3);
    for (let day = 1; day <= 14; day += 1) {
      const date = `2027-01-${String(day).padStart(2, "0")}`;
      const doing = [0, 1, 2].map((crew) =>
        slotOn(TWO, "2027-01-01", date, shiftByOf(crew, 3, TWO.length)),
      );
      expect(new Set(doing)).toEqual(new Set(["am", "pm", null]));
    }
  });
  it("a cycle of one shift needs one crew", () => {
    expect(usualCrews(["am", "am", null])).toBe(1);
  });
  it("never starts two crews on the same day of a round", () => {
    for (const round of [6, 7, 8, 14, 21])
      for (let crews = 1; crews <= 6; crews += 1) {
        const starts = Array.from({ length: crews }, (_, crew) =>
          shiftByOf(crew, crews, round),
        );
        expect(new Set(starts).size).toBe(crews);
        expect(Math.max(...starts)).toBeLessThan(round);
      }
  });
  it("deals people in the order of the list and goes round on a tap", () => {
    const people = ["a", "b", "c", "d"].map((id) => ({ id }));
    expect([...dealt(people, 3).values()]).toEqual([0, 1, 2, 0]);
    expect([0, 1, 2, OUT].map((crew) => nextCrew(crew, 3))).toEqual([
      1,
      2,
      OUT,
      0,
    ]);
  });
});

describe("limits", () => {
  it("allows 62 days, and fewer when there are many people", () => {
    expect(daysAllowed(0)).toBe(62);
    expect(daysAllowed(25)).toBe(62);
    expect(daysAllowed(50)).toBe(31);
  });
  it("a tap on my own day goes through the shifts, then off", () => {
    expect(nextSlot("am", [pm, am])).toBe("pm");
    expect(nextSlot("pm", [pm, am])).toBeNull();
    expect(nextSlot(null, [pm, am])).toBe("am");
  });
});
