import { describe, expect, it } from "vitest";
import { compileLayout } from "../../../../convex/model/storageMap/language";
import { fg1 } from "../../../../convex/model/storageMap/layouts/fg1";
import { sampleOdd } from "../../../../convex/model/storageMap/layouts/sample-odd";
import { sampleRacks } from "../../../../convex/model/storageMap/layouts/sample-racks";
import { project } from "./camera";
import type { MapModel } from "./model";
import { floorPoint, palletAt, placeAt } from "./picking";
import {
  fittedCamera,
  lensFor,
  lookWith,
  modelOf,
  palletAtSeat,
  sceneOf,
} from "./testScene";

/** What the map finds on top of the middle of a place. */
function found(model: MapModel, view: "2d" | "3d", code: string) {
  const lens = lensFor(model)(fittedCamera(model, view));
  const node = model.nodeOf(code)!;
  const [x, y] = project(lens, ...node.middle, node.box[5]);
  return model.nodes[placeAt(model, lens, x, y)]?.place;
}

const odd = compileLayout(sampleOdd);
const racks = compileLayout(sampleRacks);

describe("placeAt", () => {
  it("finds every place in 2D, also in turned racks", () => {
    const model = modelOf(sceneOf(odd), { floor: 1, plan: true });
    for (const { code, level, bay } of odd.places) {
      const place = found(model, "2d", code)!;
      // A bay stands for its levels.
      if (level > 0) expect(place.bay).toBe(bay);
      else expect(place.code).toBe(code);
    }
  });
  it("finds places and turned shelves in 3D", () => {
    const model = modelOf(sceneOf(odd), { floor: 1 });
    const top = Math.max(...odd.places.map(({ level }) => level));
    const seen = odd.places.filter(({ level }) => level === 0 || level === top);
    expect(seen.some(({ turn }) => turn)).toBe(true);
    for (const { code } of seen)
      expect(found(model, "3d", code)?.code).toBe(code);
  });
  it("takes the upper floor when it lies over the lower one", () => {
    const model = modelOf(sceneOf(racks));
    for (const { code } of racks.places.filter(({ floor }) => floor === 2))
      expect(found(model, "3d", code)?.code).toBe(code);
    expect(found(model, "3d", "A-02-1")?.code).not.toBe("A-02-1");
  });
  it("leaves out floors that are not shown", () => {
    const model = modelOf(sceneOf(racks), { floor: 1 });
    for (const { floor, code } of racks.places)
      if (code.startsWith("DOCK") || floor === 2)
        expect(found(model, "3d", code)?.floor ?? 1).toBe(1);
    expect(found(model, "3d", "DOCK-03")?.code).toBe("DOCK-03");
  });
  it("finds nothing beside the building", () => {
    const model = modelOf(sceneOf(odd), { floor: 1 });
    const lens = lensFor(model)(fittedCamera(model, "3d"));
    expect(placeAt(model, lens, 2, 2)).toBe(-1);
  });
});

describe("palletAt", () => {
  it("tells the pallets of one place apart", () => {
    const code = "FG1-L03";
    const pallets = [0, 1, 2, 3].map((c) => palletAtSeat(`p${c}`, c));
    pallets.push(palletAtSeat("top", 0, 1));
    const model = modelOf(
      sceneOf(compileLayout(fg1), [[code, lookWith(pallets)]]),
      { floor: 1 },
    );
    const lens = lensFor(model)(fittedCamera(model, "3d"));
    const node = model.nodeOf(code)!;
    const at = (id: string) => {
      const { box } = node.standing.find(({ pallet }) => pallet.id === id)!;
      const [x, y] = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2];
      return palletAt(node, lens, ...project(lens, x, y, box[5]))?.id;
    };
    // The upper pallet hides the one beside its stack.
    for (const id of ["p2", "p3", "top"]) expect(at(id)).toBe(id);
    expect(at("p1")).toBe("top");
    expect(palletAt(node, lens, 2, 2)).toBeNull();
  });
});

describe("floorPoint", () => {
  const model = modelOf(sceneOf(compileLayout(fg1)), { floor: 1, plan: true });
  const lens = lensFor(model)(fittedCamera(model, "2d"));
  const [x, y] = model.nodeOf("FG1-R05")!.box;

  it("jumps to the corner of a place nearby", () => {
    const [sx, sy] = project(lens, x, y, 0);
    const point = floorPoint(model, lens, sx + 3, sy - 3);
    expect(point.x).toBeCloseTo(x, 6);
    expect(point.y).toBeCloseTo(y, 6);
  });
  it("stays where the pointer is otherwise", () => {
    const [sx, sy] = project(lens, x + 1, y + 1.5, 0);
    expect(floorPoint(model, lens, sx, sy).onFloor[0]).toBeCloseTo(x + 1, 6);
  });
});
