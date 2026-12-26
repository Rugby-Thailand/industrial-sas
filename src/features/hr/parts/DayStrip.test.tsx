import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { DayStrip, fitsWeek } from "./DayStrip";

const strip = (from: string, dates: readonly string[], locale = "th") => {
  render(<DayStrip from={from} dates={dates} locale={locale} label="3 วัน" />);
  return [...screen.getByRole("img", { name: "3 วัน" }).children];
};

it("draws seven days from the first and fills the ones asked for", () => {
  // Friday to Monday; the days off between them stay empty.
  const days = strip("2026-12-25", ["2026-12-25", "2026-12-28"]);
  expect(days.map((day) => day.textContent)).toEqual([
    "ศ",
    "ส",
    "อา",
    "จ",
    "อ",
    "พ",
    "พฤ",
  ]);
  expect(days.map((day) => day.hasAttribute("data-asked"))).toEqual([
    true,
    false,
    false,
    true,
    false,
    false,
    false,
  ]);
});

it("names the days in English and over a new year", () => {
  const days = strip("2026-12-31", ["2027-01-01"], "en");
  expect(days.map((day) => day.textContent).join(" ")).toBe(
    "Thu Fri Sat Sun Mon Tue Wed",
  );
  expect(days[1]).toHaveAttribute("data-asked");
});

it("holds a week and no more", () => {
  expect(fitsWeek("2026-12-28", "2027-01-03")).toBe(true);
  expect(fitsWeek("2026-12-28", "2027-01-04")).toBe(false);
});
