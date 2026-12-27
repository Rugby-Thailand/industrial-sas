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
  ])
    it(`marks Pallet floor on ${path}`, () => {
      expect(activeNavigationItem(path, items)?.href).toBe(ROUTES.palletFloor);
    });
});
