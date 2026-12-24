import { describe, expect, it } from "vitest";
import {
  compileLayout,
  type CompiledLayout,
} from "../../../../convex/model/storageMap/language";
import { fg1 } from "../../../../convex/model/storageMap/layouts/fg1";
import { loadTest } from "../../../../convex/model/storageMap/layouts/load-test";
import { mainHall } from "../../../../convex/model/storageMap/layouts/main-hall";
import { pd } from "../../../../convex/model/storageMap/layouts/pd";
import { sampleOdd } from "../../../../convex/model/storageMap/layouts/sample-odd";
import { sampleRacks } from "../../../../convex/model/storageMap/layouts/sample-racks";
import { FIELDS, type BoxList } from "./boxes";
import { DIM, type MapModel } from "./model";
import { lookWith, modelOf, palletAtSeat, sceneOf } from "./testScene";
import type { MapPlaceLook } from "./types";

const LAYOUTS = {
  mainHall: compileLayout(mainHall),
  fg1: compileLayout(fg1),
  pd: compileLayout(pd),
  sampleRacks: compileLayout(sampleRacks),
  sampleOdd: compileLayout(sampleOdd),
  loadTest: compileLayout(loadTest),
};
const onePallet = (layout: CompiledLayout) =>
  layout.places.map(
    ({ code }) => [code, lookWith([palletAtSeat(code)])] as const,
  );

/** Every box that is drawn, in an order that does not matter to the eye. */
const boxesOf = ({ count, data, owners }: BoxList) =>
  Array.from({ length: count }, (_, i) => [
    owners[i],
    ...data.subarray(i * FIELDS, i * FIELDS + 6),
  ])
    .filter(([, , , , width]) => width)
    .map((box) => box.join(" "))
    .sort();
const counts = (model: MapModel) => ({
  building: model.boxes.owners.filter((owner) => owner < 0).length,
  places: model.boxes.owners.filter((owner) => owner >= 0).length,
});

describe("the boxes of a building", () => {
  it.each(Object.entries(LAYOUTS))("draws %s", (_, layout) => {
    const empty = counts(modelOf(sceneOf(layout)));
    const full = counts(modelOf(sceneOf(layout, onePallet(layout))));
    expect({
      ...empty,
      onePalletEach: full.places - empty.places,
      spots: layout.places.length,
    }).toMatchSnapshot();
    expect(full.building).toBe(empty.building);
  });

  it("draws only the floor that is shown", () => {
    const scene = sceneOf(LAYOUTS.sampleRacks);
    const lower = modelOf(scene, { floor: 1 });
    const upper = modelOf(scene, { floor: 2 });
    expect(
      upper.nodes.filter((n) => n.visible).map((n) => n.place.floor),
    ).not.toContain(1);
    expect(lower.boxes.count + upper.boxes.count).toBe(
      modelOf(scene).boxes.count,
    );
  });
});

describe("a change of stock", () => {
  const layout = LAYOUTS.sampleRacks;
  const looks = (size: number): [string, MapPlaceLook][] => [
    [
      "DOCK-01",
      lookWith(
        Array.from({ length: size }, (_, i) => palletAtSeat(`d${i}`, i % 6)),
      ),
    ],
    ["A-01-2", lookWith(size ? [palletAtSeat("rack")] : [])],
  ];

  it.each([false, true])("looks like a new picture (plan: %s)", (plan) => {
    const view = { floor: 1, plan };
    const model = modelOf(sceneOf(layout, looks(1)), view);
    // More, fewer, none, and more again than ever before.
    for (const size of [5, 2, 0, 6]) {
      const ranges = model.setLooks(new Map(looks(size)));
      expect(ranges).not.toBeNull();
      expect(boxesOf(model.boxes)).toEqual(
        boxesOf(modelOf(sceneOf(layout, looks(size)), view).boxes),
      );
    }
  });

  it("leaves the building and the other places alone", () => {
    const model = modelOf(sceneOf(layout, looks(1)), { floor: 1 });
    const before = model.boxes.data.slice();
    const ranges = model.setLooks(new Map(looks(0)))!;
    const touched = new Set(
      ranges.flatMap(([first, size]) =>
        Array.from({ length: size }, (_, i) => first + i),
      ),
    );
    for (let i = 0; i < model.boxes.count; i++)
      if (!touched.has(i))
        expect(model.boxes.data.slice(i * FIELDS, (i + 1) * FIELDS)).toEqual(
          before.slice(i * FIELDS, (i + 1) * FIELDS),
        );
    expect(touched.size).toBeLessThan(40);
  });

  it("writes everything again when most places changed", () => {
    const big = LAYOUTS.loadTest;
    const model = modelOf(sceneOf(big));
    expect(model.setLooks(new Map(onePallet(big)))).toBeNull();
    expect(boxesOf(model.boxes)).toEqual(
      boxesOf(modelOf(sceneOf(big, onePallet(big))).boxes),
    );
  });

  it("empties a place that is gone from the new stock", () => {
    const model = modelOf(sceneOf(layout, looks(3)));
    model.setStock(sceneOf(layout));
    expect(boxesOf(model.boxes)).toEqual(
      boxesOf(modelOf(sceneOf(layout)).boxes),
    );
  });
});

describe("mark", () => {
  const layout = LAYOUTS.fg1;
  const model = modelOf(
    sceneOf(layout, [
      ["FG1-R05", lookWith([palletAtSeat("a"), palletAtSeat("b", 1)])],
      ["FG1-R06", lookWith([palletAtSeat("c")])],
    ]),
  );
  const dimOf = (id: string) =>
    model.dims[model.boxes.pallets.findIndex((pallet) => pallet?.id === id)];
  const mark = (...args: Parameters<MapModel["mark"]>) => {
    model.mark(...args);
    return [dimOf("a"), dimOf("b"), dimOf("c")];
  };
  const { none, picked, dimmed } = DIM;

  it("dims what the filter leaves out", () => {
    expect(mark(null, [], new Set())).toEqual([none, none, none]);
    expect(mark({ pallets: new Set(["a"]) }, [], new Set())).toEqual([
      none,
      dimmed,
      dimmed,
    ]);
    expect(mark({ legend: "empty" }, [], new Set())).toEqual([
      dimmed,
      dimmed,
      dimmed,
    ]);
  });
  it("keeps the places with room lit", () => {
    const room = new Map([["FG1-R06", 2]]);
    expect(mark({ room }, [], new Set())).toEqual([dimmed, dimmed, none]);
  });
  it("shows several selected places and ticked pallets", () => {
    expect(mark(null, ["FG1-R05", "FG1-R07"], new Set(["b"]))).toEqual([
      none,
      picked,
      dimmed,
    ]);
    expect(mark(null, ["FG1-R05"], new Set())).toEqual([none, none, none]);
  });
});
