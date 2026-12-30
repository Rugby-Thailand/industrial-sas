import { describe, expect, it } from "vitest";

import { activeNavigationItem, DESKTOP_NAVIGATION, ROUTES } from "./navigation";

describe("the pages about pallets", () => {
  const items = DESKTOP_NAVIGATION.flatMap((section) => section.items);
  for (const path of [
    ROUTES.palletStore,
    ROUTES.palletMachine,
    ROUTES.palletPacking,
    ROUTES.palletLoading,
    ROUTES.palletFetch,
    ROUTES.palletSheets,
    ROUTES.palletPrintStation,
  ])
    it(`marks Pallets on ${path}`, () => {
      expect(activeNavigationItem(path, items)?.href).toBe(ROUTES.palletFloor);
    });

  for (const path of [
    ROUTES.palletJobs,
    ROUTES.palletJobImport,
    ROUTES.palletPlan,
    ROUTES.palletEvening,
    ROUTES.palletArrival,
    ROUTES.palletSettings,
    ROUTES.palletStepSettings,
  ])
    it(`marks Pallet jobs on ${path}`, () => {
      expect(activeNavigationItem(path, items)?.href).toBe(ROUTES.palletJobs);
    });

  it("leaves the map itself to Storage map", () => {
    expect(activeNavigationItem(ROUTES.storageMap, items)?.href).toBe(
      ROUTES.storageMap,
    );
  });
});
