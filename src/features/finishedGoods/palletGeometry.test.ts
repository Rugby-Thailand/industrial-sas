import { describe, expect, it } from "vitest";

import {
  palletPlacementIssue,
  projectPalletPoint,
  validDimensions,
  type OccupiedPallet,
} from "./palletGeometry";

const dimensions = { widthMm: 1_200, depthMm: 1_000, heightMm: 1_400 };
const area = { widthMm: 3_000, depthMm: 3_000, heightMm: 3_000 };
const origin = { xMm: 0, yMm: 0, rotation: 0 } as const;

describe("pallet placement geometry", () => {
  it.each([NaN, Infinity, -Infinity, 0, -100, 100_000_001])(
    "rejects invalid size %s",
    (widthMm) => {
      expect(validDimensions({ ...dimensions, widthMm })).toBe(false);
      expect(
        palletPlacementIssue({ ...dimensions, widthMm }, area, origin, []),
      ).toBe("dimensions");
    },
  );

  it("allows an exact fit and touching occupied edges", () => {
    const other: OccupiedPallet = {
      ...dimensions,
      id: "other",
      label: "Other",
      xMm: 1_200,
      yMm: 0,
      status: "STORED",
    };
    expect(
      palletPlacementIssue(dimensions, area, origin, [other]),
    ).toBeUndefined();
    expect(
      palletPlacementIssue(dimensions, dimensions, origin, []),
    ).toBeUndefined();
  });

  it.each(["STORED", "RESERVED"] as const)(
    "detects %s collisions",
    (status) => {
      const other: OccupiedPallet = {
        ...dimensions,
        id: "other",
        label: "Other",
        xMm: 1_100,
        yMm: 0,
        status,
      };
      expect(palletPlacementIssue(dimensions, area, origin, [other])).toBe(
        "overlap",
      );
    },
  );

  it("respects the rotated footprint, boundary, and height", () => {
    const narrowArea = { widthMm: 1_000, depthMm: 1_200, heightMm: 1_400 };
    expect(palletPlacementIssue(dimensions, narrowArea, origin, [])).toBe(
      "boundary",
    );
    expect(
      palletPlacementIssue(
        dimensions,
        narrowArea,
        { ...origin, rotation: 90 },
        [],
      ),
    ).toBeUndefined();
    expect(
      palletPlacementIssue(
        { ...dimensions, heightMm: 3_001 },
        area,
        origin,
        [],
      ),
    ).toBe("height");
    expect(
      palletPlacementIssue(dimensions, area, { ...origin, xMm: NaN }, []),
    ).toBe("boundary");
  });

  it("distinguishes vertically separate rack levels", () => {
    const other: OccupiedPallet = {
      ...dimensions,
      id: "below",
      label: "Below",
      xMm: 0,
      yMm: 0,
      zMm: 0,
      status: "STORED",
    };
    expect(
      palletPlacementIssue(dimensions, area, { ...origin, zMm: 1_500 }, [
        other,
      ]),
    ).toBeUndefined();
  });

  it.each([
    [0, { x: 200, y: -100 }],
    [1, { x: 100, y: 200 }],
    [2, { x: -200, y: 100 }],
    [3, { x: -100, y: -200 }],
  ])("turns the plan with camera quarter-turn %s", (rotation, point) => {
    expect(projectPalletPoint(200, -100, 0, rotation, true)).toEqual(point);
  });
});
