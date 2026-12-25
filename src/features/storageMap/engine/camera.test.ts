import { describe, expect, it } from "vitest";
import { compileLayout } from "../../../../convex/model/storageMap/language";
import { fg1 } from "../../../../convex/model/storageMap/layouts/fg1";
import { pd } from "../../../../convex/model/storageMap/layouts/pd";
import { sampleOdd } from "../../../../convex/model/storageMap/layouts/sampleOdd";
import { sampleRacks } from "../../../../convex/model/storageMap/layouts/sampleRacks";
import {
  bestFit,
  between,
  fitted,
  groundAt,
  heldAt,
  lensOf,
  limited,
  project,
  QUARTER,
  zoomedAt,
} from "./camera";
import { fittedCamera, lensFor, modelOf, sceneOf, STAGE } from "./testScene";

const model = modelOf(sceneOf(compileLayout(fg1)), { floor: 1 });
const lens = lensFor(model);

describe.each(["2d", "3d"] as const)("the camera in %s", (view) => {
  const camera = fittedCamera(model, view);

  it("finds the floor again under a point it drew", () => {
    const [sx, sy] = project(lens(camera), 7, 4, 0);
    const [x, y] = groundAt(lens(camera), sx, sy, 0);
    expect(x).toBeCloseTo(7, 6);
    expect(y).toBeCloseTo(4, 6);
  });

  it("keeps the point under the pointer while it zooms", () => {
    const before = groundAt(lens(camera), 400, 300, camera.z);
    const next = zoomedAt(camera, lens, model.bounds(), 0.6, 400, 300);
    const after = groundAt(lens(next), 400, 300, next.z);
    expect(next.span).toBeCloseTo(camera.span * 0.6);
    expect(after[0]).toBeCloseTo(before[0], 4);
    expect(after[1]).toBeCloseTo(before[1], 4);
  });

  it("moves a point of the floor to where the pointer is", () => {
    const point = groundAt(lens(camera), 300, 350, camera.z);
    const next = heldAt(camera, lens, point, 380, 320);
    const [sx, sy] = project(lens(next), point[0], point[1], camera.z);
    expect(sx).toBeCloseTo(380, 0);
    expect(sy).toBeCloseTo(320, 0);
  });
});

describe("fitting", () => {
  it.each([
    ["fg1", fg1],
    ["pd", pd],
    ["odd walls", sampleOdd],
    ["two floors", sampleRacks],
  ])("shows all of %s in both views", (_, define) => {
    const layout = compileLayout(define);
    for (const view of ["2d", "3d"] as const) {
      const whole = modelOf(sceneOf(layout), {
        floor: view === "2d" ? 1 : null,
      });
      const at = lensFor(whole)(fittedCamera(whole, view));
      for (const [x, y, z] of whole.corners()) {
        const [sx, sy] = project(at, x, y, z);
        expect(sx).toBeGreaterThan(0);
        expect(sx).toBeLessThan(STAGE.width);
        expect(sy).toBeGreaterThan(0);
        expect(sy).toBeLessThan(STAGE.height);
      }
    }
  });

  it.each([
    [320, 44],
    [60, 40],
    [40, 30],
  ])("stays finite on a %i×%i canvas", (width, height) => {
    const { w, d } = model.layout;
    const reach = {
      x: w / 2000,
      y: d / 2000,
      radius: Math.hypot(w, d) / 1000,
    };
    const tiny = (at: Parameters<typeof lensOf>[0]) =>
      lensOf(at, { width, height }, reach);
    const bounds = model.bounds();
    const corners = model.corners();
    for (const camera of [
      fitted(tiny, bounds, corners, 0, 0),
      bestFit(tiny, bounds, corners, "3d", 1),
    ]) {
      expect(Number.isFinite(camera.x)).toBe(true);
      expect(Number.isFinite(camera.y)).toBe(true);
      expect(Number.isFinite(camera.z)).toBe(true);
      expect(Number.isFinite(camera.span)).toBe(true);
      expect(camera.span).toBeGreaterThan(0);
    }
  });
});

describe("limits", () => {
  it("stays over the building", () => {
    const camera = fittedCamera(model, "3d");
    const far = limited(
      { ...camera, x: 900, y: -50, span: 9_000 },
      model.bounds(),
    );
    expect(far.x).toBe(model.bounds()[3]);
    expect(far.y).toBe(model.bounds()[1]);
    expect(far.span).toBeLessThan(200);
    expect(limited({ ...camera, span: 0.1 }, model.bounds()).span).toBe(2.5);
  });
  it("turns the short way round and ends exactly there", () => {
    const from = { ...fittedCamera(model, "3d"), yaw: 3.1 };
    const half = between(from, { yaw: -3.1 }, 0.5);
    expect(half.yaw).toBeGreaterThan(3.1);
    expect(between(from, { yaw: QUARTER, x: 2 }, 1)).toMatchObject({
      yaw: QUARTER,
      x: 2,
    });
  });
});
