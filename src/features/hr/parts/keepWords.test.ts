import { expect, it } from "vitest";

import { keepWords } from "./keepWords";

it("joins Thai compounds without changing what is read", () => {
  const drawn = keepWords("ปิดงวดวันหยุดใช่ไหม");
  expect(drawn).toBe("ปิดงวดวัน\u2060หยุดใช่\u2060ไหม");
  expect(drawn.replaceAll("\u2060", "")).toBe("ปิดงวดวันหยุดใช่ไหม");
});

it("leaves everything else alone", () => {
  expect(keepWords("Close November?")).toBe("Close November?");
});
