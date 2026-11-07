import { expect, it } from "vitest";
import { floorOffsetFillsBase } from "./floorOffsetPresentation";

const full = {
  widthMm: 10000,
  depthMm: 8000,
  baseWidthMm: 10000,
  baseDepthMm: 8000,
  offsetXMm: 0,
  offsetYMm: 0,
};
it("describes only an exact full positive base at zero offsets, without inferring from clamping", () => {
  expect(floorOffsetFillsBase(full)).toBe(true);
  for (const patch of [
    { widthMm: 9999 },
    { depthMm: 7999 },
    { widthMm: 10001 },
    { offsetXMm: 1 },
    { offsetYMm: 1 },
    { offsetXMm: -1 },
    { offsetXMm: NaN },
    { offsetYMm: Infinity },
  ])
    expect(floorOffsetFillsBase({ ...full, ...patch })).toBe(false);
});
it.each([0, -1, NaN, Infinity, -Infinity])(
  "never explains invalid or unmeasured dimensions as a full base (%s)",
  (value) => {
    expect(
      floorOffsetFillsBase({ ...full, widthMm: value, baseWidthMm: value }),
    ).toBe(false);
    expect(
      floorOffsetFillsBase({ ...full, depthMm: value, baseDepthMm: value }),
    ).toBe(false);
    for (const key of [
      "widthMm",
      "depthMm",
      "baseWidthMm",
      "baseDepthMm",
    ] as const)
      expect(floorOffsetFillsBase({ ...full, [key]: value })).toBe(false);
  },
);
