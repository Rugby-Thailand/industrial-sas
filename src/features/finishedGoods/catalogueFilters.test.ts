import { describe, expect, it } from "vitest";
import {
  createRowComparator,
  matchesRow,
} from "../../../convex/finishedGoods/catalogueFilters";
import {
  finishedGoodsList,
  finishedGoodProduct,
} from "@tests/fixtures/finished-goods-ui";
import { catalogueRows } from "@tests/fixtures/paginationTestAdapter";
import {
  activeConditions,
  clearColumn,
  clearCondition,
  clearConditions,
  filtersValid,
  newCatalogueState,
  newFilters,
  readCatalogueState,
  serializeCatalogueState,
  type CatalogueFilters,
} from "./catalogueFilters";

const serverRow = {
  id: "unit",
  name: "Box",
  sku: "FG-001",
  code: "P-001",
  search: "Box FG-001 P-001",
  quantity: 50,
  unit: "pieces",
  format: "BOX",
  formats: ["BOX"],
  progress: [],
  status: "STORED",
  lot: "",
  measured: false,
  length: undefined,
  width: undefined,
  height: undefined,
  stored: 0,
  awaitingStorage: 0,
  awaitingMeasurement: 0,
  moving: 0,
  updatedAt: 0,
};

describe("server catalogue sorting", () => {
  it.each(["en", "th"])(
    "keeps numeric text and stable ties in %s",
    (locale) => {
      const compare = createRowComparator("name:asc", locale);
      const prefix = locale === "th" ? "กล่อง" : "Box";
      const sample = [
        { ...serverRow, id: "unit-10", name: `${prefix} 2` },
        { ...serverRow, id: "unit-1", name: `${prefix} 10` },
        { ...serverRow, id: "unit-2", name: `${prefix} 2` },
      ];
      expect(sample.sort(compare).map((row) => row.id)).toEqual([
        "unit-2",
        "unit-10",
        "unit-1",
      ]);
    },
  );
  it.each(["asc", "desc"])(
    "keeps absent dimensions last in %s order",
    (direction) => {
      const sample = [
        { ...serverRow, id: "unknown", length: undefined },
        { ...serverRow, id: "zero", length: 0 },
        { ...serverRow, id: "measured", length: 1.2 },
      ];
      expect(
        sample
          .sort(createRowComparator(`length:${direction}`, "en"))
          .map((row) => row.id),
      ).toEqual(
        direction === "asc"
          ? ["zero", "measured", "unknown"]
          : ["measured", "zero", "unknown"],
      );
    },
  );
  it("keeps quantity units grouped and sorts quantities within the group", () => {
    const sample = [
      { ...serverRow, id: "pieces", unit: "pieces", quantity: 1000 },
      { ...serverRow, id: "kg-low", unit: "kg", quantity: 2 },
      { ...serverRow, id: "kg-high", unit: "kg", quantity: 10 },
    ];
    expect(
      sample
        .sort(createRowComparator("quantity:desc", "en"))
        .map((row) => row.id),
    ).toEqual(["kg-high", "kg-low", "pieces"]);
  });
  it.each(["en", "th"])(
    "keeps case- and accent-variant units in a total order in %s",
    (locale) => {
      const sample = [
        { ...serverRow, id: "a", unit: "PCS", quantity: 5 },
        { ...serverRow, id: "b", unit: "pcs", quantity: 3 },
        { ...serverRow, id: "c", unit: "PCS", quantity: 1 },
        { ...serverRow, id: "d", unit: "pćs", quantity: 4 },
        { ...serverRow, id: "e", unit: "pcs", quantity: 2 },
      ];
      for (const direction of ["asc", "desc"]) {
        const sort = `quantity:${direction}`;
        const compare = createRowComparator(sort, locale);
        const ordered = [...sample].sort(compare);
        for (let i = 0; i < ordered.length; i++) {
          for (let j = i + 1; j < ordered.length; j++) {
            expect(compare(ordered[i]!, ordered[j]!)).toBeLessThan(0);
            expect(compare(ordered[j]!, ordered[i]!)).toBeGreaterThan(0);
          }
        }
      }
    },
  );
  it("keeps the default newest-first order with deterministic identity ties", () => {
    const sample = [
      { ...serverRow, id: "b", updatedAt: 2 },
      { ...serverRow, id: "old", updatedAt: 1 },
      { ...serverRow, id: "a", updatedAt: 2 },
    ];
    expect(
      sample.sort(createRowComparator("", "en")).map((row) => row.id),
    ).toEqual(["a", "b", "old"]);
  });
});

