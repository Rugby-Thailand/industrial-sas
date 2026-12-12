// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DAY_BANDS, daysStep, pctBands, pctStep } from "./mapScale";

describe("space map scale", () => {
  it("steps floor use at 20, 50, nearly full and full", () => {
    const steps = [0, 19.9, 20, 49.9, 50, 84.9, 85, 94.9, 95, 100].map((pct) =>
      pctStep(pct, 95),
    );
    expect(steps).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("puts often-full days on steps 1–4: none, 1–4, 5–9, 10+", () => {
    expect([0, 1, 4, 5, 9, 10, 30].map(daysStep)).toEqual([
      1, 2, 2, 3, 3, 4, 4,
    ]);
    expect(DAY_BANDS).toEqual([
      { step: 1, from: 0, to: 0 },
      { step: 2, from: 1, to: 4 },
      { step: 3, from: 5, to: 9 },
      { step: 4, from: 10, to: null },
    ]);
  });

  it("follows the full setting and drops the bands it leaves empty", () => {
    expect(pctBands(95)).toEqual([
      { step: 0, from: 0, to: 19 },
      { step: 1, from: 20, to: 49 },
      { step: 2, from: 50, to: 84 },
      { step: 3, from: 85, to: 94 },
      { step: 4, from: 95, to: null },
    ]);
    expect(pctBands(80).map(({ step }) => step)).toEqual([0, 1, 2, 4]);
    expect(pctStep(82, 80)).toBe(4);
    expect(pctBands(50)).toEqual([
      { step: 0, from: 0, to: 19 },
      { step: 1, from: 20, to: 49 },
      { step: 4, from: 50, to: null },
    ]);
  });
});
