import { expect, it } from "vitest";

import { keepDates, keepWords } from "./keepWords";

it("joins Thai compounds without changing what is read", () => {
  const drawn = keepWords("ปิดงวดวันหยุดใช่ไหม");
  expect(drawn).toBe("ปิดงวดวัน\u2060หยุดใช่\u2060ไหม");
  expect(drawn.replaceAll("\u2060", "")).toBe("ปิดงวดวันหยุดใช่ไหม");
});

it("leaves everything else alone", () => {
  expect(keepWords("Close November?")).toBe("Close November?");
});

it("keeps a range of dates and an amount on one line", () => {
  const drawn = keepDates("ลาพักร้อน 15 – 26 ม.ค. · 36 ชม.");
  expect(drawn).toBe(
    "ลาพักร้อน 15\u00a0–\u2060\u00a026\u00a0ม.ค. · 36\u00a0ชม.",
  );
  expect(drawn.replaceAll("\u2060", "").replaceAll("\u00a0", " ")).toBe(
    "ลาพักร้อน 15 – 26 ม.ค. · 36 ชม.",
  );
});

it("keeps the year with its date, and leaves an amount after a word alone", () => {
  expect(keepDates("ตักเตือนเป็นหนังสือ · 15 ธ.ค. 2569")).toBe(
    "ตักเตือนเป็นหนังสือ · 15\u00a0ธ.ค.\u00a02569",
  );
  expect(keepDates("15 Dec 2026")).toBe("15\u00a0Dec\u00a02026");
  expect(keepDates("เบิก 3000 บาท")).toBe("เบิก 3000\u00a0บาท");
});
