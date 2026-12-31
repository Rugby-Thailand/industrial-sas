/** The floor on the store page: what is said about the way, and what moves. */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { compileLayout } from "../../../convex/model/storageMap/language";
import { mainHall } from "../../../convex/model/storageMap/layouts/mainHall";
import { wayInto } from "../../../convex/model/storageMap/palletWay";
import { waysToRow } from "../../../convex/model/storageMap/rowWays";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { FloorPicture, type SpotOnFloor } from "./FloorPicture";

const hall = compileLayout(mainHall);
const floor = hall.floors.find(({ n }) => n === 1)!;
const spotOf = (code: string): SpotOnFloor => {
  const place = hall.places.find((one) => one.code === code)!;
  return {
    place,
    row: hall.places
      .filter(({ group }) => group === place.group)
      .map((one) => ({ place: one, full: false })),
    doors: hall.areas.filter(
      ({ floor, kind }) => floor === place.floor && kind === "door",
    ),
    way: wayInto(waysToRow(hall, code)!, code),
  };
};
const show = (props: Partial<Parameters<typeof FloorPicture>[0]>) =>
  renderWithIntl(
    <FloorPicture
      map={{ w: floor.w, d: floor.d, rows: [] }}
      row="F1-L16"
      spot={spotOf("F1-L16-3")}
      {...props}
    />,
    { locale: "en" },
  );

const animate = vi.fn((_frames: Keyframe[]) => ({ cancel() {} }));
let calm = false;
beforeEach(() => {
  calm = false;
  animate.mockClear();
  Object.assign(Element.prototype, { animate });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("no-preference") ? !calm : calm,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "animate");
});

it("draws the way to a spot, and no way where the layout knows none", () => {
  const { container } = show({});
  screen.getByRole("img", {
    name: "The way from the nearest door to F1-L16-3",
  });
  expect(container.querySelectorAll("polyline")).toHaveLength(1);
  cleanup();

  const upstairs = show({ row: "F2-L1", spot: spotOf("F2-L1-1") });
  screen.getByRole("img", { name: "Spot F2-L1-1" });
  expect(upstairs.container.querySelectorAll("polyline")).toHaveLength(0);
});

it("shows a pallet going there once it is stored, and only then", () => {
  show({});
  expect(animate).not.toHaveBeenCalled();
  cleanup();
  // Stored earlier, by anybody.
  show({ stands: true });
  expect(animate).not.toHaveBeenCalled();
  cleanup();

  show({ stands: true, arrives: true });
  const [moves] = animate.mock.calls[0]!;
  expect(moves[0]!.transform).not.toBe("translate(0px,0px)");
  expect(moves.at(-1)!.transform).toBe("translate(0px,0px)");
});

it("does not show it again when somebody else stores in the same row", () => {
  const spot = spotOf("F1-L16-3");
  const picture = (taken?: string) => (
    <FloorPicture
      map={{ w: floor.w, d: floor.d, rows: [] }}
      row="F1-L16"
      spot={{
        ...spot,
        way: wayInto(
          waysToRow(hall, "F1-L16-3")!,
          "F1-L16-3",
          new Set(taken ? [taken] : []),
        ),
      }}
      stands
      arrives
    />
  );
  const { rerender, container } = renderWithIntl(picture(), {
    locale: "en",
    preserveProviders: true,
  });
  const way = () => container.querySelector("polyline")?.getAttribute("points");
  const [before, times] = [way(), animate.mock.calls.length];
  expect(times).toBeGreaterThan(0);
  rerender(picture("F1-L16-1"));
  expect(way()).not.toBe(before);
  expect(animate).toHaveBeenCalledTimes(times);
});

it("puts it there at once for who wants less motion", () => {
  calm = true;
  const { container } = show({ stands: true, arrives: true });
  expect(animate).not.toHaveBeenCalled();
  expect(container.querySelector("g > rect")).not.toBeNull();
});
