import { describe, expect, it } from "vitest";

import { isLow, lastsDays, usedADay, wantedOf } from "./ordering";

describe("how long stock lasts", () => {
  it("counts what left over eight weeks", () => {
    expect(
      usedADay([
        { kind: "SHIPPED", pieces: -400 },
        { kind: "USED", pieces: -100 },
        { kind: "SENT_TO_BUILDING", pieces: -60 },
        { kind: "WRITTEN_OFF", pieces: -999 },
        { kind: "RECEIVED", pieces: 999 },
      ]),
    ).toBe(10);
    expect(usedADay([])).toBe(0);
  });
  it("does not guess when hardly anything leaves", () => {
    expect(lastsDays(105, 10)).toBe(10);
    expect(lastsDays(105, 0.4)).toBeNull();
  });
});

describe("how much to order", () => {
  const level = { least: 300, here: 120, coming: 0, perPallet: 100 };
  it("is up to twice the minimum, in full pallets", () => {
    expect(wantedOf(level)).toBe(500);
    expect(wantedOf({ ...level, orderUpTo: 400 })).toBe(300);
    expect(wantedOf({ ...level, perPallet: undefined })).toBe(480);
  });
  it("counts what is coming, and is never below nothing", () => {
    expect(wantedOf({ ...level, coming: 400 })).toBe(100);
    expect(wantedOf({ ...level, coming: 900 })).toBe(0);
  });
  it("starts below the minimum", () => {
    expect(isLow({ least: 300, here: 299 })).toBe(true);
    expect(isLow({ least: 300, here: 300 })).toBe(false);
  });
});
