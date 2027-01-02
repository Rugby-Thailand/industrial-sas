import { expect, it } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  EMPTY_PROBLEM,
  filledIn,
  jobsOf,
  piecesOf,
  sameProblem,
  typed,
  type ProblemFound,
} from "./problemDraft";

const siam = { customerId: "siam" as Id<"customers">, name: "Siam Steel" };
const other = { customerId: "other" as Id<"customers">, name: "Other" };
const lid = {
  productId: "lid" as Id<"finishedGoodsProducts">,
  name: "Lid",
};
const found: ProblemFound = {
  kind: { value: "MISSING", sure: true },
  quantity: { value: 200, sure: false },
  words: { value: "ของขาด 200 ชิ้น", sure: true },
  customer: { ...siam, sure: true },
  jobs: { value: ["FO-1", "FO-2"], sure: true },
  products: { value: [lid], sure: false },
};

it("fills what is empty and marks what AI was not sure of", () => {
  expect(filledIn(EMPTY_PROBLEM, found, undefined)).toEqual({
    ...EMPTY_PROBLEM,
    customer: siam,
    kind: "MISSING",
    words: "ของขาด 200 ชิ้น",
    quantity: "200",
    jobs: "FO-1, FO-2",
    products: [lid],
    marks: { quantity: "UNSURE", products: "UNSURE" },
  });
});

it("never changes what a person entered or emptied", () => {
  const mine = typed(
    typed(EMPTY_PROBLEM, { kind: "TOO_MANY", words: "My words" }),
    { quantity: "" },
  );
  expect(filledIn(mine, found, undefined)).toMatchObject({
    kind: "TOO_MANY",
    words: "My words",
    quantity: "",
  });
});

it("puts the words of a second screenshot under those of the first, once", () => {
  const first = filledIn(EMPTY_PROBLEM, found, undefined);
  const second: ProblemFound = { words: { value: "กล่องเปียก", sure: false } };
  const both = filledIn(first, second, undefined);
  expect(both.words).toBe("ของขาด 200 ชิ้น\nกล่องเปียก");
  expect(both.marks.words).toBe("UNSURE");
  // The same picture twice, or one without a problem, changes nothing.
  expect(filledIn(both, second, undefined)).toBe(both);
  expect(filledIn(both, {}, undefined)).toBe(both);
});

it("gives a customer only their own products", () => {
  // Another customer was chosen while AI was still reading.
  expect(
    filledIn(typed(EMPTY_PROBLEM, { customer: other }), found, undefined)
      .products,
  ).toEqual([]);
  const asked = { products: found.products! };
  const his = typed(EMPTY_PROBLEM, { customer: siam });
  expect(filledIn(his, asked, siam.customerId).products).toEqual([lid]);
  expect(filledIn(his, asked, other.customerId).products).toEqual([]);

  const filled = filledIn(EMPTY_PROBLEM, found, undefined);
  expect(typed(filled, { customer: null }).products).toEqual([]);
  expect(typed(filled, { customer: siam }).products).toEqual([lid]);
});

it("reads pieces and job numbers as they are typed", () => {
  const pieces = (quantity: string) => piecesOf({ ...EMPTY_PROBLEM, quantity });
  expect(pieces("")).toBeUndefined();
  expect(pieces(" 1,200 ")).toBe(1200);
  for (const wrong of ["0", "-1", "2.5", "many", "1000001"])
    expect(pieces(wrong)).toBeNull();
  expect(jobsOf({ ...EMPTY_PROBLEM, jobs: "FO-1, FO-2,,FO-1" })).toEqual([
    "FO-1",
    "FO-2",
  ]);
});

it("counts a mark alone as no change", () => {
  const touched = typed(EMPTY_PROBLEM, { words: "" });
  expect(sameProblem(touched, EMPTY_PROBLEM)).toBe(true);
  expect(sameProblem(typed(touched, { words: "x" }), EMPTY_PROBLEM)).toBe(
    false,
  );
});
