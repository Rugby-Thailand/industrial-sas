import { describe, expect, it } from "vitest";

import { fitLoad, roomFor } from "../stock/fit";
import { fg1ApprovedPlan } from "../storageLayout/fg1ApprovedPlan";
import { pdApprovedPlan } from "../storageLayout/pdApprovedPlan";
import { layoutChange, layoutProblems } from "./checks";
import { compileLayout, LayoutError, type LayoutApi } from "./language";
import { fg1 } from "./layouts/fg1";
import { mainHall } from "./layouts/mainHall";
import { pd } from "./layouts/pd";
import { sampleOdd } from "./layouts/sampleOdd";
import { sampleRacks } from "./layouts/sampleRacks";
import { sb } from "./layouts/sb";
import { cornersOf, onFloorAt } from "./shape";

const LAYOUTS = { fg1, pd, mainHall, sb, sampleOdd, sampleRacks };
const compile = (define: (api: LayoutApi) => void) => compileLayout(define);
const place = (layout: ReturnType<typeof compileLayout>, code: string) =>
  layout.places.find((p) => p.code === code)!;

describe("the layouts in code", () => {
  it.each(Object.entries(LAYOUTS))("%s has no problem", (_, define) => {
    expect(layoutProblems(compile(define))).toEqual([]);
  });

  it("keeps the number of places of every building", () => {
    expect(
      Object.fromEntries(
        Object.entries(LAYOUTS).map(([key, define]) => [
          key,
          compile(define).places.length,
        ]),
      ),
    ).toEqual({
      fg1: 15,
      pd: 198,
      mainHall: 486,
      sb: 52,
      sampleOdd: 57,
      sampleRacks: 162,
    });
  });

  it.each(Object.entries(LAYOUTS))("%s has room everywhere", (_, define) => {
    const full = compile(define).places.filter(
      (at) => roomFor(fitLoad(at, at.load)) < 1,
    );
    expect(full.map(({ code }) => code)).toEqual([]);
  });

  it("draws FG1 and PD exactly as approved", () => {
    for (const [define, cells] of [
      [fg1, fg1ApprovedPlan().cells],
      [pd, pdApprovedPlan().cells],
    ] as const) {
      const layout = compile(define);
      expect(layout.places).toHaveLength(cells.length);
      for (const cell of cells) {
        const { x, y, w, d } = place(layout, cell.code);
        expect([cell.code, x, y, w, d]).toEqual([
          cell.code,
          cell.xMm,
          cell.yMm,
          cell.widthMm,
          cell.depthMm,
        ]);
      }
    }
  });

  it("asks for the eleven sizes of the main hall that nobody checked yet", () => {
    const { measures } = compile(mainHall);
    expect(measures).toHaveLength(11);
    expect(measures.every((m) => m.used === m.value)).toBe(true);
  });

  it("follows a size measured on site without losing a code", () => {
    const planned = compile(mainHall);
    const measured = compileLayout(mainHall, { strip: 0.28 });
    expect(measured.places.map((p) => p.code)).toEqual(
      planned.places.map((p) => p.code),
    );
    const change = layoutChange(planned.places, measured.places);
    expect(change.added).toEqual([]);
    expect(change.removed).toEqual([]);
    expect(change.changed.length).toBeGreaterThan(0);
  });
});

