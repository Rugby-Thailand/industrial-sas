import { describe, expect, it } from "vitest";
import { sheetOf } from "./exported";
import { markHere, markMissing, NO_MARKS, unmark } from "./marks";
import { line, marked } from "../testing/counting";

describe("the marks of one spot", () => {
  const seen = { id: "1", code: "P-000001" };
  it("has a pallet here or missing, never both and never twice", () => {
    const here = markHere(markHere(NO_MARKS, seen), seen);
    expect(here).toEqual({ seen: [seen], missing: [] });
    const gone = markMissing(markMissing(here, "1"), "1");
    expect(gone).toEqual({ seen: [], missing: ["1"] });
    expect(markHere(gone, seen)).toEqual(here);
    expect(unmark(gone, "1")).toEqual(NO_MARKS);
  });
});

describe("a count as a file", () => {
  const texts = {
    title: (column: string) => column,
    reason: (reason: string) => `(${reason})`,
    moment: (at: number) => `at ${at}`,
  };
  const lines = [
    line("A1", {
      status: "COUNTED",
      listed: 3,
      missing: [marked("1"), marked("2")],
      found: [marked("9")],
      reason: "MISCOUNTED",
      by: { id: "u1", name: "Nok" },
      countedAt: 5,
    } as never),
    line("A2", { expected: [marked("3")] } as never),
  ];
  it("has a row for each spot, with the pallets that differ", () => {
    const { headers, rows } = sheetOf(
      { blind: false, more: false, lines },
      texts,
    );
    expect(headers.slice(0, 3)).toEqual(["spot", "listed", "counted"]);
    expect(rows).toEqual([
      [
        "A1",
        3,
        2,
        "P-000001 P-000002",
        "P-000009",
        "(MISCOUNTED)",
        "Nok",
        "at 5",
      ],
      ["A2", 1, "", "", "", "", "", ""],
    ]);
  });
  it("keeps the number of a spot that is counted blind", () => {
    const { rows } = sheetOf({ blind: true, more: false, lines }, texts);
    expect(rows.map(([, listed]) => listed)).toEqual([3, ""]);
  });
  it("leaves the counted number out when the differences were cut off", () => {
    const { rows } = sheetOf(
      {
        blind: false,
        more: true,
        lines: [line("B1", { status: "COUNTED", listed: 2 } as never)],
      },
      texts,
    );
    expect(rows[0]).toEqual(["B1", 2, "", "", "", "", "", ""]);
  });
});
