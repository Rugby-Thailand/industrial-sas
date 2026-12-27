import { describe, expect, it } from "vitest";
import type {
  BoardPallet,
  BoardProduct,
  PlaceState,
  SeatedPallet,
} from "../../../../convex/model/stock/board";
import type { PlacedPallet } from "../data/boardStock";
import { clearCode, fromThaiKeys } from "@/features/storageKit";
import { hitOf, searchBoard } from "./search";

const pallet = (id: string, code: string, productId: string, lot = "") =>
  ({ id, code, productId, lot }) as BoardPallet;
const place = (id: string, code: string): PlaceState =>
  ({ place: { id, code }, settings: {}, seats: [] }) as unknown as PlaceState;

const a = place("loc-a", "A-01");
const b = place("loc-b", "Waiting");
const seat = (value: BoardPallet): SeatedPallet => ({
  pallet: value,
  state: "stored",
  c: 0,
  l: 0,
});
const first = pallet("one", "P-000042", "tape", "L-77");
const second = pallet("two", "P-000043", "film");
const placed: readonly PlacedPallet[] = [
  { pallet: first, at: a, seat: seat(first) },
  { pallet: second, at: b, seat: seat(second) },
];
const stock = {
  places: [a, b],
  byId: new Map([
    ["loc-a", a],
    ["loc-b", b],
  ]),
  byCode: new Map([
    ["A-01", a],
    ["Waiting", b],
  ]),
  pallets: new Map(placed.map((one) => [one.pallet.id, one])),
};
const products = new Map(
  [
    { id: "tape", sku: "TP-1", name: "Packing tape" },
    { id: "film", sku: "FM-9", name: "Stretch film" },
  ].map((product) => [product.id, product as BoardProduct]),
);

describe("a typed code or a scanned label", () => {
  it.each([
    ["a-01", "place", "loc-a"],
    ["ISAS:LOCATION:1:loc-b", "place", "loc-b"],
    ["waiting", "place", "loc-b"],
    ["ISAS:PALLET:1:one", "pallet", "one"],
    ["42", "pallet", "one"],
    ["P-43", "pallet", "two"],
    [" p-000043 ", "pallet", "two"],
  ])("%s names a %s", (text, kind, id) => {
    const hit = hitOf(stock, text);
    expect(hit?.kind).toBe(kind);
    expect(hit?.kind === "place" ? hit.state.place.id : hit?.id).toBe(id);
  });
  it("does not guess", () => {
    expect(hitOf(stock, "A-0")).toBeNull();
    expect(hitOf(stock, "  ")).toBeNull();
    expect(clearCode("isas:pallet:1:abc")).toBe("abc");
  });

  const spots = (...codes: string[]) => ({
    ...stock,
    byCode: new Map(codes.map((code) => [code, place(`id-${code}`, code)])),
  });
  it("knows the short name on the map while only one spot has it", () => {
    const hit = hitOf(spots("FG1-L04", "FG1-L14"), "l04");
    expect(hit).toMatchObject({ state: { place: { code: "FG1-L04" } } });
    expect(hitOf(spots("FG1-L04", "PD-L04"), "L04")).toBeNull();
    // Digits are the end of a pallet code.
    expect(hitOf(spots("FG1-04"), "04")).toBeNull();
  });
  it("knows pallets that wait for a spot, by code and by label", () => {
    const loose = [{ id: "nine", code: "P-000009" }];
    const found = { kind: "pallet", id: "nine" };
    expect(hitOf(stock, "9", loose)).toEqual(found);
    expect(hitOf(stock, "ISAS:PALLET:1:nine", loose)).toEqual(found);
    expect(hitOf(stock, "9")).toBeNull();
  });
  it("reads a scanner that types with the Thai keyboard on", () => {
    expect(fromThaiKeys("ญขจจจจภ/")).toBe("P-000042");
    expect(hitOf(stock, "ญขจจจจภ/")).toEqual({ kind: "pallet", id: "one" });
    expect(fromThaiKeys("P-000042")).toBe("P-000042");
  });
});

describe("searching the open building", () => {
  const find = (text: string) => searchBoard(stock, products, text);
  it("lights the places that hold a product", () => {
    const hits = find("TAPE");
    expect([...hits!.codes]).toEqual(["A-01"]);
    expect(hits!.products.map((product) => product.id)).toEqual(["tape"]);
  });
  it("finds a product by its SKU, a lot and a part of a pallet code", () => {
    expect([...find("fm-")!.codes]).toEqual(["Waiting"]);
    expect(find("l-77")!.lots.map(({ lot }) => lot)).toEqual(["L-77"]);
    expect(find("00004")!.pallets).toHaveLength(2);
  });
  it("lists products by SKU, however old they are", () => {
    const made = ["FG-100", "FG-10", "FG-9"].map(
      (sku) => [sku, { id: sku, sku, name: "Film" } as BoardProduct] as const,
    );
    const hits = searchBoard(stock, new Map(made), "fg-");
    expect(hits!.products.map(({ sku }) => sku)).toEqual([
      "FG-9",
      "FG-10",
      "FG-100",
    ]);
  });
  it("finds nothing for a blank box", () => {
    expect(find("  ")).toBeNull();
    expect(find("zzz")!.codes.size).toBe(0);
  });
});