// Catalogue rows built the way the server builds them, filtered and sorted by
// the production Convex matcher and comparator.
const rows = catalogueRows({
  products: [
    finishedGoodProduct,
    {
      ...finishedGoodProduct,
      _id: "b",
      sku: "FG-002",
      name: "Empty",
      status: "DRAFT" as const,
    },
    {
      ...finishedGoodProduct,
      _id: "c",
      sku: "FG-003",
      name: "Liquid",
      unit: "kg",
    },
  ],
  pallets: [
    {
      ...finishedGoodsList.pallets[0]!,
      quantity: 50,
      storageFormat: "BOX" as const,
    },
    {
      ...finishedGoodsList.pallets[0]!,
      _id: "second",
      code: "P-002",
      quantity: 50,
      status: "STORED" as const,
      lengthMm: 1200,
      widthMm: 1000,
      heightMm: 1400,
      storageFormat: "PALLET" as const,
    },
    {
      ...finishedGoodsList.pallets[0]!,
      _id: "third",
      productId: "c",
      code: "P-003",
      quantity: 5,
      status: "STORED" as const,
      moveStatus: "IN_TRANSIT" as const,
      activeMoveId: "move-third",
      lot: "LIQ",
    },
    {
      ...finishedGoodsList.pallets[0]!,
      _id: "retired",
      quantity: 999,
      retiredAt: 123,
    },
  ],
});
const match = (
  f: Partial<CatalogueFilters>,
  tab: "products" | "pallets" = "products",
  search = "",
) => {
  const filters = { ...newFilters(), ...f };
  return rows[tab]
    .filter((r) => matchesRow(r, filters, search))
    .sort(createRowComparator(filters.sort, "en"))
    .map((r) => r.id);
};

