import { expect, it } from "vitest";

import {
  mapBuildingPath,
  mapPalletPath,
  mapProductPath,
  mapSpotPath,
  palletRoadPath,
  palletJobPath,
  palletLoadPath,
  palletPackingPath,
} from "./storageMapPaths";

it("opens the map at a building, a spot, a pallet or a product", () => {
  expect(mapBuildingPath("b1")).toBe("/storage-map?building=b1");
  expect(mapSpotPath("b1", "l1")).toBe(
    "/storage-map?building=b1&at=spot&id=l1",
  );
  expect(mapPalletPath("p1")).toBe("/storage-map?at=pallet&id=p1");
  expect(mapPalletPath("p1", "w2")).toBe(
    "/storage-map?at=pallet&id=p1&warehouseId=w2",
  );
  expect(mapProductPath("g1")).toBe("/storage-map?at=product&id=g1");
});

it("opens a job or a truck on its pages", () => {
  expect(palletJobPath("j1")).toBe("/storage-map/jobs?job=j1");
  expect(palletPackingPath("j1")).toBe("/storage-map/pack?job=j1");
  expect(palletLoadPath("s1")).toBe("/storage-map/load?truck=s1");
  expect(palletRoadPath({ truckId: "s1" })).toBe(
    "/storage-map/arrive?truck=s1",
  );
  expect(palletRoadPath({ sendingId: "d1" })).toBe(
    "/storage-map/arrive?sending=d1",
  );
  expect(palletRoadPath({ sendingId: "d1", warehouseId: "w2" })).toBe(
    "/storage-map/arrive?warehouseId=w2&sending=d1",
  );
  expect(palletRoadPath()).toBe("/storage-map/arrive");
});
