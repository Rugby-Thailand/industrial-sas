/** Every reason the evening question can give has its words. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import en from "../../../messages/en/pallets.json";
import th from "../../../messages/th/pallets.json";

/** The codes a function of a server file can answer with. */
function codesOf(file: string, name: string) {
  const source = readFileSync(`convex/stock/${file}.ts`, "utf8");
  const from = source.indexOf(`function ${name}(`);
  const body = source.slice(from, source.indexOf("\n}\n", from));
  expect(from, name).toBeGreaterThanOrEqual(0);
  return [...body.matchAll(/"([A-Z]+(?:_[A-Z]+)+)"/g)].map(
    (match) => match[1]!,
  );
}

const eachPallet = () => [
  ...codesOf("shipmentsBooking", "notFinished"),
  ...codesOf("shipmentsLoading", "mayNotLeave").filter(
    // How a move is, not a reason.
    (code) => code !== "IN_TRANSIT",
  ),
];

describe.each([
  ["en", en],
  ["th", th],
])("the evening question in %s", (_, messages) => {
  const words = messages.PalletsFloor.evening;

  it("says why pallets are not asked about", () => {
    const codes = [...eachPallet(), ...codesOf("dayChecksOffer", "blockerOf")];
    expect(codes).toContain("PALLET_NOT_FINISHED");
    expect(Object.keys(words.blocked)).toEqual(expect.arrayContaining(codes));
  });

  it("says why a truck cannot have left", () => {
    const codes = [
      ...eachPallet(),
      // `onHold`, which the truck says first.
      "PALLET_ON_HOLD",
      ...codesOf("loadsWriting", "truckStays"),
      // Nobody is asked to scan a truck that is told as gone.
    ].filter((code) => code !== "SCAN_THE_TRUCK");
    expect(codes).toContain("PALLET_NOT_FINISHED");
    expect(Object.keys(words.stays)).toEqual(expect.arrayContaining(codes));
  });
});
