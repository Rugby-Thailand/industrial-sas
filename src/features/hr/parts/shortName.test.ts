import { expect, it } from "vitest";

import { shortName } from "./shortName";

it.each([
  ["อาทิตย์ วงศ์ทอง", "อาทิตย์ ว."],
  ["พิมพ์ชนก เอี่ยมศรี", "พิมพ์ชนก อ."],
  ["Somchai Kaewta", "Somchai K."],
  ["มาลี", "มาลี"],
  ["นก (กะดึก)", "นก (กะดึก)"],
  ["", ""],
])("%s is %s", (name, short) => {
  expect(shortName(name)).toBe(short);
});