describe("the layout language", () => {
  it("shares a row between cells without losing a millimetre", () => {
    const { places } = compile(({ building, row, cells, aisle }) => {
      building("A", { width: 10, depth: 5 });
      row("A-#", { depth: 1, width: 10 }, [cells(4), aisle(1), cells(3)]);
    });
    const inOrder = [...places].sort((a, b) => a.x - b.x);
    expect(inOrder.reduce((sum, p) => sum + p.w, 0)).toBe(9000);
    expect(inOrder.at(-1)!.x + inOrder.at(-1)!.w).toBe(10_000);
    expect(places.map((p) => p.code)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => `A-${n}`),
    );
  });

  it("gives every place its own pallet", () => {
    const { places } = compile(({ building, column, spot }) => {
      building("A", { width: 5, depth: 9 });
      column(
        "A-##",
        { width: 2, high: 3, pallet: { width: 1.1, depth: 1, height: 1 } },
        [2, spot(2, { high: 1 }), spot(2, { use: "shelf", height: 2 })],
      );
    });
    expect(
      places.map(({ code, load, use, h }) => [code, load.high, use, h]),
    ).toEqual([
      ["A-01", 3, undefined, 3300],
      ["A-02", 1, undefined, 3300],
      ["A-03", 3, "shelf", 2000],
    ]);
  });

  it("turns a rack about its first corner", () => {
    const { places } = compile(({ building, rack }) => {
      building("A", { width: 20, depth: 20 });
      rack("R", { x: 5, y: 5, bays: 2, levels: 2, turn: 90 });
    });
    const [first] = cornersOf(place({ places } as never, "R-01-1"));
    expect(first!.map(Math.round)).toEqual([5000, 5000]);
    expect(places.map((p) => p.code)).toEqual([
      "R-01-1",
      "R-01-2",
      "R-02-1",
      "R-02-2",
    ]);
  });

  it("counts the slots of a rack the way its bays are counted", () => {
    const rack = (step: 1 | -1) =>
      compile(({ building, rack }) => {
        building("A", { width: 10, depth: 5 });
        rack("R", {
          code: "R-L%b-%l-%s",
          bay: 2.4,
          bays: 2,
          levels: 2,
          slots: 2,
          from: step > 0 ? 1 : 2,
          step,
        });
      }).places.filter(({ level }) => level === 2);
    expect(rack(1).map(({ code, bay, x }) => [code, bay, x])).toEqual([
      ["R-L1-2-1", "R-L1/1", 0],
      ["R-L1-2-2", "R-L1/2", 1200],
      ["R-L2-2-1", "R-L2/1", 2400],
      ["R-L2-2-2", "R-L2/2", 3600],
    ]);
    expect(rack(-1).map(({ code, x }) => [code, x])).toEqual([
      ["R-L2-2-2", 0],
      ["R-L2-2-1", 1200],
      ["R-L1-2-2", 2400],
      ["R-L1-2-1", 3600],
    ]);
  });

  it("keeps the slots of one bay apart without a dash before the level", () => {
    const { places } = compile(({ building, rack }) => {
      building("A", { width: 10, depth: 5 });
      rack("R", { code: "R%b.%l%s", bays: 1, levels: 1, slots: 2 });
    });
    expect(new Set(places.map(({ bay }) => bay)).size).toBe(2);
  });

  it("knows the floor of an odd shape", () => {
    const [floor] = compile(sampleOdd).floors;
    expect(onFloorAt(floor!, 1000, 1000)).toBe(true);
    // Past the slanted wall, and in the cut-out.
    expect(onFloorAt(floor!, 37_000, 1000)).toBe(false);
    expect(onFloorAt(floor!, 27_000, 16_000)).toBe(false);
  });

  it("reports what does not fit", () => {
    const layout = compile(({ building, place, aisle, limit }) => {
      building("A", { width: 5, depth: 5 });
      place("X", { x: 4, y: 0, width: 2, depth: 1 });
      place("Y", { x: 4.5, y: 0.5, width: 0.4, depth: 0.4 });
      aisle({ x: 0, y: 2, width: 5, depth: 1 });
      place("Z", { x: 0, y: 2.5, width: 1, depth: 1 });
      limit("Row", 6, 5);
    });
    expect(
      layoutProblems(layout)
        .map((p) => p.kind)
        .sort(),
    ).toEqual(["LIMIT", "ON_AREA", "OVERLAP", "PAST_EDGE"]);
  });

  it("says what is wrong with a layout that cannot be drawn", () => {
    expect(() => compile(({ row }) => row("A-#", { depth: 1 }, [1]))).toThrow(
      LayoutError,
    );
    expect(() =>
      compile(({ building, grid }) => {
        building("A", { width: 5, depth: 5 });
        grid("A-#", { width: 5, depth: 5, rows: 200, cols: 0 });
      }),
    ).toThrow("cols needs a whole number above 0");
  });
});
