/** Stops and lengths come from the approved preview of the map. */
import { describe, expect, it } from "vitest";
import { compileLayout } from "../../../../convex/model/storageMap/language";
import { mainHall } from "../../../../convex/model/storageMap/layouts/mainHall";
import { fg1 } from "../../../../convex/model/storageMap/layouts/fg1";
import { pd } from "../../../../convex/model/storageMap/layouts/pd";
import { sampleRacks } from "../../../../convex/model/storageMap/layouts/sampleRacks";
import { sampleOdd } from "../../../../convex/model/storageMap/layouts/sampleOdd";
import { loadTest } from "../../../../convex/model/storageMap/layouts/loadTest";
import { inRing, cornersOf } from "../../../../convex/model/storageMap/shape";
import { fromEntrance } from "@/lib/storageLayouts/walk";
import { MOST_STOPS, planRoute } from "./route";

const BUILDINGS = {
  mainHall: {
    layout: compileLayout(mainHall),
    walks: [
      {
        codes: ["F2-L12-2", "F1-L16-3", "F1-L28-5"],
        stops: ["F1-L16-3", "F1-L28-5", "F2-L12-2"],
        metres: 23.366,
      },
      {
        codes: [
          "F2-L9-5",
          "F1-L10-9",
          "F1-L29-5",
          "F2-L5-5",
          "F1-L5-1",
          "F2-L1-32",
        ],
        stops: [
          "F1-L29-5",
          "F1-L10-9",
          "F1-L5-1",
          "F2-L5-5",
          "F2-L9-5",
          "F2-L1-32",
        ],
        metres: 99.131,
      },
    ],
  },
  fg1: {
    layout: compileLayout(fg1),
    walks: [
      {
        codes: ["FG1-R07", "FG1-L05", "FG1-R05"],
        stops: ["FG1-L05", "FG1-R07", "FG1-R05"],
        metres: 26.966,
      },
      {
        codes: [
          "FG1-R08",
          "FG1-L04",
          "FG1-R05",
          "FG1-R09",
          "FG1-L02",
          "FG1-R06",
        ],
        stops: [
          "FG1-R09",
          "FG1-L04",
          "FG1-R08",
          "FG1-R05",
          "FG1-R06",
          "FG1-L02",
        ],
        metres: 45.628,
      },
    ],
  },
  pd: {
    layout: compileLayout(pd),
    walks: [
      {
        codes: ["PD-L3-9", "PD-L8-1", "PD-L5-1"],
        stops: ["PD-L8-1", "PD-L3-9", "PD-L5-1"],
        metres: 63.532,
      },
      {
        codes: [
          "PD-L2-17",
          "PD-L9-12",
          "PD-L4-17",
          "PD-L2-1",
          "PD-L11-12",
          "PD-L4-9",
        ],
        stops: [
          "PD-L2-1",
          "PD-L2-17",
          "PD-L4-9",
          "PD-L4-17",
          "PD-L9-12",
          "PD-L11-12",
        ],
        metres: 76.972,
      },
    ],
  },
  sampleRacks: {
    layout: compileLayout(sampleRacks),
    walks: [
      {
        codes: ["D-08-2", "B-06-2", "D-01-2"],
        stops: ["B-06-2", "D-08-2", "D-01-2"],
        metres: 32.263,
      },
      {
        codes: ["M-03", "B-01-2", "D-02-2", "M-16", "A-04-1", "D-04-1"],
        stops: ["A-04-1", "B-01-2", "D-02-2", "D-04-1", "M-03", "M-16"],
        metres: 43.789,
      },
    ],
  },
  sampleOdd: {
    layout: compileLayout(sampleOdd),
    walks: [
      {
        codes: ["ODD-C-02", "ODD-B-03", "ODD-R-03-1"],
        stops: ["ODD-C-02", "ODD-B-03", "ODD-R-03-1"],
        metres: 52.045,
      },
      {
        codes: [
          "ODD-C-05",
          "ODD-A-12",
          "ODD-R-03-2",
          "ODD-D-05",
          "ODD-A-05",
          "ODD-R-04-2",
        ],
        stops: [
          "ODD-D-05",
          "ODD-C-05",
          "ODD-A-12",
          "ODD-A-05",
          "ODD-R-03-2",
          "ODD-R-04-2",
        ],
        metres: 88.736,
      },
    ],
  },
  loadTest: {
    layout: compileLayout(loadTest),
    walks: [
      {
        codes: ["R19-26B-4", "R08-37A-5", "R15-22B-2"],
        stops: ["R19-26B-4", "R08-37A-5", "R15-22B-2"],
        metres: 175.176,
      },
      {
        codes: [
          "R21-08A-1",
          "R05-39A-3",
          "R16-02B-4",
          "R23-07A-2",
          "R02-35A-3",
          "R17-01A-4",
        ],
        stops: [
          "R05-39A-3",
          "R02-35A-3",
          "R16-02B-4",
          "R17-01A-4",
          "R21-08A-1",
          "R23-07A-2",
        ],
        metres: 254.74,
      },
    ],
  },
};

describe.each(Object.entries(BUILDINGS))("%s", (_, { layout, walks }) => {
  it.each(walks)("walks to $codes", ({ codes, stops, metres }) => {
    const route = planRoute(layout, codes);
    expect(route.stops).toEqual(stops);
    expect(route.metres).toBeCloseTo(metres, 2);
  });
});

describe("planRoute", () => {
  const { layout } = BUILDINGS.fg1;
  it("stays out of the places on the way", () => {
    const { legs } = planRoute(layout, ["FG1-R08", "FG1-L02", "FG1-R05"]);
    const blocked = layout.places.map(cornersOf);
    for (const { points } of legs)
      for (const [x, y] of points)
        expect(blocked.some((ring) => inRing(ring, x * 1000, y * 1000))).toBe(
          false,
        );
  });
  it("visits a spot once and skips what it does not know", () => {
    expect(planRoute(layout, ["FG1-R05", "nothing", "FG1-R05"]).stops).toEqual([
      "FG1-R05",
    ]);
  });
  it("draws no line for none, or for too many stops", () => {
    const { layout: hall } = BUILDINGS.mainHall;
    const codes = hall.places.slice(0, MOST_STOPS + 1).map((p) => p.code);
    expect(planRoute(layout, [])).toEqual({ stops: [], legs: [], metres: 0 });
    const route = planRoute(hall, codes);
    expect(route.stops).toHaveLength(MOST_STOPS + 1);
    expect(route.legs).toEqual([]);
  });
});

it("routes from a real entrance on the same floor and omits unmapped walks", () => {
  const layout = BUILDINGS.mainHall.layout;
  const route = fromEntrance(layout, "F1-L16-3");
  expect(route?.points.length).toBeGreaterThan(1);
  expect(route?.place.code).toBe("F1-L16-3");
  expect(fromEntrance({ ...layout, areas: [] }, "F1-L16-3")).toBeNull();
  expect(fromEntrance(layout, "unknown")).toBeNull();
});
