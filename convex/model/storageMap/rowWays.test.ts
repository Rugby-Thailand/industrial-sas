import { describe, expect, it } from "vitest";
import { compileLayout, type CompiledLayout } from "./language";
import { fg1 } from "./layouts/fg1";
import { mainHall } from "./layouts/mainHall";
import { pd } from "./layouts/pd";
import { sampleOdd } from "./layouts/sampleOdd";
import { sampleRacks } from "./layouts/sampleRacks";
import { sb } from "./layouts/sb";
import { cornersOf, inRing, type Outlined } from "./shape";
import { wayInto, type MapPoint } from "./palletWay";
import { waysToRow } from "./rowWays";

/** What the server sends of the row, and the phone on from there. */
function wayForPallet(
  layout: CompiledLayout,
  code: string,
  taken?: ReadonlySet<string>,
) {
  const ways = waysToRow(layout, code);
  return ways && wayInto(ways, code, taken);
}

const hall = compileLayout(mainHall);
const odd = compileLayout(sampleOdd);

interface Shape {
  readonly ring: readonly MapPoint[];
  /** Left, top, right and bottom, a metre further out. */
  readonly around: readonly [number, number, number, number];
  readonly name: string;
  readonly row?: string;
}
function shapeOf(of: Outlined, name: string, row?: string): Shape {
  const ring = cornersOf(of).map(([x, y]): MapPoint => [x / 1000, y / 1000]);
  const xs = ring.map(([x]) => x);
  const ys = ring.map(([, y]) => y);
  return {
    ring,
    around: [
      Math.min(...xs) - 1,
      Math.min(...ys) - 1,
      Math.max(...xs) + 1,
      Math.max(...ys) + 1,
    ],
    name,
    ...(row === undefined ? {} : { row }),
  };
}

/** Metres from a point to the nearest edge of something, or 0 inside it. */
function gapTo({ ring }: Shape, [x, y]: MapPoint) {
  if (inRing(ring, x, y)) return 0;
  return Math.min(
    ...ring.map(([a, b], i) => {
      const [u, v] = ring[(i + 1) % ring.length]!;
      const t =
        ((x - a) * (u - a) + (y - b) * (v - b)) / ((u - a) ** 2 + (v - b) ** 2);
      const at = Math.min(1, Math.max(0, t));
      return Math.hypot(x - a - at * (u - a), y - b - at * (v - b));
    }),
  );
}
const isNear = ({ around: [a, b, c, d] }: Shape, [x, y]: MapPoint) =>
  x > a && x < c && y > b && y < d;

function pointsAlong(way: readonly MapPoint[]) {
  return way.slice(1).flatMap(([x, y], i) => {
    const [a, b] = way[i]!;
    const steps = Math.ceil(Math.hypot(x - a, y - b) / 0.2);
    return Array.from({ length: steps }, (_, n): MapPoint => [
      a + ((x - a) * n) / steps,
      b + ((y - b) * n) / steps,
    ]);
  });
}

/** Every fault in the way to every spot of a building, in words. */
function faultsOf(layout: CompiledLayout) {
  const faults: string[] = [];
  const without: string[] = [];
  for (const { n } of layout.floors) {
    const areas = layout.areas.filter(({ floor }) => floor === n);
    const doors = areas
      .filter(({ kind }) => kind === "door")
      .map((door) => shapeOf(door, "door"));
    const solid = areas
      .filter(({ kind }) => kind !== "aisle" && kind !== "door")
      .map((area) => shapeOf(area, area.kind));
    const spots = layout.places
      .filter(({ floor, level }) => floor === n && level < 2)
      .map((spot) => shapeOf(spot, spot.code, spot.group));
    /** The spots of a row share most of their way, which is looked at once. */
    const looked = new Set<string>();
    for (const place of layout.places) {
      if (place.floor !== n) continue;
      const way = wayForPallet(layout, place.code);
      if (!way) {
        without.push(place.code);
        continue;
      }
      const say = (fault: string) => faults.push(`${place.code} ${fault}`);
      if (!doors.some((door) => gapTo(door, way[0]!) < 0.001))
        say("does not start in a door of its floor");
      if (gapTo(shapeOf(place, ""), way.at(-1)!) > 0)
        say("does not end on the spot");
      for (const point of pointsAlong(way)) {
        const at = `${place.group} ${point}`;
        if (looked.has(at)) continue;
        looked.add(at);
        const own = (one: Shape, gap: number) =>
          one.row === place.group &&
          isNear(one, point) &&
          gapTo(one, point) <= gap;
        // Where its row stands there is room for what stands in it.
        if (spots.some((one) => own(one, 0))) continue;
        const enters = spots.some((one) => own(one, 0.65));
        const hit = [
          ...solid,
          // It comes in between the rows on both sides of its own.
          ...(enters ? [] : spots.filter(({ row }) => row !== place.group)),
        ].find((one) => isNear(one, point) && gapTo(one, point) < 0.45);
        if (!hit) continue;
        say(`has no room at ${point.map((m) => m.toFixed(1))}: ${hit.name}`);
        break;
      }
    }
  }
  return { faults, without };
}

