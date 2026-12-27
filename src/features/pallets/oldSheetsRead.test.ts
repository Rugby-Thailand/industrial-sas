import { describe, expect, it } from "vitest";
import type { OldSheet, OldSheets, PackJob } from "@/lib/convex/stockApi";
import type { BoardProduct } from "../../../convex/model/stock/board";
import {
  agreed,
  answersOf,
  NOTHING_CHOSEN,
  readSheets,
  type SheetsDraft,
} from "./oldSheetsRead";

const customer = (id: string) =>
  ({
    id,
    name: id,
    colour: null,
    company: null,
  }) as unknown as PackJob["customer"];
const SIAM = customer("siam");
const product = (id: string, name: string, more: object = {}) =>
  [id, { id, sku: id, name, unit: "pcs", ...more } as BoardProduct] as const;
const PRODUCTS = new Map([
  product("FILM", "Film roll"),
  product("BOX", "Box"),
  product("OLD", "Old box", { inactive: true }),
]);

let ids = 0;
const sheet = (
  more: { readonly [Key in keyof OldSheet]?: OldSheet[Key] | undefined } = {},
) =>
  ({
    id: `sheet-${++ids}`,
    version: 1,
    buildingId: "building",
    quantity: 3000,
    factoryQuantity: 1000,
    deliveryOn: "2026-12-30",
    customer: SIAM,
    customerText: "Siam",
    barcode: "FILM",
    partName: "",
    productIds: [],
    ...more,
  }) as unknown as OldSheet;
const answers = (
  sheets: readonly OldSheet[],
  draft: SheetsDraft = NOTHING_CHOSEN,
  page: Partial<Pick<OldSheets, "gone" | "buildings">> = {},
) =>
  answersOf(
    {
      sheets: [...sheets],
      gone: { sheets: 0, pieces: 0 },
      buildings: [],
      ...page,
    } as unknown as OldSheets,
    readSheets(sheets, PRODUCTS),
    draft,
    PRODUCTS,
  );

describe("what the sheets of one job say together", () => {
  it("asks nothing when all say the same", () => {
    expect(answers([sheet(), sheet(), sheet()])).toMatchObject({
      customer: "siam",
      product: { id: "FILM" },
      day: "2026-12-30",
      ordered: 3000,
      here: 3000,
      buildingId: null,
      missing: [],
    });
  });

  it("takes the answer of the others for a sheet that says nothing", () => {
    const sheets = [
      sheet(),
      sheet({ customer: null, customerText: "", deliveryOn: null }),
      sheet({ barcode: "" }),
    ];
    expect(answers(sheets).missing).toEqual([]);
    // And the page says on how many of them it stands.
    const read = readSheets(sheets, PRODUCTS);
    expect(agreed(read.days)?.sheets).toBe(2);
    expect(agreed(read.customers)?.sheets).toBe(2);
    expect(agreed(read.products)?.sheets).toBe(2);
  });

  it("asks when two say different things, and takes neither", () => {
    const sheets = [
      sheet(),
      sheet({
        customer: customer("asia"),
        deliveryOn: "2027-01-04",
        barcode: "BOX",
      }),
      sheet(),
    ];
    const asked = answers(sheets);
    expect(asked).toMatchObject({
      customer: undefined,
      product: undefined,
      day: undefined,
      missing: ["customerId", "productId", "deliveryOn"],
    });
    expect(
      answers(sheets, {
        ...NOTHING_CHOSEN,
        customerId: "asia",
        productId: "BOX",
        deliveryOn: "2027-01-04",
      }).missing,
    ).toEqual([]);
  });

  it("asks when one names a customer or a product the app does not know", () => {
    const sheets = [
      sheet(),
      sheet({
        customer: null,
        customerText: "Siam Prnt",
        barcode: "",
        partName: "Film rol",
      }),
    ];
    const read = readSheets(sheets, PRODUCTS);
    expect(read.customers.unknown).toEqual(["Siam Prnt"]);
    expect(read.products.unknown).toEqual(["Film rol"]);
    expect(answers(sheets).missing).toEqual([
      "customerId",
      "productId",
      "ordered",
    ]);
  });

  it("does not take a product that is not used any more", () => {
    expect(answers([sheet({ barcode: "OLD" })]).missing).toContain("productId");
  });

  it("lets somebody take back the product of the sheets", () => {
    const cleared = answers([sheet()], { ...NOTHING_CHOSEN, productId: null });
    expect(cleared.product).toBeUndefined();
    expect(cleared.missing).toContain("productId");
  });

  it("asks for pieces a sheet does not say, and for nothing impossible", () => {
    const empty = sheet({ factoryQuantity: undefined });
    const misread = sheet({ factoryQuantity: 12_000 });
    const sheets = [sheet(), empty, misread];
    expect(answers(sheets)).toMatchObject({
      here: null,
      orderedChoices: [],
      missing: ["pieces"],
    });
    const typed = (a: number, b: number) =>
      answers(sheets, {
        ...NOTHING_CHOSEN,
        pieces: { [empty.id]: a, [misread.id]: b },
      });
    expect(typed(1000, 1000)).toMatchObject({ here: 3000, missing: [] });
    expect(typed(0.5, 1000).missing).toEqual(["pieces"]);
    expect(typed(1000, 1_000_000).missing).toEqual(["pieces"]);
  });

  it("asks whether more comes when less is here than the sheets say", () => {
    const sheets = [sheet(), sheet()];
    expect(answers(sheets)).toMatchObject({
      orderedChoices: [2000, 3000],
      ordered: undefined,
      missing: ["ordered"],
    });
    expect(
      answers(sheets, { ...NOTHING_CHOSEN, ordered: 2000 }).missing,
    ).toEqual([]);
    // One left on paper: what is here is the rest.
    expect(
      answers(sheets, NOTHING_CHOSEN, { gone: { sheets: 1, pieces: 1000 } }),
    ).toMatchObject({ ordered: 2000, missing: [] });
  });

  it("asks for the building only where there is a choice", () => {
    const sheets = [sheet(), sheet({ buildingId: null })];
    const at = (...names: string[]) => ({
      buildings: names.map((name) => ({ id: name, name })),
    });
    const quick = { ...NOTHING_CHOSEN, ordered: 3000 };
    expect(
      answers(sheets, quick, at("a", "b") as unknown as Partial<OldSheets>)
        .missing,
    ).toEqual(["buildingId"]);
    expect(
      answers(sheets, quick, at("a") as unknown as Partial<OldSheets>),
    ).toMatchObject({ buildingId: "a", missing: [] });
  });
});

it("asks about a product that has the name and not the code", () => {
  const read = readSheets(
    [sheet({ barcode: "NEW-CODE", partName: "Film roll" }), sheet()],
    PRODUCTS,
  );
  expect(agreed(read.products)).toBeUndefined();
  expect(read.products.offered.map(({ id }) => id)).toEqual(["FILM"]);
});
