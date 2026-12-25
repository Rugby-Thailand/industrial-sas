import { describe, expect, it } from "vitest";
import { bringHere, readShipTab, shipAgain } from "../parts/address";
import { palletIn } from "./scanned";
import {
  handProblem,
  lacksAmount,
  newLine,
  partyOf,
  wantedLines,
} from "./shipDraft";

const TODAY = "2027-01-10";
const seat = (
  id: string,
  l: number,
  pallet: object = {},
  over: object = {},
) => ({
  c: 0,
  l,
  state: "stored",
  pallet: {
    id,
    code: id,
    productId: "film",
    lot: "",
    pieces: 40,
    w: 1_100,
    d: 1_000,
    h: 1_400,
    since: 0,
    rev: 1,
    ...pallet,
  },
  ...over,
});
describe("the address of a shipment form", () => {
  it.each([
    [undefined, null],
    ["film", { kind: "product", productId: "film" }],
    [
      bringHere("film", "b2").tab,
      { kind: "product", productId: "film", toBuildingId: "b2" },
    ],
    [shipAgain("d1").tab, { kind: "again", dispatchId: "d1" }],
    ["again", null],
  ])("reads %s", (tab, start) => {
    expect(readShipTab(tab)).toEqual(start);
  });
});

describe("a shipment that is filled in", () => {
  it("asks only for complete lines", () => {
    expect(
      wantedLines([
        newLine(0, "film"),
        newLine(1, null),
        { ...newLine(2, "tea"), quantity: null },
        { ...newLine(3, "salt"), unit: "PIECES", quantity: 120 },
      ]),
    ).toEqual([
      { productId: "film", unit: "PALLETS", quantity: 1 },
      { productId: "salt", unit: "PIECES", quantity: 120 },
    ]);
  });

  it.each([
    [0.5, 0.5],
    [12.3456, 12.346],
    [0.0001, null],
    [0, null],
    [null, null],
  ])("asks for %s pieces as %s", (quantity, asked) => {
    const line = { ...newLine(0, "film"), unit: "PIECES" as const, quantity };
    expect(wantedLines([line]).map((one) => one.quantity)).toEqual(
      asked === null ? [] : [asked],
    );
    expect(lacksAmount(line)).toBe(asked === null);
  });

  it("leaves out a customer without a name", () => {
    expect(partyOf({ kind: "CUSTOMER", name: "  " })).toBeUndefined();
    expect(partyOf(null)).toBeUndefined();
    const chosen = { kind: "CUSTOMER", customerId: "c1", name: "" } as never;
    expect(partyOf(chosen)).toBe(chosen);
  });

  it.each([
    [{}, {}, null],
    [{ hold: "WET" }, {}, "PALLET_ON_HOLD"],
    [{ expires: "2027-01-09" }, {}, "PALLET_EXPIRED"],
    [{ shipmentId: "s2" }, {}, "PALLET_BOOKED"],
    [{}, { move: "planned" }, "PALLET_BEING_MOVED"],
    // Its own pallet may be on its way to the waiting area.
    [{ shipmentId: "s1" }, { move: "planned" }, null],
    [{}, { state: "reserved" }, "PALLET_NOT_IN_A_SPOT"],
  ])("says why a picked pallet stays: %j %j", (pallet, over, code) => {
    const placed = { seat: seat("1", 0, pallet, over) } as never;
    expect(handProblem(placed, { today: TODAY, shipmentId: "s1" })).toBe(code);
  });
});

it("finds a pallet of a list by its label or a short code", () => {
  const list = [
    { id: "k1", code: "P-000012" },
    { id: "k2", code: "P-000013" },
  ];
  expect(palletIn(list, "ISAS:PALLET:1:k2")).toBe(list[1]);
  expect(palletIn(list, "12")).toBe(list[0]);
  expect(palletIn(list, "P-000099")).toBeUndefined();
});
