import { describe, expect, it } from "vitest";
import {
  alignLines,
  ownLotProblem,
  piecesOf,
  startLines,
  sumsOf,
  withAnotherLot,
  type DueLine,
} from "./receiveDraft";

const due = (
  productId: string,
  pieces: number,
  expiresOn: string | null = null,
): DueLine => ({
  product: { productId, name: productId.toUpperCase() },
  due: pieces,
  suggested: { piecesPerPallet: 40, lot: `${productId}-1`, expiresOn },
});
const TODAY = "2027-01-10";

describe("what comes off the truck", () => {
  it("starts with everything that is due, less what is refused", () => {
    const delivery = [due("a", 100), due("b", 0)];
    const [a, b] = startLines(delivery);
    expect([a!.on, b!.on]).toEqual([true, false]);
    expect(piecesOf(a!, 100)).toBe(100);
    expect(piecesOf({ ...a!, refuse: true, refused: 30 }, 100)).toBe(70);
    expect(
      piecesOf({ ...a!, pieces: 90, refuse: true, refused: 30 }, 100),
    ).toBe(90);
  });

  it("lets two lots share what is due, and keeps the rest apart", () => {
    const delivery = [due("a", 100)];
    const [first, second] = withAnotherLot(startLines(delivery), delivery[0]!);
    const lines = [
      { ...first!, pieces: 70 },
      { ...second!, pieces: 50 },
    ];
    const sums = sumsOf(lines, delivery, 10);
    expect(sums.get(first!.key)).toEqual({
      pieces: 70,
      extra: 0,
      pallets: 2,
      last: 30,
      stays: 0,
    });
    // 110 may come in, so 40 of the 50 fit.
    expect(sums.get(second!.key)).toMatchObject({
      extra: 10,
      pallets: 1,
      last: null,
      stays: 0,
    });
  });

  it("says what stays due once, on the last lot", () => {
    const delivery = [due("a", 100)];
    const [first, second] = withAnotherLot(startLines(delivery), delivery[0]!);
    const sums = sumsOf(
      [
        { ...first!, pieces: 20 },
        { ...second!, pieces: 30 },
      ],
      delivery,
      0,
    );
    expect(sums.get(first!.key)!.stays).toBe(0);
    expect(sums.get(second!.key)!.stays).toBe(50);
  });

  it("does not take one lot for two products or two dates", () => {
    const delivery = [due("a", 10, "2027-05-01"), due("b", 10)];
    const [a, b] = startLines(delivery);
    const taken = { ...b!, lot: " A-1 " };
    expect(ownLotProblem(taken, [a!, taken], delivery, TODAY)).toEqual({
      code: "LOT_OTHER_PRODUCT",
      values: { lot: "A-1", product: "A" },
    });
    const other = { ...a!, key: 9, expiresOn: "2027-06-01" };
    expect(ownLotProblem(other, [a!, other], delivery, TODAY)?.code).toBe(
      "LOT_OTHER_DATE",
    );
    expect(
      ownLotProblem({ ...a!, expiresOn: "" }, [], delivery, TODAY)?.code,
    ).toBe("DATE_MISSING");
  });

  it("follows a delivery that somebody changes meanwhile", () => {
    const lines = startLines([due("a", 10), due("b", 10)]);
    const next = alignLines(lines, [due("b", 10), due("c", 5)]);
    expect(next.map(({ productId }) => productId)).toEqual(["b", "c"]);
    expect(new Set(next.map(({ key }) => key)).size).toBe(2);
    expect(alignLines(lines, [due("a", 1), due("b", 2)])).toBe(lines);
  });
});
