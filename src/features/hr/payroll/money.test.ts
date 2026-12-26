import { expect, it } from "vitest";

import { bahtInput, formatBaht, parseBaht } from "./money";

it("reads typed baht exactly, with or without separators", () => {
  expect(parseBaht("18000")).toBe(1_800_000);
  expect(parseBaht(" 18,000.5 ")).toBe(1_800_050);
  expect(parseBaht("0.29")).toBe(29);
  expect(parseBaht("1,214,300.07")).toBe(121_430_007);
});

it.each(["", "-5", "1,80", "18.000,00", "1e5", "12.345", "abc", "99999999999"])(
  "refuses %j",
  (text) => expect(parseBaht(text)).toBeNull(),
);

it("prints satang only where there are any, and gives a field its own form", () => {
  expect(formatBaht(1_800_000, "th")).toBe("฿18,000");
  expect(formatBaht(1_800_050, "en")).toBe("฿18,000.50");
  expect(bahtInput(1_800_000)).toBe("18000");
  expect(bahtInput(1_800_050)).toBe("18000.50");
  expect(bahtInput(undefined)).toBe("");
});
