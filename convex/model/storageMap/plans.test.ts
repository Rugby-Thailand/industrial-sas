import { describe, expect, it } from "vitest";

import type { LayoutApi } from "./language";
import { loadTest } from "./layouts/loadTest";
import {
  compilePlan,
  FACTORY_SITE,
  LOCAL_WAREHOUSE_CODE,
  planRows,
  plansFor,
  stableText,
} from "./plans";

const local = plansFor({
  clerkOrganizationId: "org_local",
  warehouseCode: LOCAL_WAREHOUSE_CODE,
  localSeed: true,
});
const byKey = (key: string) => local.find((plan) => plan.key === key)!;
const rowsOf = (key: string, measured = {}) =>
  planRows(compilePlan(byKey(key), measured)!);

describe("which layouts a warehouse gets", () => {
  const keys = (site: Parameters<typeof plansFor>[0]) =>
    plansFor(site).map(({ key }) => key);

  it("gives the factory its own buildings, never the samples", () => {
    expect(keys({ ...FACTORY_SITE, localSeed: false })).toEqual([
      "main-hall",
      "fg1",
      "pd",
      "sb",
    ]);
    expect(keys({ ...FACTORY_SITE, localSeed: true })).toHaveLength(4);
  });

  it("gives any other warehouse or organization nothing", () => {
    const { clerkOrganizationId, warehouseCode } = FACTORY_SITE;
    for (const site of [
      { clerkOrganizationId, warehouseCode: "OTHER", localSeed: false },
      { clerkOrganizationId: "org_other", warehouseCode, localSeed: false },
      { clerkOrganizationId: "org_other", warehouseCode, localSeed: true },
      {
        clerkOrganizationId: "org_other",
        warehouseCode: LOCAL_WAREHOUSE_CODE,
        localSeed: false,
      },
    ])
      expect(keys(site)).toEqual([]);
  });

  it("uses every place code once in a warehouse", () => {
    const codes = local.flatMap((plan) =>
      compilePlan(plan)!.places.map(({ code }) => code),
    );
    expect(new Set(codes).size).toBe(codes.length);
    // Saved codes are upper case, so another spelling would never match.
    expect(codes.filter((code) => code !== code.trim().toUpperCase())).toEqual(
      [],
    );
    const buildings = local.map(({ buildingCode }) => buildingCode);
    expect(new Set(buildings).size).toBe(buildings.length);
  });
});

describe("the version of a layout", () => {
  it("stays the same until something in it changes", () => {
    for (const { key } of local)
      expect(rowsOf(key).revision, key).toBe(rowsOf(key).revision);
    expect(new Set(local.map(({ key }) => rowsOf(key).revision)).size).toBe(6);
  });

  it("changes with a measured size, and not with the planned one", () => {
    const planned = rowsOf("main-hall");
    const { id, value } = compilePlan(byKey("main-hall"))!.measures[0]!;
    expect(rowsOf("main-hall", { [id]: value }).revision).toBe(
      planned.revision,
    );
    expect(rowsOf("main-hall", { [id]: value - 0.01 }).revision).not.toBe(
      planned.revision,
    );
  });

  it("does not depend on the order of keys", () => {
    expect(stableText({ b: [1, { d: 2, c: undefined }], a: null })).toBe(
      stableText({ a: null, b: [1, { d: 2 }] }),
    );
    expect(stableText({ a: [1, 2] })).not.toBe(stableText({ a: [2, 1] }));
  });
});

describe("the rows of a layout", () => {
  it("adds the floors of the hall up", () => {
    const { building, floors } = rowsOf("main-hall");
    expect(building.floorCount).toBe(2);
    expect(building.grossAreaSqMm).toBe(
      floors[0]!.grossAreaSqMm + floors[1]!.grossAreaSqMm,
    );
    for (const floor of floors) {
      expect(floor.usableAreaSqMm).toBeGreaterThan(0);
      expect(floor.usableAreaSqMm + floor.reservedAreaSqMm).toBe(
        floor.grossAreaSqMm,
      );
    }
    expect(building.totalHeightMm).toBeGreaterThan(
      building.defaultFloorHeightMm,
    );
  });

  it("keeps each drawing far below the size of one document (1 MiB)", () => {
    for (const plan of [...local, { key: "load-test", define: loadTest }])
      expect(
        JSON.stringify(planRows(compilePlan(plan)!).drawing).length,
        plan.key,
      ).toBeLessThan(200_000);
  });

  it("says when a size leaves nothing to draw", () => {
    const define = ({ building, row, cells, measure }: LayoutApi) => {
      building("B", { width: 10, depth: 10, height: 3 });
      row("A-#", { width: measure("rest", "Rest", 4), depth: 1 }, [
        cells(2),
        3,
      ]);
    };
    expect(compilePlan({ define })).not.toBeNull();
    expect(compilePlan({ define }, { rest: 2 })).toBeNull();
    // Anything else that goes wrong is a mistake in the code, not in a size.
    expect(() =>
      compilePlan({
        define: () => {
          throw new TypeError("bug");
        },
      }),
    ).toThrow("bug");
  });
});
