import { describe, expect, it } from "vitest";

import { compileLayout, type LayoutApi } from "./language";
import { loadTest } from "./layouts/loadTest";
import { mainHall } from "./layouts/mainHall";
import {
  mayNotFit,
  movedOrResized,
  onlyDetails,
  mustBeEmpty,
  newClash,
  nextTasks,
  oldCode,
  planChange,
  stoppingProblems,
  type PlaceStock,
  type StoredBuilding,
  type StoredPlace,
} from "./planChange";
import { planRows, type PlanRows } from "./plans";

const rows = (define: (api: LayoutApi) => void) =>
  planRows(compileLayout(define));

/** `T-1` to `T-n`, each this wide, on floor 1. */
const spots = (n: number, width = 2.6, high = 2, floors = 1) =>
  rows(({ building, floor, row, cells }) => {
    building("B", { width: 40, depth: 10, height: 3.3 });
    row(
      "T-#",
      {
        x: 0,
        y: 1,
        depth: 2.4,
        pallet: { width: 1.2, depth: 1, height: 1.4 },
        high,
      },
      [cells(n, { over: n * width })],
    );
    if (floors > 1) floor(2);
  });

/** The rows as they are once the plan was applied. */
const applied = (plan: PlanRows): StoredBuilding => ({
  active: true,
  row: plan.building,
  floors: plan.floors,
  places: plan.places.map(({ code, floor, row }): StoredPlace => ({
    zoneId: `zone ${code}`,
    locationId: `location ${code}`,
    code,
    floor,
    active: true,
    located: true,
    simple: true,
    spots: 0,
    row,
  })),
  appliedRevision: plan.revision,
  drawingRevision: plan.revision,
});
const edit = (
  building: StoredBuilding,
  code: string,
  fields: Partial<StoredPlace>,
): StoredBuilding => ({
  ...building,
  places: building.places.map((place) =>
    place.code === code ? { ...place, ...fields } : place,
  ),
});

describe("what a layout changes", () => {
  it("is everything for a new building, and nothing once applied", () => {
    const plan = spots(3);
    const fresh = planChange(plan, null);
    expect(fresh.added.map((p) => p.plan.code)).toEqual(["T-1", "T-2", "T-3"]);
    expect(fresh).toMatchObject({
      building: true,
      floors: { added: [1], changed: [], removed: [] },
      upToDate: false,
    });
    expect(planChange(plan, applied(plan))).toEqual({
      building: false,
      floors: { added: [], changed: [], removed: [] },
      added: [],
      changed: [],
      removed: [],
      unchanged: 3,
      upToDate: true,
    });
  });

  it("names the fields of a changed place", () => {
    const { changed, unchanged } = planChange(
      spots(3, 3),
      applied(spots(3, 2.6)),
    );
    expect(unchanged).toBe(0);
    expect(changed.map((p) => [p.plan.code, p.fields])).toEqual([
      ["T-1", ["widthMm"]],
      ["T-2", expect.arrayContaining(["xMm", "widthMm"])],
      ["T-3", expect.arrayContaining(["xMm", "widthMm"])],
    ]);
    expect(changed.every(movedOrResized)).toBe(true);
  });

  it("tells a detail from a move", () => {
    const plan = spots(1);
    const was = applied(plan);
    const { changed } = planChange(
      plan,
      edit(was, "T-1", { row: { ...was.places[0]!.row, rowName: "Old" } }),
    );
    expect(changed.map((p) => [p.fields, movedOrResized(p)])).toEqual([
      [["rowName"], false],
    ]);
    expect(changed.every(onlyDetails)).toBe(true);
  });

  it("does not call another number in the list a detail", () => {
    const plan = spots(1);
    const was = applied(plan);
    const { changed } = planChange(
      plan,
      edit(was, "T-1", { row: { ...was.places[0]!.row, planOrder: 7 } }),
    );
    expect(changed.map((p) => p.fields)).toEqual([["planOrder"]]);
    expect(changed.some(movedOrResized)).toBe(false);
    expect(changed.some(onlyDetails)).toBe(false);
  });

  it("removes what the plan no longer names, in the order of the codes", () => {
    const { removed, changed } = planChange(spots(1), applied(spots(3)));
    expect(removed.map(({ code }) => code)).toEqual(["T-2", "T-3"]);
    expect(changed).toEqual([]);
  });

  it("brings an archived place back instead of making a second one", () => {
    const was = edit(applied(spots(2)), "T-2", { active: false });
    const { added, removed } = planChange(spots(2), was);
    expect(added).toMatchObject([
      { plan: { code: "T-2" }, stored: { zoneId: "zone T-2" } },
    ]);
    // Archived and not in the plan is how it should be.
    expect(removed).toEqual([]);
    expect(planChange(spots(1), was).removed).toEqual([]);
  });

  it("prefers the place in use over an archived one with its code", () => {
    const was = applied(spots(1));
    const archived = { ...was.places[0]!, zoneId: "older", active: false };
    for (const places of [
      [archived, ...was.places],
      [...was.places, archived],
    ])
      expect(planChange(spots(1), { ...was, places })).toMatchObject({
        added: [],
        removed: [],
        unchanged: 1,
      });
  });

  it("sees floors, exact positions and a location that is off", () => {
    expect(planChange(spots(1), applied(spots(1, 2.6, 2, 2))).floors).toEqual({
      added: [],
      changed: [],
      removed: [2],
    });
    const was = applied(spots(1));
    for (const [fields, field] of [
      [{ floor: 2 }, "floor"],
      [{ simple: false }, "mode"],
      [{ located: false }, "location"],
    ] as const)
      expect(
        planChange(spots(1), edit(was, "T-1", fields)).changed[0]!.fields,
      ).toEqual([field]);
  });

  it("is not finished while the drawing is from an older version", () => {
    const plan = spots(1);
    expect(
      planChange(plan, { ...applied(plan), drawingRevision: "older" }).upToDate,
    ).toBe(false);
  });

  it("does not depend on the order of the stored rows", () => {
    const was = applied(spots(12));
    const turned = { ...was, places: [...was.places].reverse() };
    for (const plan of [spots(9), spots(12, 2.5), spots(14)])
      expect(planChange(plan, turned)).toEqual(planChange(plan, was));
  });
});

