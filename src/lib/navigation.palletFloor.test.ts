import { describe, expect, it } from "vitest";

import { activeNavigationItem, DESKTOP_NAVIGATION, ROUTES } from "./navigation";

describe("the pages of the pallet floor", () => {
  const items = DESKTOP_NAVIGATION.flatMap((section) => section.items);
  for (const path of [
    ROUTES.palletStore,
    ROUTES.palletMachine,
    ROUTES.palletEvening,
    ROUTES.palletArrival,
    ROUTES.palletPacking,
    ROUTES.palletLoading,
    ROUTES.palletFetch,
    ROUTES.palletJobs,
    ROUTES.palletPlan,
    ROUTES.palletSheets,
    ROUTES.palletPrintStation,
    ROUTES.palletSettings,
    ROUTES.palletStepSettings,
  ])
    it(`marks Pallet floor on ${path}`, () => {
      expect(activeNavigationItem(path, items)?.href).toBe(ROUTES.palletFloor);
    });

  it("leaves the map itself to Storage map", () => {
    expect(activeNavigationItem(ROUTES.storageMap, items)?.href).toBe(
      ROUTES.storageMap,
    );
  });
});
