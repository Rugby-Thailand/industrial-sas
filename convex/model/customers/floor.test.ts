import { expect, it } from "vitest";

import { floorKept } from "./floor";

it("keeps only what is on", () => {
  expect(floorKept(undefined, { scan: true })).toEqual({ scan: true });
  expect(floorKept({ scan: true }, { sheet: true, arrive: false })).toEqual({
    ...{ scan: true, sheet: true },
  });
});

it("is nothing at all when nothing is on", () => {
  expect(floorKept(undefined, {})).toBeUndefined();
  expect(floorKept({ scan: true }, { scan: false })).toBeUndefined();
});
