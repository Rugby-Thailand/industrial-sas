import { describe, expect, it } from "vitest";
import { planScale } from "./planScale";
const defaults = { zoom: 1, scale: 0.03, screenUnit: 1, availableWidth: 318 };
function agreement(
  result: NonNullable<ReturnType<typeof planScale>>,
  input: typeof defaults,
) {
  expect(result.linePixels).toBe(
    result.millimetres * ((input.scale * input.zoom) / input.screenUnit),
  );
  const [number, unit] = result.label.split(" ");
  expect(Number(number)).toBeGreaterThan(0);
  expect(Number(number) * (unit === "m" ? 1000 : 1)).toBeCloseTo(
    result.millimetres,
    12,
  );
  expect(result.linePixels + 10).toBeLessThanOrEqual(input.availableWidth);
  expect(result.label.length * 7 + 8).toBeLessThanOrEqual(input.availableWidth);
}
describe("normal-flow plan ruler", () => {
  it.each([1, 1.25, 2, 4, 8])(
    "keeps the nominal distance when it fits at %sx",
    (zoom) => {
      const input = { ...defaults, zoom };
      const result = planScale(input)!;
      expect(result.millimetres).toBe(5000 / 2 ** Math.ceil(Math.log2(zoom)));
      expect(result.label).toBe(`${result.millimetres / 1000} m`);
      agreement(result, input);
    },
  );
  it.each([
    { scale: 0.3, availableWidth: 318 }, // 1m floor at ~300px
    { scale: 300, availableWidth: 318 }, // 1mm floor at ~300px
    { scale: 0.3, availableWidth: 80 },
    { scale: 0.03, availableWidth: 70 },
  ])(
    "halves only as needed for small geometry/narrow measured rows (%j)",
    (values) => {
      const input = { ...defaults, ...values };
      const result = planScale(input)!;
      expect(result).not.toBeNull();
      expect(Number.isInteger(Math.log2(5000 / result.millimetres))).toBe(true);
      agreement(result, input);
    },
  );
  it("keeps fractional scale distance exact instead of rounding 312.5mm to0.313m", () => {
    const input = { ...defaults, scale: 0.3, availableWidth: 120 };
    const result = planScale(input)!;
    expect(result.millimetres).toBe(312.5);
    expect(result.label).toBe("0.3125 m");
    agreement(result, input);
  });
  it.each(["zoom", "scale", "screenUnit", "availableWidth"] as const)(
    "omits invalid/unmeasured %s rather than showing a fabricated ruler",
    (key) => {
      for (const value of [0, -1, NaN, Infinity, -Infinity])
        expect(planScale({ ...defaults, [key]: value })).toBeNull();
      expect(planScale({ ...defaults, availableWidth: undefined })).toBeNull();
    },
  );
  it("omits the annotation if neither a truthful label nor the bounded exact line can fit", () => {
    expect(planScale({ ...defaults, availableWidth: 20 })).toBeNull();
    expect(planScale({ ...defaults, scale: 1e100 })).toBeNull();
  });
});
