import { describe, expect, it } from "vitest";

import { projectIsometricPoint } from "./isometricGeometry";

describe("isometric geometry", () => {
  it("projects plan coordinates consistently", () => {
    expect(projectIsometricPoint({ x: 10, y: 4, z: 3 })).toEqual({
      x: 6,
      y: 4,
    });
  });
});
