import { describe, expect, it } from "vitest";

import {
  goodsOf,
  isShared,
  partsCounted,
  partsWith,
  partsWithout,
  sameParts,
} from "./palletParts";

const part = (jobId: string, pieces: number) => ({ jobId, pieces });
const two = [part("a", 310), part("b", 690)];

describe("a pallet that jobs share", () => {
  it("adds up to what is on it, and one job alone needs no parts", () => {
    expect(goodsOf(two)).toEqual({ quantity: 1000, jobs: two });
    expect(goodsOf([part("a", 310)])).toEqual({ quantity: 310 });
    expect(goodsOf([part("a", 0.1), part("b", 0.2)]).quantity).toBe(0.3);
  });

  it("is shared while two jobs have pieces on it", () => {
    expect(isShared(goodsOf(two))).toBe(true);
    expect(isShared(goodsOf([part("a", 0), part("b", 690)]))).toBe(false);
    expect(isShared({ quantity: 5 })).toBe(false);
  });

  it("keeps a job with nothing on it, and a new one comes last", () => {
    const left = partsWithout(two, [part("a", 310)]);
    expect(left).toEqual([part("a", 0), part("b", 690)]);
    expect(partsWith(left, [part("c", 5), part("b", 10)])).toEqual([
      part("a", 0),
      part("b", 700),
      part("c", 5),
    ]);
  });

  it("is the same with its jobs in another order", () => {
    const goods = goodsOf(two);
    expect(sameParts(goods, goodsOf([...two].reverse()))).toBe(true);
    expect(sameParts(goods, goodsOf([part("a", 300), part("b", 700)]))).toBe(
      false,
    );
    expect(sameParts(goods, { quantity: 1000 })).toBe(false);
  });
});

describe("a shared pallet that was counted again", () => {
  const lastFirst = ["b", "a"];
  it.each([
    ["misses pieces of the job that leaves last", 900, 310, 590],
    ["then of the one before it", 300, 300, 0],
    ["has more of the job that leaves last", 1050, 310, 740],
    ["has as many as before", 1000, 310, 690],
  ])("%s", (_, pieces, a, b) =>
    expect(partsCounted(two, pieces, lastFirst)).toEqual([
      part("a", a),
      part("b", b),
    ]),
  );

  it("gives nothing to a job that has nothing on it", () => {
    const parts = [part("a", 310), part("b", 0)];
    expect(partsCounted(parts, 320, lastFirst)).toEqual([
      part("a", 320),
      part("b", 0),
    ]);
  });
});
