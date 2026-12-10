import type { Page } from "@playwright/test";

import { HR_TEST_IDENTITY } from "../../../scripts/lib/hr-e2e-env.mjs";
import { test, expect, convexAs, authCheckpoint } from "./fixtures";
import { localRun } from "./setup";

/*
 * E3.1 / E7.4: Home quick-menu tiles, their unread badges and the sidebar
 * list only features the member can Read, and the Access page follows
 * access.roles.read. The real backend decides availability; the browser
 * must never show more than it allows.
 */

type RoleKey = "ORG_ADMIN" | "HR_ADMIN" | "HR_SUPERVISOR" | "HR_EMPLOYEE";
const ADMIN_GRANTS: RoleKey[] = ["ORG_ADMIN", "HR_ADMIN", "HR_EMPLOYEE"];

const setRoles = (roleKeys: RoleKey[]) =>
  localRun("staging/hrDemo:setLocalTestRoles", {
    clerkUserId: HR_TEST_IDENTITY.userId,
    clerkOrganizationId: HR_TEST_IDENTITY.organizationId,
    roleKeys,
    confirmation: "LOCAL_HR_FIXTURES_V1",
  }) as { previous: RoleKey[] };

/** Lowers only the local test identity's grants, then restores them. */
async function asLocalRoles(roleKeys: RoleKey[], body: () => Promise<void>) {
  const { previous } = setRoles(roleKeys);
  try {
    expect([...previous].sort()).toEqual([...ADMIN_GRANTS].sort());
    await body();
  } finally {
    const restored = setRoles(previous);
    expect([...restored.previous].sort()).toEqual([...roleKeys].sort());
  }
}

async function availableKeys(page: Page): Promise<string[]> {
  const current = (await (
    await convexAs(page)
  ).query("workspace/quickMenus:current")) as {
    ok: boolean;
    value: { availableKeys: string[] };
  };
  expect(current.ok).toBe(true);
  return current.value.availableKeys;
}

/** Hrefs of the rendered Home tiles, and of the tiles carrying a badge. */
async function homeTiles(page: Page) {
  await page.goto("/en/dashboard");
  const menu = page.locator('section[aria-labelledby="quick-menu-heading"]');
  await expect(
    menu.getByRole("heading", { name: "Quick menu", exact: true }),
  ).toBeVisible();
  await expect(menu.getByRole("status")).toHaveCount(0);
  const hrefs = (selector: string) =>
    menu
      .locator(selector)
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  return {
    tiles: await hrefs("ul a[href]"),
    badged: await hrefs("ul a[data-unread]"),
  };
}

async function primaryNavigation(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
  return page.getByRole("navigation", { name: "Primary navigation" });
}

/** Features an HR employee holds no Read on, by key prefix and path. */
const UNREADABLE = [
  { key: "admin.access", path: "/access", label: "Access" },
  { key: "admin.aiUsage", path: "/ai-usage", label: "AI usage" },
  {
    key: "planner.customers",
    path: "/master-data/customers",
    label: "Customers",
  },
  {
    key: "planner.storageLayouts",
    path: "/master-data/storage-layouts",
    label: "Buildings",
  },
  {
    key: "planner.jobScanRecords",
    path: "/finished-goods/scan/records",
    label: "Scanned records",
  },
] as const;

test("home quick menu, badges and sidebar list nothing the HR employee cannot Read", async ({
  page,
}) => {
  await asLocalRoles(["HR_EMPLOYEE"], async () => {
    await authCheckpoint(page, "after-local-role-change");
    const keys = await availableKeys(page);
    for (const { key } of UNREADABLE) expect(keys).not.toContain(key);
    expect(keys.some((key) => key.startsWith("planner."))).toBe(false);
    expect(keys).toContain("hr.today");

    const { tiles, badged } = await homeTiles(page);
    for (const href of tiles) {
      expect(href).toMatch(/^\/en\/hr\//);
      for (const { path } of UNREADABLE)
        expect(href?.startsWith(`/en${path}`)).toBe(false);
    }
    // A badge only ever sits on a tile the member may open.
    for (const href of badged) expect(tiles).toContain(href);

    const nav = await primaryNavigation(page);
    for (const { label } of UNREADABLE)
      await expect(
        nav.getByRole("link", { name: label, exact: true }),
      ).toHaveCount(0);
    await expect(
      nav.getByRole("list", { name: "Administration", exact: true }),
    ).toHaveCount(0);

    // A direct link gets the same answer as the hidden menu entry.
    await page.goto("/en/access");
    await expect(page.getByTestId("access-screen-denied")).toBeVisible();
  });
});

test("home quick menu and the Admin section offer Access to a member with access.roles.read", async ({
  page,
}) => {
  // The seeded Org admin holds access.roles.read once the Access backfill
  // (ORG_ADMIN_BACKFILL) has run for the local organization.
  const keys = await availableKeys(page);
  expect(keys, "Org admin should hold access.roles.read").toContain(
    "admin.access",
  );

  const { tiles, badged } = await homeTiles(page);
  for (const href of badged) expect(tiles).toContain(href);

  await page.goto("/en/hr/today");
  await page.getByRole("heading", { name: "My day", exact: true }).waitFor();
  const nav = await primaryNavigation(page);
  const admin = nav.getByRole("list", { name: "Administration", exact: true });
  await admin.getByRole("link", { name: "Access", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/access$/);
  await expect(page.getByTestId("access-screen-denied")).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Roles", exact: true }),
  ).toBeVisible();
});
