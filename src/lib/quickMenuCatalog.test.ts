import { describe, expect, it } from "vitest";

import { quickMenuTile } from "@/lib/quickMenuCatalog";
import {
  QUICK_MENU_CATALOG,
  QUICK_MENU_KEYS,
  sameClerkScope,
} from "../../convex/model/home/quickMenu";

describe("shared quick-menu catalog and identity scope helpers", () => {
  it("resolves every quick-menu key to a tile with href, labelKey, icon, and declared badge", () => {
    for (const key of QUICK_MENU_KEYS) {
      const entry = QUICK_MENU_CATALOG.find((item) => item.key === key);
      const tile = quickMenuTile(key);
      expect(tile.href.startsWith("/")).toBe(true);
      expect(tile.labelKey.length).toBeGreaterThan(0);
      expect(tile.Icon).toBeDefined();
      expect(tile.badge).toBe(entry?.badge);
    }

    expect(quickMenuTile("purchasing.newRequest").href).toBe(
      "/purchasing/requests/new",
    );
    expect(quickMenuTile("purchasing.orders").href).toBe(
      "/purchasing?view=orders",
    );
    expect(quickMenuTile("hr.notifications").badge).toBe("AGGREGATE");
  });

  it("matches Clerk organization and user scopes strictly", () => {
    expect(
      sameClerkScope(
        { clerkOrgId: "org-a", clerkUserId: "user-1" },
        { clerkOrgId: "org-a", clerkUserId: "user-1" },
      ),
    ).toBe(true);
    expect(
      sameClerkScope(
        { clerkOrgId: "org-a", clerkUserId: "user-1" },
        { clerkOrgId: "org-b", clerkUserId: "user-1" },
      ),
    ).toBe(false);
    expect(
      sameClerkScope(
        { clerkOrgId: "org-a", clerkUserId: "user-1" },
        { clerkOrgId: "org-a", clerkUserId: "user-2" },
      ),
    ).toBe(false);
  });
});
