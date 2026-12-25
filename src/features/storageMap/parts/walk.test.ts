import { describe, expect, it } from "vitest";
import { compileLayout } from "../../../../convex/model/storageMap/language";
import type { StockLayout } from "@/lib/convex/stockApi";
import { inWalkingOrder, nextStop, roundOf, startingWith } from "./walk";

const layout = compileLayout(({ building, column }) => {
  building("Hall", { width: 40, depth: 60, height: 4 });
  column(
    "A##",
    { x: 0, width: 3 },
    Array.from({ length: 30 }, () => 1.5),
  );
}) as unknown as StockLayout;
const codes = layout.places.map(({ code }) => code);

describe("the walk past the spots of a count", () => {
  it("goes round by round when there are many", () => {
    const round = roundOf(layout, codes);
    expect(round.stops).toHaveLength(24);
    expect(round.legs).not.toHaveLength(0);
    expect(inWalkingOrder(layout, codes)).toEqual(codes);
    expect(inWalkingOrder(layout, ["A09", "A01", "A05"])).toSatisfy(
      (stops: string[]) => stops[1] === "A05",
    );
  });
  it("goes on, then to new spots, then back to the skipped ones", () => {
    const stops = ["A", "B", "C"];
    expect(nextStop(stops, ["A", "B", "C", "D"], "A")).toBe("B");
    expect(nextStop(stops, ["A", "C", "D"], "A")).toBe("C");
    expect(nextStop(stops, ["A", "C", "D"], "C")).toBe("D");
    expect(nextStop(stops, ["A", "C"], "C")).toBe("A");
    expect(nextStop(stops, ["C"], "C")).toBeNull();
  });
  it("starts a round at the spot somebody stands at", () => {
    expect(startingWith(["A", "B", "C"], "B")).toEqual(["B", "C", "A"]);
    expect(startingWith(["A", "B"], "gone")).toEqual(["A", "B"]);
    expect(startingWith(["A", "B"])).toEqual(["A", "B"]);
  });
});