describe("catalogue column filtering", () => {
  it("combines columns with AND and choices with OR", () => {
    expect(
      match({
        formats: ["BOX", "PALLET"],
        statuses: ["ACTIVE"],
        progress: ["stored"],
      }),
    ).toEqual(["product-a"]);
    expect(match({ formats: ["BOX"], statuses: ["DRAFT"] })).toEqual([]);
    expect(match({ statuses: ["ACTIVE", "DRAFT"], record: "empty" })).toEqual([
      "b",
    ]);
  });
  it("matches mixed progress and empty products without treating moving units as stored", () => {
    expect(match({ progress: ["awaitingMeasurement", "stored"] })).toEqual([
      "product-a",
    ]);
    expect(match({ progress: ["empty", "moving"] })).toEqual(["b", "c"]);
  });
  it("uses inclusive ranges, zero, decimals and exact counting units", () => {
    expect(
      match({ unit: "pieces", quantity: { min: "100", max: "100" } }),
    ).toEqual(["product-a"]);
    expect(match({ unit: "pieces", quantity: { min: "0", max: "0" } })).toEqual(
      ["b"],
    );
    expect(match({ unit: "kg", quantity: { min: "4.5", max: "5.1" } })).toEqual(
      ["c"],
    );
  });
  it("searches product names, SKU, storage-unit codes and lots", () => {
    expect(match({}, "products", "p-002")).toEqual(["product-a"]);
    expect(match({}, "pallets", " liquid ")).toEqual(["third"]);
    expect(match({ record: "fg-001", lot: "lot-001" }, "pallets")).toEqual([
      "pallet-a",
      "second",
    ]);
  });
  it("filters dimensions in metres and incomplete measurements", () => {
    expect(
      match(
        { length: { min: "1.2", max: "1.2" }, height: { min: "1", max: "2" } },
        "pallets",
      ),
    ).toEqual(["second"]);
    expect(match({ measurement: "unmeasured" }, "pallets")).toEqual([
      "pallet-a",
      "third",
    ]);
    expect(match({ statuses: ["STORED"] }, "pallets")).toEqual(["second"]);
    expect(match({ statuses: ["IN_TRANSIT"] }, "pallets")).toEqual(["third"]);
  });
  it("sorts numerically within unit groups and keeps missing dimensions last", () => {
    expect(match({ sort: "quantity:desc" })).toEqual(["c", "product-a", "b"]);
    expect(match({ sort: "length:asc" }, "pallets")[0]).toBe("second");
    expect(match({ sort: "length:desc" }, "pallets")[0]).toBe("second");
    expect(match({ sort: "name:asc" })).toEqual(["b", "c", "product-a"]);
  });
  it("validates ranges and requires a unit before applying quantity limits", () => {
    for (const quantity of [
      { min: "-1", max: "" },
      { min: "3", max: "2" },
      { min: "NaN", max: "" },
      { min: "Infinity", max: "" },
    ])
      expect(filtersValid({ ...newFilters(), unit: "pieces", quantity })).toBe(
        false,
      );
    expect(
      filtersValid({ ...newFilters(), quantity: { min: "0", max: "100" } }),
    ).toBe(false);
    expect(
      filtersValid({
        ...newFilters(),
        unit: "pieces",
        quantity: { min: "0", max: "0" },
      }),
    ).toBe(true);
  });
  it("clears only the requested column and its sorting", () => {
    const cleared = clearColumn(
      {
        ...newFilters(),
        record: "abc",
        statuses: ["ACTIVE"],
        sort: "status:asc",
      },
      "status",
    );
    expect(cleared.record).toBe("abc");
    expect(cleared.statuses).toEqual([]);
    expect(cleared.sort).toBe("");
  });
  it("counts each condition once and removes it without its sort", () => {
    const f = {
      ...newFilters(),
      formats: ["PALLET", "BOX"],
      unit: "pieces",
      quantity: { min: "1", max: "" },
      sort: "format:asc",
    };
    expect(activeConditions(f, "products")).toEqual(["quantity", "format"]);
    expect(clearCondition(f, "format")).toEqual({ ...f, formats: [] });
    expect(clearCondition(f, "quantity")).toEqual({
      ...f,
      unit: "",
      quantity: { min: "", max: "" },
    });
    expect(clearConditions(f)).toEqual({ ...newFilters(), sort: "format:asc" });
    expect(
      activeConditions(
        {
          ...newFilters(),
          measurement: "measured",
          length: { min: "1", max: "" },
          height: { min: "", max: "2" },
        },
        "pallets",
      ),
    ).toEqual(["measurement", "length", "height"]);
  });
  it("round trips both tabs and layout through the URL", () => {
    const state = {
      ...newCatalogueState(),
      layout: "table" as const,
      search: "กล่อง",
      products: {
        ...newFilters(),
        formats: ["BOX"],
        unit: "ชิ้น",
        quantity: { min: "0", max: "100" },
      },
      pallets: { ...newFilters(), lot: "LOT", sort: "code:desc" },
    };
    expect(
      readCatalogueState(
        `?fg=${encodeURIComponent(serializeCatalogueState(state))}`,
      ),
    ).toEqual(state);
  });
  it("keeps bookmarked keyword and record predicates distinct on both tabs", () => {
    const bookmark = new URLSearchParams({
      fg: JSON.stringify({
        search: "lot-001",
        products: { record: "fg-001" },
        pallets: { record: "p-002" },
      }),
    });
    const restored = readCatalogueState(bookmark.toString());
    expect(match(restored.products, "products", restored.search)).toEqual([
      "product-a",
    ]);
    expect(match(restored.pallets, "pallets", restored.search)).toEqual([
      "second",
    ]);
    expect(match({}, "pallets", restored.search)).toEqual([
      "pallet-a",
      "second",
    ]);
    expect(match({ record: restored.search }, "products")).toEqual([]);
    expect(match({ record: restored.search }, "pallets")).toEqual([]);
  });
  it("safely ignores malformed URLs, hidden columns and unknown options", () => {
    for (const query of [
      "?fg=bad",
      "?fg=null",
      "?fg=3",
      `?fg=${"x".repeat(13000)}`,
    ])
      expect(readCatalogueState(query)).toEqual(newCatalogueState());
    const parsed = readCatalogueState(
      `?fg=${encodeURIComponent(JSON.stringify({ products: { statuses: ["ACTIVE", "ACTIVE", "BAD"], lot: "invisible", measurement: "measured", sort: "lot:asc", quantity: { min: "1", max: "5" } }, pallets: { formats: ["BOX"], progress: ["stored"], width: { min: "5", max: "1" } } }))}`,
    );
    expect(parsed.products).toEqual({ ...newFilters(), statuses: ["ACTIVE"] });
    expect(parsed.pallets).toEqual(newFilters());
  });
});

it("writes compact URLs and removes default filter state", () => {
  expect(serializeCatalogueState(newCatalogueState())).toBe("");
  expect(
    serializeCatalogueState({ ...newCatalogueState(), layout: "cards" }),
  ).toBe('{"layout":"cards"}');
});
