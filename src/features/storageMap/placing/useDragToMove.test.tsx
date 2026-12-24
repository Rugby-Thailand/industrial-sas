import { act } from "@testing-library/react";
import { expect, it } from "vitest";
import {
  LEAD,
  now,
  on,
  openPage,
  pallet,
  place,
  setUpPlacing,
  type World,
} from "../testing/placing";

setUpPlacing();

const world: World = {
  places: [place("A1"), place("A2"), place("A3"), place("LOW", { h: 1_000 })],
  standing: [
    on("A1", pallet("1")),
    on("A1", pallet("2"), { seat: { c: 0, l: 1 } }),
    on("A2", pallet("3"), { to: "A3" }),
    on("A2", pallet("4"), { seat: { c: 1, l: 0 } }),
  ],
};
/** The hook on its own, as the frame of the map uses it. */
const drag = (options: Parameters<typeof openPage>[2] = {}) => {
  openPage("", world, options);
  return now.drag;
};
const drop = (id: string, from: string, to: string) =>
  act(() => now.drag().onDropPallet(id, from, to));

it("opens Move with the spot and everything that stands on the pallet", () => {
  const parts = drag();
  expect(parts().canDrag("1", "A1")).toBe(true);
  expect(parts().dragText("1", null)).toEqual({
    text: "Drag it to another spot",
    refused: false,
  });
  expect(parts().dragText("1", "A2")).toEqual({
    text: "Move 2 pallets to A2",
    refused: false,
  });
  drop("1", "A1", "A2");
  expect(now.page()).toBe("move/id-A2");
  expect([...now.desk().picked]).toEqual(["2", "1"]);
});

it("takes the ticked pallets along when the dragged one is ticked", () => {
  const parts = drag({ picked: ["2", "4"] });
  expect(parts().dragText("4", "A3")).toMatchObject({
    text: "Move 2 pallets to A3",
  });
  expect(parts().dragText("1", "A3")).toMatchObject({
    text: "Move 2 pallets to A3",
  });
});

it("says why a spot is refused, also after letting go", () => {
  const parts = drag();
  const text = "P-2 is 1.4 m high. Each level on LOW takes 1 m.";
  expect(parts().dragText("2", "LOW")).toEqual({ text, refused: true });
  drop("2", "A1", "LOW");
  expect(now.message()).toBe(text);
  expect(now.page()).toBe("todo");
  drop("2", "A1", "A1");
  expect(now.page()).toBe("todo");
});

it("leaves pallets alone that move already, and people who may not", () => {
  expect(drag()().canDrag("3", "A2")).toBe(false);
  expect(now.drag().canDrag("77", "A2")).toBe(false);
});

it("is not for somebody who may only look", () => {
  const grants = LEAD.filter((code) => code !== "stock.pallets.move");
  expect(drag({ grants })().canDrag("2", "A1")).toBe(false);
});
