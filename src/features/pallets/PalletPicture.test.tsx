import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { PalletPicture } from "./PalletPicture";

/** The floor in front of the pallet is this long. */
const FLOOR = 88;
const code = (place: string) =>
  render(<PalletPicture full={1} place={place} />).container.querySelector(
    "text",
  )!;

it("writes the code of the building on the floor as it is", () => {
  expect(code("B1")).toHaveTextContent(/^B1$/);
  expect(code("B1")).not.toHaveAttribute("textLength");
});

it.each([
  ["MAIN-ANNEX", "MAIN-ANNEX"],
  ["WAREHOUSE-NORTH-2", "WAREHOUSE-N…"],
])("keeps %s inside the floor", (place, shown) => {
  expect(code(place)).toHaveTextContent(shown);
  expect(Number(code(place).getAttribute("textLength"))).toBeLessThan(FLOOR);
});
