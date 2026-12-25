import { describe, expect, it } from "vitest";

import {
  importParts,
  lotFor,
  lotNames,
  lotProblem,
  readDate,
  readRows,
  rowProblem,
  rowsWithout,
  withRow,
  type ImportRow,
  type KnownLot,
} from "./importRows";

const problems = (text: string) =>
  readRows(text).map((read) => read.problem?.code ?? null);

describe("reading rows", () => {
  it("reads a table copied from a spreadsheet", () => {
    const rows = readRows(
      [
        "Product\tPieces\tPallets\tLot\tBest before\tSpot",
        "Shipping carton\t240\t2\tsc-old1\t\ta-01",
        "",
        "Film roll 500 mm\t1,200\t\tFR-77\t31/03/2027\t",
      ].join("\r\n"),
    );
    expect(rows).toEqual([
      {
        row: {
          line: 2,
          product: "Shipping carton",
          pieces: 240,
          pallets: 2,
          lot: "SC-OLD1",
          place: "A-01",
        },
      },
      {
        // The empty line keeps its number, as in the spreadsheet.
        row: {
          line: 4,
          product: "Film roll 500 mm",
          pieces: 1200,
          pallets: 1,
          lot: "FR-77",
          expiresOn: "2027-03-31",
          place: "",
        },
      },
    ]);
  });

  it("knows Thai headers in any order", () => {
    const [read] = readRows(
      "ตำแหน่ง;ล็อต;วันหมดอายุ;จำนวนพาเลท;จำนวน;สินค้า\nA01;L1;31.03.2570;3;50;ฝาฟ้า",
    );
    expect(read).toEqual({
      row: {
        line: 2,
        product: "ฝาฟ้า",
        pieces: 50,
        pallets: 3,
        lot: "L1",
        expiresOn: "2027-03-31",
        place: "A01",
      },
    });
    const short = readRows("สินค้า,จำนวน,พาเลท\nฝาฟ้า,50,3")[0];
    expect(short).toMatchObject({ row: { pieces: 50, pallets: 3 } });
  });

  it("uses the fixed order without a header", () => {
    expect(readRows("Blue lid,50,2,L9,2027-03-31,B02")[0]).toMatchObject({
      row: { line: 1, product: "Blue lid", lot: "L9", place: "B02" },
    });
    // One word that looks like a header does not make one.
    expect(readRows("Item box,50")[0]).toMatchObject({
      row: { line: 1, product: "Item box" },
    });
  });

  it("keeps separators and quotes inside quotes", () => {
    expect(readRows('"Lid, blue ""XL""",50')[0]).toMatchObject({
      row: { product: 'Lid, blue "XL"', pieces: 50 },
    });
    expect(readRows("\uFEFFproduct;qty\nLid, blue;50")[0]).toMatchObject({
      row: { product: "Lid, blue" },
    });
  });

  it("says what is wrong with a row", () => {
    expect(
      problems(
        [
          "product,pieces,pallets,lot,best before",
          ",50,1",
          "Lid,,1",
          "Lid,0,1",
          // The unit decides later whether 1.5 is right.
          "Lid,1.5,1",
          "Lid,1.2345,1",
          "Lid,100000,1",
          "Lid,50,0",
          "Lid,50,61",
          "Lid,50,x",
          "Lid,50,1.5",
          "Lid,50,1,,31/02/2027",
          "Lid,50,1,,soon",
          `Lid,50,1,${"L".repeat(25)}`,
          "Lid,99999,60,L1,2027-3-1",
        ].join("\n"),
      ),
    ).toEqual([
      "ROW_NO_PRODUCT",
      "ROW_PIECES",
      "ROW_PIECES",
      null,
      "ROW_PIECES",
      "ROW_PIECES",
      "ROW_PALLETS",
      "ROW_PALLETS",
      "ROW_NUMBER",
      "ROW_PALLETS",
      "ROW_DATE",
      "ROW_DATE",
      "LOT_TOO_LONG",
      null,
    ]);
    expect(readRows("Lid,50,1,,soon")[0]).toEqual({
      line: 1,
      product: "Lid",
      problem: { code: "ROW_DATE", values: { text: "soon" } },
    });
    expect(readRows(" \n\n")).toEqual([]);
  });

  it("reads amounts as people write them, and asks about the others", () => {
    const pieces = (text: string) => {
      const read = readRows(`Lid;${text}`)[0]!;
      return read.problem ? read.problem.code : read.row.pieces;
    };
    expect(["1,200", "1 200", "12,5", "1.25", "๔๐"].map(pieces)).toEqual([
      1200, 1200, 12.5, 1.25, 40,
    ]);
    for (const text of ["1,2000", "1e3", "0x10", "-4", "4 or 5"])
      expect(pieces(text), text).toBe("ROW_NUMBER");
    expect(readRows("Lid;1,2000")[0]).toEqual({
      line: 1,
      product: "Lid",
      problem: { code: "ROW_NUMBER", values: { text: "1,2000" } },
    });
  });

  it("keeps the rows that were not added, with their header", () => {
    const table = "Product;Pieces;Pallets\r\nLid;50;1\r\nCup;x;1\n\nBox;5;1";
    expect(rowsWithout(table, new Set([2, 5]))).toBe(
      "Product;Pieces;Pallets\nCup;x;1\n",
    );
    expect(rowsWithout(table, new Set([2, 3, 5]))).toBe("");
  });

  it("goes on from the name it got when it makes up a lot", () => {
    const some = (lot: string) => {
      const names = lotNames(lot);
      return [1, 2, 3].map(() => names.next().value);
    };
    expect(some("SF-2612B")).toEqual(["SF-2612B", "SF-2612B-2", "SF-2612B-3"]);
    expect(some("SF-2612B-4")).toEqual([
      "SF-2612B-4",
      "SF-2612B-5",
      "SF-2612B-6",
    ]);
  });

  it("puts a row back into the columns the table has", () => {
    const row = {
      product: 'Lid "A"; blue',
      pieces: 1.5,
      pallets: 2,
      lot: "L1",
      expiresOn: "2027-03-01",
    };
    const again = (text: string) => {
      const last = readRows(withRow(text, row)).at(-1)!;
      return last.problem ?? last.row;
    };
    expect(again("")).toEqual({ line: 1, place: "", ...row });
    expect(again("Spot;Product;Note;Pieces;Pallets\nA1;Cup;x;1;1\n")).toEqual({
      line: 3,
      product: row.product,
      pieces: 1.5,
      pallets: 2,
      lot: "",
      place: "",
    });
  });

  it("lets a lot have one product and one best-before day", () => {
    const lid = { productId: "lid", product: "Lid", expiresOn: "2027-03-01" };
    const { expiresOn: _, ...undated } = lid;
    const code = (...rows: [KnownLot, KnownLot]) =>
      lotProblem("L1", ...rows)?.code ?? null;
    expect(code(lid, lid)).toBeNull();
    // The day is known by then.
    expect(code(lid, undated)).toBeNull();
    expect(code(undated, lid)).toBe("LOT_WITHOUT_DATE");
    expect(code(lid, { ...lid, expiresOn: "2027-04-01" })).toBe(
      "LOT_OTHER_DATE",
    );
    expect(code(lid, { ...lid, productId: "cup" })).toBe("LOT_OTHER_PRODUCT");
  });

  it("reads days in three ways and refuses days that do not exist", () => {
    expect(readDate("2027-3-1")).toBe("2027-03-01");
    expect(readDate("1/3/2027")).toBe("2027-03-01");
    expect(readDate("1.3.2570")).toBe("2027-03-01");
    expect(readDate("29/02/2027")).toBeNull();
    expect(readDate("03-01-2027")).toBeNull();
  });
});

describe("an import", () => {
  const row = (line: number, pallets: number): ImportRow => ({
    line,
    product: "Lid",
    pieces: 50,
    pallets,
    lot: "",
    place: "",
  });
  it("is made in changes of at most twenty pallets", () => {
    const parts = importParts([row(1, 5), row(2, 38), row(3, 1)]);
    expect(
      parts.map((part) => part.map(({ line, pallets }) => [line, pallets])),
    ).toEqual([
      [
        [1, 5],
        [2, 15],
      ],
      [[2, 20]],
      [
        [2, 3],
        [3, 1],
      ],
    ]);
    expect(importParts([])).toEqual([]);
  });
  it("checks rows the browser did not read", () => {
    expect(rowProblem(row(1, 1))).toBeNull();
    expect(rowProblem({ ...row(1, 1), pieces: NaN })?.code).toBe("ROW_PIECES");
    expect(rowProblem({ ...row(1, 1), expiresOn: "x" })?.code).toBe("ROW_DATE");
  });
  it("makes up a lot from the name and the half of the month", () => {
    expect(lotFor("Film roll 500 mm", "2026-12-15")).toBe("FR-2612A");
    expect(lotFor("Film", "2026-12-16")).toBe("F-2612B");
  });
});
