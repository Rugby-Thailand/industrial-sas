import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import en from "../../messages/en.json";
import th from "../../messages/th.json";
import {
  HOME_ELIGIBILITY_PERMISSIONS,
  QUICK_MENU_KEYS,
} from "../../convex/model/home/quickMenu";
import { DESKTOP_NAVIGATION } from "./navigation";
import {
  menuCapabilities,
  ROUTE_CAPABILITIES,
  searchCapabilities,
  shortcutCapabilities,
} from "./routeCapabilities";

const ROOT = join(import.meta.dirname, "../..");
const contract = JSON.parse(
  readFileSync(join(ROOT, "docs/contracts/back-navigation.json"), "utf8"),
) as { routes: { file: string; policy: string }[] };
const routePolicy = (href: string) => {
  const path = href.split("?")[0]!;
  const file = `src/app/[locale]/(desktop)${path}/page.tsx`;
  return {
    file,
    exists: existsSync(join(ROOT, file)),
    policy: contract.routes.find((route) => route.file === file)?.policy,
  };
};
const byKey = new Map(ROUTE_CAPABILITIES.map((entry) => [entry.key, entry]));

describe("route capability manifest parity", () => {
  it("labels every destination in both catalogs", () => {
    const missing = ROUTE_CAPABILITIES.flatMap((entry) =>
      [en, th]
        .filter(
          (messages) =>
            !(
              entry.labelKey in (messages.Navigation as Record<string, string>)
            ),
        )
        .map(() => entry.key),
    );
    expect(missing).toEqual([]);
  });

  it("matches the sidebar's grouped menu, order and permissions", () => {
    for (const section of DESKTOP_NAVIGATION) {
      const area = {
        sectionPlanner: "planner",
        sectionHr: "hr",
        sectionAdmin: "admin",
      }[section.labelKey] as "planner" | "hr" | "admin";
      expect(section.items.map((item) => item.href)).toEqual(
        menuCapabilities(area).map((entry) => entry.href),
      );
      for (const item of section.items) {
        const entry = menuCapabilities(area).find((e) => e.href === item.href)!;
        expect(item.permissionCodes).toEqual(entry.permissions);
      }
    }
  });

  it("matches the Home shortcut catalog: keys, sidebar order and permissions", () => {
    expect(shortcutCapabilities().map((entry) => entry.key)).toEqual([
      ...QUICK_MENU_KEYS,
    ]);
    // "Every sidebar menu destination" is pinnable, and only those.
    expect(
      ROUTE_CAPABILITIES.filter(
        (entry) => entry.display.menu !== entry.shortcut.pinnable,
      ).map((entry) => entry.key),
    ).toEqual([]);
    const drift = shortcutCapabilities().filter(
      (entry) =>
        entry.shortcut.pinnable &&
        [...entry.shortcut.permissions].sort().join() !==
          [...entry.permissions].sort().join(),
    );
    expect(drift.map((entry) => entry.key)).toEqual([]);
    // Each pinnable destination is reachable from a Home-eligible grant.
    for (const entry of shortcutCapabilities())
      expect(
        entry.permissions.some((code) =>
          HOME_ELIGIBILITY_PERMISSIONS.includes(code),
        ),
      ).toBe(true);
  });

  it("gives every menu page a reviewed hub policy and every child a safe parent", () => {
    const pages = ROUTE_CAPABILITIES.filter(
      (entry) => entry.display.menu && !entry.href.includes("?"),
    );
    const policies = pages
      .map((entry) => ({ key: entry.key, ...routePolicy(entry.href) }))
      .filter((route) => route.exists);
    expect(
      policies.filter((route) => !["hub", "parent"].includes(route.policy!)),
    ).toEqual([]);
    // Known gap: these menu pages own a reviewed header parent in the Back
    // inventory that the registry does not record (it has no `parent`). A
    // manifest switch must carry these explicitly; a new one fails here.
    expect(
      policies
        .filter((route) => route.policy === "parent")
        .map((route) => route.key),
    ).toEqual([
      "planner.jobScan",
      "planner.jobScanRecords",
      "hr.leaveReview",
      "hr.announcementsManage",
      "hr.payslipImport",
    ]);
    for (const entry of ROUTE_CAPABILITIES) {
      if (entry.parent === undefined) continue;
      const parent = byKey.get(entry.parent);
      expect(parent, entry.key).toBeDefined();
      expect(parent!.parent, `${entry.key} parent is a hub`).toBeUndefined();
      expect(parent!.module).toBe(entry.module);
    }
  });

  it("keeps hidden entries out of the menu and legacy aliases unambiguous", () => {
    const menuHrefs = new Set(
      DESKTOP_NAVIGATION.flatMap((section) => section.items.map((i) => i.href)),
    );
    for (const entry of ROUTE_CAPABILITIES.filter((e) => !e.display.menu))
      expect(
        entry.kind === "PAGE" ? menuHrefs.has(entry.href) : false,
        entry.key,
      ).toBe(false);
    const owners = new Map<string, string[]>();
    for (const entry of searchCapabilities())
      for (const alias of entry.search.aliases)
        owners.set(alias.toLowerCase(), [
          ...(owners.get(alias.toLowerCase()) ?? []),
          entry.key,
        ]);
    expect([...owners].filter(([, keys]) => keys.length > 1)).toEqual([]);
  });
});
