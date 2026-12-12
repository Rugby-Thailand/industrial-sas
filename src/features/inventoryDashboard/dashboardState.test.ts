import { describe, expect, it } from "vitest";
import {
  INITIAL_STATE,
  NO_FILTERS,
  activeFilterNames,
  appliesEveryFilter,
  decodeDashboardState,
  queryFilters,
  readPeriod,
  serializeDashboardState,
  type DashboardLinkState,
} from "./dashboardState";
import { ZONE_FILTERS, defaultLayout, WIDGETS } from "./widgets/registry";

// IDs in the shape Convex gives them.
const CUSTOMER_A = "k57a1siamsteel000000000000000001";
const CUSTOMER_B = "k57a1easternwire00000000000000002";
const BUILDING = "kd7b2buildinga000000000000000004";
const building = (index: number) =>
  `kd7b2building${String(index).padStart(19, "0")}`;

const linked: DashboardLinkState = {
  tab: "delivery",
  customerIds: [CUSTOMER_A, CUSTOMER_B],
  buildingIds: [BUILDING],
  storageFormats: ["PALLET"],
  lateOnly: true,
  period: { mode: "cycle", year: 2026, month: 11 },
};

describe("dashboard link state", () => {
  it("round-trips tab, filters and period through the link", () => {
    const encoded = serializeDashboardState(linked);
    expect(decodeDashboardState(encoded)).toEqual(linked);
    expect(
      new URLSearchParams(`d=${encodeURIComponent(encoded)}`).get("d"),
    ).toBe(encoded);
  });

  it("writes nothing for the default view", () => {
    expect(serializeDashboardState(INITIAL_STATE)).toBe("");
    expect(decodeDashboardState(null)).toEqual(INITIAL_STATE);
    expect(decodeDashboardState("not json")).toEqual(INITIAL_STATE);
  });

  it("drops what a link may not carry", () => {
    const state = decodeDashboardState(
      JSON.stringify({
        tab: "<Admin Tab>",
        customers: [
          CUSTOMER_A,
          "<script>",
          "abc",
          "K57A1SIAMSTEEL000000000000000001",
          `${CUSTOMER_B}"}`,
          7,
          CUSTOMER_A,
        ],
        buildings: Array.from({ length: 30 }, (_, index) => building(index)),
        formats: ["PALLET", "CRATE"],
        lateOnly: "yes",
        period: { mode: "month", year: 2026, month: 13 },
      }),
    );
    expect(state).toEqual({
      tab: null,
      customerIds: [CUSTOMER_A],
      buildingIds: Array.from({ length: 20 }, (_, index) => building(index)),
      storageFormats: ["PALLET"],
      lateOnly: false,
      period: null,
    });
  });

  it("accepts month, cycle and custom periods up to 366 days", () => {
    expect(readPeriod({ mode: "month", year: 2026, month: 2 })).toEqual({
      mode: "month",
      year: 2026,
      month: 2,
    });
    expect(
      readPeriod({ mode: "custom", from: "2026-01-01", to: "2026-12-31" }),
    ).not.toBeNull();
    expect(
      readPeriod({ mode: "custom", from: "2025-01-01", to: "2026-12-31" }),
    ).toBeNull();
    expect(
      readPeriod({ mode: "custom", from: "2026-12-10", to: "2026-12-01" }),
    ).toBeNull();
    expect(readPeriod({ mode: "week", year: 2026, month: 1 })).toBeNull();
  });

  it("passes only the active filters to dashboard reads", () => {
    expect(queryFilters(INITIAL_STATE)).toEqual({});
    expect(queryFilters(linked)).toEqual({
      customerIds: [CUSTOMER_A, CUSTOMER_B],
      buildingIds: [BUILDING],
      storageFormats: ["PALLET"],
      lateOnly: true,
    });
  });

  it("names the active filters and whether a read applies them all", () => {
    expect(activeFilterNames(linked)).toEqual([
      "customerIds",
      "buildingIds",
      "storageFormats",
      "lateOnly",
    ]);
    const byBuilding = { ...NO_FILTERS, buildingIds: [BUILDING] };
    expect(appliesEveryFilter(byBuilding, ZONE_FILTERS)).toBe(true);
    expect(appliesEveryFilter(linked, ZONE_FILTERS)).toBe(false);
    expect(appliesEveryFilter(NO_FILTERS, ZONE_FILTERS)).toBe(true);
  });
});

describe("widget registry", () => {
  it("leaves Space out of the default layout without placements", () => {
    const without = defaultLayout(false);
    expect(without.map(({ tab }) => tab)).toEqual([
      "today",
      "delivery",
      "stats",
    ]);
    expect(
      without.flatMap(({ widgets }) => widgets.map(({ key }) => key)),
    ).not.toContain("spaceUsed");
    expect(defaultLayout(true).map(({ tab }) => tab)).toEqual([
      "today",
      "delivery",
      "space",
      "stats",
    ]);
  });

  it("places each widget in a size it declares", () => {
    for (const { widgets } of defaultLayout(true))
      for (const { key, size } of widgets) {
        expect(WIDGETS[key].sizes, key).toContain(size);
      }
  });
});
