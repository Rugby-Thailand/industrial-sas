import { expect, it } from "vitest";

import { correctionMarks } from "./correctionMarks";
import { mergeRows, refusalsOf, type InboxItem, type ItemOf } from "./items";

/** Only what the rules read. */
const row = (id: string, over: object = {}) =>
  ({
    source: "REQUEST",
    id,
    version: 1,
    purpose: "DECISION",
    ...over,
  }) as unknown as InboxItem;
const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => row(id)) as [
  InboxItem,
  InboxItem,
  InboxItem,
  InboxItem,
];
const busy = (...ids: string[]) => new Set(ids.map((id) => `REQUEST:${id}:1`));

it("follows the live list when nobody works on a row", () => {
  expect(mergeRows([a, b, c], [a, c, d], new Set())).toEqual([a, c, d]);
});

it("keeps a row somebody works on where it stood", () => {
  expect(mergeRows([a, b, c], [a, c], busy("b"))).toEqual([a, b, c]);
  expect(mergeRows([a, b, c], [c, d], busy("b"))).toEqual([b, c, d]);
  expect(mergeRows([a, b, c], [d], busy("b", "c"))).toEqual([b, c, d]);
});

it("hides a newer version of a row while the old one is worked on", () => {
  const newer = row("b", { version: 2 });
  expect(mergeRows([a, b], [a, newer], busy("b"))).toEqual([a, b]);
  expect(mergeRows([a, b], [a, newer], new Set())).toEqual([a, newer]);
});

it("gives back the same rows when nothing changed", () => {
  const before = [a, b];
  expect(mergeRows(before, [a, b], new Set())).toBe(before);
});

it.each([
  ["a request", {}, ["RETURN", "REJECT"]],
  ["a cancellation", { purpose: "CANCELLATION" }, ["RETURN"]],
  ["a colleague's agreement", { agrees: true }, ["REJECT"]],
  ["a time correction", { source: "CORRECTION" }, ["RETURN"]],
  ["an access change", { source: "ACCESS" }, ["REJECT"]],
  [
    "leave HR may turn down",
    { source: "LEAVE", canDecline: true },
    ["RETURN", "REJECT"],
  ],
  ["leave the law gives", { source: "LEAVE", canDecline: false }, []],
] as const)("%s can be refused as its command allows", (_what, over, ways) => {
  expect(refusalsOf(row("x", over), false)).toEqual(ways);
});

it("leave the law gives can go back once it no longer fits", () => {
  expect(
    refusalsOf(row("x", { source: "LEAVE", canDecline: false }), true),
  ).toEqual(["RETURN", "REJECT"]);
});

const at = (time: string) => Date.parse(`2026-12-22T${time}:00+07:00`);
const marks = (over: Partial<ItemOf<"CORRECTION">>) =>
  correctionMarks(
    {
      businessDate: "2026-12-22",
      planned: { startAt: at("08:00"), endAt: at("17:00") },
      clocked: { startAt: at("08:00"), endAt: null },
      proposed: { startAt: at("08:00"), endAt: at("17:30") },
      ...over,
    },
    "Asia/Bangkok",
  );

it("draws the shift and the time asked for, and no work the clock never closed", () => {
  expect(marks({})).toEqual([
    { kind: "SHIFT", from: 480, to: 1020 },
    { kind: "MISSING", from: 480, to: 1050 },
  ]);
});

it("draws only the clocked time that stays", () => {
  expect(
    marks({
      planned: { startAt: null, endAt: null },
      clocked: { startAt: at("07:00"), endAt: at("16:00") },
    }),
  ).toEqual([
    { kind: "MISSING", from: 480, to: 1050 },
    { kind: "WORKED", from: 480, to: 960 },
  ]);
  expect(
    marks({ clocked: { startAt: at("05:00"), endAt: at("06:00") } }),
  ).toHaveLength(2);
});
