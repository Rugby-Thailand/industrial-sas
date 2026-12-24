import { describe, expect, it } from "vitest";

import {
  projectIsometricPoint,
  unprojectIsometricDelta,
} from "./isometricGeometry";

describe("isometric geometry", () => {
  it("projects plan coordinates consistently", () => {
    expect(projectIsometricPoint({ x: 10, y: 4, z: 3 })).toEqual({
      x: 6,
      y: 4,
    });
  });

  it("converts a pointer drag back to the floor grid", () => {
    const projectedStart = projectIsometricPoint({ x: 0, y: 0, z: 0 });
    const projectedEnd = projectIsometricPoint({ x: 24, y: 12, z: 0 });

    expect(
      unprojectIsometricDelta(
        {
          x: projectedEnd.x - projectedStart.x,
          y: projectedEnd.y - projectedStart.y,
        },
        0.012,
      ),
    ).toEqual({ x: 2_000, y: 1_000 });
  });
});
