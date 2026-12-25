import { describe, expect, it } from "vitest";

import { compileLayout } from "./language";
import { fg1 } from "./layouts/fg1";
import { mainHall } from "./layouts/mainHall";
import { pd } from "./layouts/pd";
import { sampleOdd } from "./layouts/sampleOdd";
import { sampleRacks } from "./layouts/sampleRacks";
import {
  drawingOfRow,
  drawingRow,
  floorRow,
  floorsOfRows,
  placeOfRows,
  placeRow,
} from "./rows";

/** A stored row has no keys without a value. */
const stored = <T extends object>(row: T): T =>
  JSON.parse(JSON.stringify(row)) as T;

describe("layout rows", () => {
  it.each([
    ["fg1", fg1],
    ["pd", pd],
    ["main hall", mainHall],
    ["racks", sampleRacks],
    ["odd shapes", sampleOdd],
  ])("keep the whole layout of %s", (_name, define) => {
    const layout = compileLayout(define);
    for (const [i, place] of layout.places.entries()) {
      const zone = {
        ...stored(placeRow(place, i)),
        _id: `zone-${i}`,
        locationId: `location-${i}`,
        code: place.code,
        label: place.code,
      };
      const { id, zoneId, positionId, condition, ...rest } = placeOfRows(
        zone as unknown as Parameters<typeof placeOfRows>[0],
        null,
        place.floor,
      );
      expect({ id, zoneId, positionId, condition }).toEqual({
        id: `location-${i}`,
        zoneId: `zone-${i}`,
        positionId: "",
        condition: "",
      });
      expect(rest.turn?.a ?? 0).toBeCloseTo(place.turn?.a ?? 0, 7);
      expect({ ...rest, turn: undefined }).toEqual({
        ...place,
        turn: undefined,
      });
    }
    const building = {
      name: layout.name,
      widthMm: layout.w,
      depthMm: layout.d,
      defaultFloorHeightMm: layout.h,
    };
    expect(
      floorsOfRows(
        building,
        layout.floors.map((floor) =>
          stored(floorRow(floor)),
        ) as unknown as Parameters<typeof floorsOfRows>[1],
      ),
    ).toEqual(layout.floors);
    const drawing = drawingOfRow(stored(drawingRow(layout)));
    expect(drawing.signs).toEqual(layout.signs);
    expect(drawing.areas.map((a) => ({ ...a, turn: undefined }))).toEqual(
      layout.areas.map((a) => ({ ...a, turn: undefined })),
    );
    expect(drawing.racks.map((r) => ({ ...r, turn: undefined }))).toEqual(
      layout.racks.map((r) => ({ ...r, turn: undefined })),
    );
  });

  it("falls back to one ground floor when a building has no floor rows", () => {
    expect(
      floorsOfRows(
        {
          name: "Legacy",
          widthMm: 20_000,
          depthMm: 12_000,
          defaultFloorHeightMm: 4_000,
        },
        [],
      ),
    ).toEqual([{ n: 1, x: 0, y: 0, z: 0, w: 20_000, d: 12_000, h: 4_000 }]);
  });

  it("reads an exact position of an older area as a place of its own", () => {
    const place = placeOfRows(
      {
        _id: "zone",
        locationId: "area",
        code: "R1",
        label: "Rack 1",
        xMm: 1000,
        yMm: 2000,
        widthMm: 9000,
        depthMm: 1000,
        maxStackHeightMm: 5000,
        storageCondition: "dry",
      },
      {
        _id: "slot",
        locationId: "slot-place",
        code: "R1-02-3",
        isDefault: false,
        xMm: 4000,
        yMm: 2000,
        widthMm: 1300,
        depthMm: 1000,
        elevationMm: 3000,
        usableHeightMm: 1500,
        bayIndex: 2,
        levelIndex: 3,
      },
      1,
    );
    expect(place).toMatchObject({
      id: "slot-place",
      zoneId: "zone",
      positionId: "slot",
      code: "R1-02-3",
      group: "R1",
      x: 4000,
      z: 3000,
      h: 1500,
      level: 3,
      bay: "R1-2",
      rack: true,
      condition: "DRY",
    });
  });
});
