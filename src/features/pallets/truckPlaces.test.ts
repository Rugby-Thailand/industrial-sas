import { describe, expect, it } from "vitest";
import { placesOf } from "./truckPlaces";

describe("the places on a truck", () => {
  it("keeps every pallet where it stands while others come and go", () => {
    const two = placesOf([], ["tg1", "tg2"]);
    // The rows on the page are in another order than they were loaded in.
    const four = placesOf(two, ["ng1", "ng2", "tg1", "tg2"]);
    expect(four).toEqual(["tg1", "tg2", "ng1", "ng2"]);
    const without = placesOf(four, ["ng1", "ng2", "tg1"]);
    expect(without).toEqual(["tg1", null, "ng1", "ng2"]);
    expect(placesOf(without, ["ng1", "ng2", "ng3", "tg1"])).toEqual([
      "tg1",
      "ng3",
      "ng1",
      "ng2",
    ]);
  });

  it("is the same list while nothing changes, and empty again at the end", () => {
    const one = placesOf([], ["a", "b"]);
    expect(placesOf(one, ["b", "a"])).toBe(one);
    expect(placesOf(one, ["a"])).toEqual(["a"]);
    expect(placesOf(one, [])).toEqual([]);
  });
});
