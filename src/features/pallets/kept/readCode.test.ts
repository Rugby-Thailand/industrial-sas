import { expect, it } from "vitest";
import { palletCode, readCode } from "./readCode";

it("reads the ID out of a printed label", () => {
  expect(readCode(" ISAS:PALLET:1:abc123 ")).toEqual({
    kind: "pallet",
    id: "abc123",
    text: "ISAS:PALLET:1:abc123",
  });
  expect(readCode("isas:location:1:xyz")).toEqual({
    kind: "place",
    id: "xyz",
    text: "ISAS:LOCATION:1:xyz",
  });
  expect(readCode("ISAS:ROLL:1:abc")).toEqual({ kind: "other" });
});

it("keeps what somebody typed", () => {
  expect(readCode("f1-l20-7")).toEqual({
    kind: "text",
    code: "F1-L20-7",
    text: "f1-l20-7",
  });
});

it("knows the number of a pallet", () => {
  expect(palletCode("418")).toBe("P-000418");
  expect(palletCode("P-418")).toBe("P-000418");
  expect(palletCode("P000418")).toBe("P-000418");
  expect(palletCode("F1-L20-7")).toBeNull();
  // Next to a pallet a number alone is a spot.
  expect(palletCode("418", false)).toBeNull();
  expect(palletCode("P-418", false)).toBe("P-000418");
});
