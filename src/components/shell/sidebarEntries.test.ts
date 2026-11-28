import { Boxes, Building2, UserRound } from "lucide-react";
import { describe, expect, it } from "vitest";

import {
  DESKTOP_NAVIGATION,
  HR_CODES,
  ROUTES,
  type NavigationItem,
} from "@/lib/navigation";

import {
  groupSidebarItems,
  navigationLabelKey,
  sidebarActiveHref,
  SIDEBAR_FOLDED,
  SIDEBAR_GROUPED_HREFS,
} from "./sidebarEntries";

const item = (href: string, labelKey = href): NavigationItem => ({
  href,
  labelKey,
  permissionCodes: [],
});

describe("sidebar entries", () => {
  it("keeps ungrouped destinations in order and places a submenu at its first permitted member", () => {
    const entries = groupSidebarItems([
      item(ROUTES.storageLayouts),
      item(ROUTES.hrHolidays),
      item(ROUTES.hrApprovals),
      item(ROUTES.hrTime),
      item(ROUTES.aiUsage),
    ]);
    expect(
      entries.map((entry) =>
        entry.kind === "link" ? entry.item.href : entry.labelKey,
      ),
    ).toEqual([ROUTES.storageLayouts, "hrMyWork", "hrManage", ROUTES.aiUsage]);
  });

  it("lists only the permitted members, in the submenu's own order", () => {
    const [mine] = groupSidebarItems([
      item(ROUTES.hrHolidays),
      item(ROUTES.hrLeave),
      item(ROUTES.hrToday),
    ]);
    expect(mine).toMatchObject({ kind: "submenu", Icon: UserRound });
    expect(
      mine?.kind === "submenu" ? mine.items.map((entry) => entry.href) : [],
    ).toEqual([ROUTES.hrToday, ROUTES.hrLeave, ROUTES.hrHolidays]);
  });

  const hrSection = (codes: readonly string[]) =>
    DESKTOP_NAVIGATION.flatMap((section) => section.items).filter(
      (entry) =>
        entry.href.startsWith("/hr") &&
        entry.permissionCodes.every((code) => codes.includes(code)),
    );

  it("shows an employee with self-service only a single My work group", () => {
    const entries = groupSidebarItems(hrSection([HR_CODES.self]));
    expect(
      entries.map((entry) =>
        entry.kind === "submenu" ? entry.labelKey : entry.item.href,
      ),
    ).toEqual(["hrMyWork"]);
  });

  it("shows an HR admin My work and Manage team", () => {
    const entries = groupSidebarItems(hrSection(Object.values(HR_CODES)));
    expect(
      entries.map((entry) =>
        entry.kind === "submenu" ? entry.labelKey : entry.item.href,
      ),
    ).toEqual(["hrMyWork", "hrManage"]);
    const [mine, manage] = entries;
    expect(
      manage?.kind === "submenu" ? manage.items.map((row) => row.href) : [],
    ).toEqual([
      ROUTES.hrApprovals,
      ROUTES.hrEmployees,
      ROUTES.hrPeriods,
      ROUTES.hrAnnouncementsManage,
      ROUTES.hrPayslipImport,
      ROUTES.hrSettings,
    ]);
    expect(mine?.kind === "submenu" ? mine.items.length : 0).toBe(9);
  });

  it("puts every People menu destination in exactly one group, or folds it into Approvals", () => {
    const menu = DESKTOP_NAVIGATION.flatMap((section) => section.items)
      .map((entry) => entry.href)
      .filter((href) => href.startsWith("/hr"));
    for (const href of menu)
      expect(
        SIDEBAR_GROUPED_HREFS.filter((grouped) => grouped === href).length +
          (SIDEBAR_FOLDED[href] === undefined ? 0 : 1),
      ).toBe(1);
    expect(SIDEBAR_FOLDED).toEqual({
      [ROUTES.hrReview]: ROUTES.hrApprovals,
      [ROUTES.hrLeaveReview]: ROUTES.hrApprovals,
    });
    expect(new Set(SIDEBAR_GROUPED_HREFS).size).toBe(
      SIDEBAR_GROUPED_HREFS.length,
    );
  });

  it("never invents a submenu without a permitted member", () => {
    expect(groupSidebarItems([item(ROUTES.storageLayouts)])).toEqual([
      { kind: "link", item: item(ROUTES.storageLayouts), Icon: Building2 },
    ]);
    expect(groupSidebarItems([])).toEqual([]);
  });

  it("renames nested labels only inside a submenu", () => {
    const review = item(ROUTES.hrReview, "hrReview");
    expect(navigationLabelKey(review, true)).toBe("hrReviewAttendance");
    expect(navigationLabelKey(review, false)).toBe("hrReview");
    const leave = item(ROUTES.hrLeave, "hrLeave");
    expect(navigationLabelKey(leave, true)).toBe("hrLeave");
  });

  it("gives every row a member with every grant sees its own icon", () => {
    const rows = DESKTOP_NAVIGATION.flatMap((section) =>
      groupSidebarItems(section.items),
    );
    const icons = rows.map((entry) => entry.Icon);
    // On the icon rail the icon is all that tells two rows apart.
    expect(new Set(icons).size).toBe(icons.length);
    expect(rows.length).toBeGreaterThanOrEqual(8);
  });

  it("falls back to a generic icon for unmapped destinations", () => {
    expect(groupSidebarItems([item("/not-a-route")])).toEqual([
      { kind: "link", item: item("/not-a-route"), Icon: Boxes },
    ]);
  });

  it("shows the review queues through Approvals, and on their own only without it", () => {
    const folded = groupSidebarItems([
      item(ROUTES.hrApprovals),
      item(ROUTES.hrReview),
      item(ROUTES.hrLeaveReview),
    ]);
    expect(
      folded.flatMap((entry) =>
        entry.kind === "submenu" ? entry.items.map((row) => row.href) : [],
      ),
    ).toEqual([ROUTES.hrApprovals]);
    const items = [item(ROUTES.hrApprovals), item(ROUTES.hrReview)];
    expect(sidebarActiveHref(ROUTES.hrReview, items)).toBe(ROUTES.hrApprovals);
    expect(sidebarActiveHref(ROUTES.hrReview, [item(ROUTES.hrReview)])).toBe(
      ROUTES.hrReview,
    );
    expect(sidebarActiveHref(undefined, items)).toBeUndefined();
  });
});