describe("the way of a pallet to its spot", () => {
  it("has room for a pallet to every spot on the ground floor of the hall", () => {
    const { faults, without } = faultsOf(hall);
    expect(faults).toEqual([]);
    expect(without.filter((code) => code.startsWith("F1-"))).toEqual([]);
    // A desk stands right in front of this row. It is reached from its other
    // end, and nothing is said once something stands there.
    expect(wayForPallet(hall, "F1-L12-1")).not.toBeNull();
    expect(wayForPallet(hall, "F1-L12-1", new Set(["F1-L12-3"]))).toBeNull();
  });

  it("uses the door that a pallet fits through, and says nothing where it fits nowhere", () => {
    const { faults } = faultsOf(odd);
    expect(faults).toEqual([]);
    // One door opens right behind a row; the other one is in the side wall.
    for (const { code } of odd.places)
      expect(wayForPallet(odd, code)?.[0]?.[0] ?? 38).toBeGreaterThan(37);
    // The aisle between two rows is 0.8 m wide.
    expect(wayForPallet(odd, "ODD-A-03", new Set(["ODD-A-04"]))).toBeNull();
    expect(wayForPallet(odd, "ODD-A-11")).not.toBeNull();
  });

  it("does not bring a pallet through a door for people", () => {
    const doors = (width: number) => ({
      ...hall,
      areas: hall.areas.map((area) =>
        area.kind === "door"
          ? { ...area, w: Math.min(area.w, width), d: Math.min(area.d, width) }
          : area,
      ),
    });
    expect(wayForPallet(doors(1_200), "F1-L14-7")).not.toBeNull();
    expect(wayForPallet(doors(900), "F1-L14-7")).toBeNull();
  });

  it("goes along the main aisle and into the row, not through the strip beside it", () => {
    const way = wayForPallet(hall, "F1-L14-7")!;
    const spot = hall.places.find(({ code }) => code === "F1-L14-4")!;
    const row = (spot.y + spot.d / 2) / 1000;
    const inside = way.filter(([x]) => x > spot.x / 1000);
    expect(inside).toHaveLength(4);
    for (const [, y] of inside) expect(y).toBeCloseTo(row);
    // It comes from one of the big doors at the ends of the main aisle.
    expect([0, 59.3]).toContainEqual(
      expect.closeTo(Math.max(0, way[0]![1]), 0),
    );
  });

  it("stops before a spot that is taken, and prefers a side that is free", () => {
    const at = (code: string) => {
      const { x, y, w, d } = hall.places.find((one) => one.code === code)!;
      return [(x + w / 2) / 1000, (y + d / 2) / 1000];
    };
    const way = wayForPallet(hall, "F1-L14-7", new Set(["F1-L14-5"]))!;
    expect(way.at(-1)).toEqual(at("F1-L14-4"));
    // Spots 1 and 2 are full: the third is reached from the main aisle.
    const third = wayForPallet(hall, "F1-L16-3", new Set(["F1-L16-1"]))!;
    expect(third.at(-1)).toEqual(at("F1-L16-3"));
    expect(third.at(-2)![0]).toBeGreaterThan(third.at(-1)![0]);
    // From the other end of a row, if the spots there are free.
    const second = wayForPallet(hall, "F1-L2-2", new Set(["F1-L2-1"]))!;
    expect(second.slice(-2)).toEqual([at("F1-L2-3"), at("F1-L2-2")]);
    const full = new Set(["F1-L2-1", "F1-L2-3"]);
    expect(wayForPallet(hall, "F1-L2-2", full)!.at(-1)).not.toEqual(
      at("F1-L2-2"),
    );
    // What is taken in the spot itself is said beside it.
    expect(
      wayForPallet(hall, "F1-L16-1", new Set(["F1-L16-1"]))!.at(-1),
    ).toEqual(at("F1-L16-1"));
  });

  it("is not made up where no door is drawn: other buildings and the upper floor", () => {
    for (const make of [fg1, pd, sb, sampleRacks]) {
      const layout = compileLayout(make);
      for (const { code } of layout.places)
        expect(wayForPallet(layout, code)).toBeNull();
    }
    for (const { code, floor } of hall.places)
      if (floor === 2) expect(wayForPallet(hall, code)).toBeNull();
    expect(wayForPallet(hall, "unknown")).toBeNull();
    expect(wayForPallet({ ...hall, areas: [] }, "F1-L16-3")).toBeNull();
  });
});
