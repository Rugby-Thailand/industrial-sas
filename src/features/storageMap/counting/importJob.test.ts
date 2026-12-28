import { describe, expect, it } from "vitest";
import { decodeTable, readTable } from "@/features/storageKit";
import {
  decodeJob,
  newJob,
  progressOf,
  requestOf,
  withoutLine,
} from "./importJob";

const row = (line: number, pallets: number, place?: string) => ({
  line,
  product: "film",
  pieces: 40,
  pallets,
  ...(place ? { place } : {}),
});

describe("an import in parts", () => {
  const job = newJob("j", [row(1, 15, "A1"), row(2, 15), row(3, 2)]);

  it("counts what is added and what waits", () => {
    expect(job.parts.length).toBeGreaterThan(1);
    expect(progressOf(job)).toEqual({
      done: 0,
      total: 32,
      waiting: 0,
      finished: false,
    });
    expect(progressOf({ ...job, done: job.parts.length })).toEqual({
      done: 32,
      total: 32,
      waiting: 17,
      finished: true,
    });
  });

  it("asks anew only for a part that changed", () => {
    const second = { ...job, done: 1 };
    expect(requestOf(second)).not.toBe(requestOf(job));
    const without = withoutLine(second, 1);
    // What is added already stays.
    expect(without.parts[0]).toEqual(job.parts[0]);
    expect(requestOf(without)).not.toBe(requestOf(second));
    expect(
      withoutLine(job, 2)
        .parts.flat()
        .map(({ line }) => line),
    ).toEqual([1, 3]);
  });

  it("is read again from the browser, or not at all", () => {
    expect(decodeJob(JSON.parse(JSON.stringify(job)))).toEqual(job);
    expect(decodeJob(null)).toBeNull();
    expect(decodeJob({ ...job, parts: [[{ line: 1 }]] })).toBeNull();
  });
});

describe("the file of a spreadsheet", () => {
  const thai = [0xa1, 0xd2]; // กา, as a Thai Windows writes it.
  it.each([
    ["UTF-8", new TextEncoder().encode("กา")],
    ["the code page of Thai Windows", new Uint8Array(thai)],
    ["UTF-16", new Uint8Array([0xff, 0xfe, 0x01, 0x0e, 0x32, 0x0e])],
    [
      "UTF-16 the other way",
      new Uint8Array([0xfe, 0xff, 0x0e, 0x01, 0x0e, 0x32]),
    ],
  ])("is read as %s", (_, bytes) => {
    expect(decodeTable(bytes).replace("\uFEFF", "")).toBe("กา");
  });
  it("is not a workbook", async () => {
    const file = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], "a.xls");
    expect(await readTable(file)).toEqual({ problem: "notText" });
  });
});