describe("the steps", () => {
  const codes = (step: ReturnType<typeof nextTasks<string>>) =>
    step.tasks.map((task) =>
      task.kind === "rename"
        ? `rename ${task.clash}`
        : task.kind === "remove"
          ? `remove ${task.stored.code}`
          : `write ${task.plan.code}`,
    );

  it("free codes first, then change, then add", () => {
    const was = applied(spots(4));
    const plan = spots(3, 2.7);
    const change = planChange(plan, edit(was, "T-2", { active: false }));
    expect(codes(nextTasks(change, ["X"], 60))).toEqual([
      "rename X",
      "remove T-4",
      "write T-1",
      "write T-3",
      "write T-2",
    ]);
    const step = nextTasks(change, ["X"], 2);
    expect([codes(step), step.left]).toEqual([["rename X", "remove T-4"], 3]);
  });

  it("count the exact positions of an old area", () => {
    const was = edit(applied(spots(3)), "T-1", { spots: 80, simple: false });
    const change = planChange(spots(3, 2.7), was);
    expect(codes(nextTasks(change, [], 60))).toEqual(["write T-1"]);
  });

  it("write every place of a big building once", () => {
    for (const [define, places, size, steps] of [
      [mainHall, 486, 60, 9],
      [loadTest, 10_080, 2000, 6],
    ] as const) {
      const plan = rows(define);
      expect(plan.places).toHaveLength(places);
      const done: PlanRows["places"][number][] = [];
      let count = 0;
      let left = Infinity;
      while (left) {
        const have = { ...applied({ ...plan, places: done }) };
        const step = nextTasks(planChange(plan, have), [], size);
        for (const task of step.tasks)
          if (task.kind === "write") done.push(task.plan);
        left = step.left;
        count++;
      }
      expect(count).toBe(steps);
      expect(done).toEqual(plan.places);
    }
  });
});

describe("what must not happen to stock", () => {
  it("asks for an empty place when it goes, changes floor or loses its spots", () => {
    let was = applied(spots(4));
    was = edit(was, "T-1", { floor: 2 });
    was = edit(was, "T-2", { simple: false });
    const change = planChange(spots(3, 2.7), was);
    expect(mustBeEmpty(change).map(({ code }) => code)).toEqual([
      "T-4",
      "T-1",
      "T-2",
    ]);
  });

  it("looks at the pallets only where a place got smaller", () => {
    const smaller = (from: PlanRows, to: PlanRows) =>
      mayNotFit(planChange(to, applied(from))).length;
    expect(smaller(spots(2, 2.6), spots(2, 2.7))).toBe(0);
    expect(smaller(spots(2, 2.6), spots(2, 2.5))).toBe(2);
    expect(smaller(spots(2, 2.6, 2), spots(2, 2.6, 1))).toBe(2);
  });

  /** Pallets by their position, in the order they are named. */
  const stockAt = (...seats: { c: number; l: number }[]): PlaceStock => ({
    holds: seats.map((slot, i) => ({
      id: `hold ${i}`,
      palletId: `pallet ${i}`,
      zoneId: "zone T-1",
      stored: true,
      slot,
    })),
    pallets: new Map(
      seats.map((_, i) => [
        `pallet ${i}`,
        {
          id: `pallet ${i}`,
          code: `P-${i}`,
          productId: "product",
          lot: "",
          pieces: 1,
          w: 1200,
          d: 1000,
          h: 1400,
          since: 0,
          rev: 0,
        },
      ]),
    ),
  });

  it("finds pallets that would not fit, but not those that never did", () => {
    const change = (from: PlanRows, to: PlanRows) =>
      mayNotFit(planChange(to, applied(from)))[0]!;
    const [low, second, third] = [
      { c: 0, l: 0 },
      { c: 0, l: 1 },
      { c: 0, l: 2 },
    ];
    const lower = change(spots(1, 2.6, 2), spots(1, 2.6, 1));
    expect(newClash(lower, {}, stockAt(low, second))).toEqual({
      code: "STACKS_TOO_HIGH",
      high: 2,
    });
    expect(newClash(lower, {}, stockAt(low))).toBeNull();
    expect(newClash(lower, {}, stockAt(low, second, third))).toBeNull();
  });
});

describe("codes and problems", () => {
  it("numbers an old code until it is free", () => {
    const taken = new Set(["OLD-A", "OLD-A-2"]);
    expect(oldCode("A", (code) => taken.has(code))).toBe("OLD-A-3");
    expect(oldCode("B", (code) => taken.has(code))).toBe("OLD-B");
  });

  it("lets a row stick out only while sizes are being measured", () => {
    const problems = [
      { kind: "PAST_EDGE", code: "A" },
      { kind: "CODE_TWICE", code: "B" },
    ] as unknown as Parameters<typeof stoppingProblems>[0];
    expect(stoppingProblems(problems, false)).toHaveLength(2);
    expect(stoppingProblems(problems, true)).toEqual([problems[1]]);
  });
});
