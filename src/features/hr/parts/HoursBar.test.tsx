import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { HoursBar } from "./HoursBar";

const bar = (given: number, asked: number, limit = 36) => {
  render(
    <HoursBar given={given} asked={asked} limit={limit} label="ขอ 3 ชม." />,
  );
  return Object.fromEntries(
    [...screen.getByRole("img", { name: "ขอ 3 ชม." }).children].map((part) => [
      part.getAttribute("data-part"),
      (part as HTMLElement).style.width || (part as HTMLElement).style.left,
    ]),
  );
};

it("draws what is given and what is asked for against the limit", () => {
  expect(bar(9, 9)).toEqual({ GIVEN: "25%", ASKED: "25%" });
});

it("draws only what is asked for when nothing was given", () => {
  expect(bar(0, 18)).toEqual({ ASKED: "50%" });
});

it("marks the limit and what goes past it", () => {
  expect(bar(27, 13)).toEqual({
    GIVEN: "67.5%",
    ASKED: "22.5%",
    OVER: "10%",
    LIMIT: "90%",
  });
});

it("everything asked for is past a limit already reached", () => {
  expect(bar(40, 10, 40)).toEqual({ GIVEN: "80%", OVER: "20%", LIMIT: "80%" });
});
