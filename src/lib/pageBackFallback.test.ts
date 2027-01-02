import { describe, expect, it } from "vitest";
import {
  moduleBackFallback,
  resolvePageBackFallback,
} from "./pageBackFallback";

describe("audited module parent destinations", () => {
  it.each([
    "/hr/today",
    "/hr/profile",
    "/hr/settings",
    "/hr/employees",
    "/hr/team?group=FIX&site=site-a",
    "/hr/periods",
    "/hr/requests",
    "/finished-goods",
    "/storage-map",
    "/master-data/storage-layouts/locations",
  ])("has no synthetic parent for hub %s", (href) => {
    expect(moduleBackFallback(href)).toBeNull();
  });
  it.each([
    ["/th/sales/quotations/quotation-a", "/sales/quotations"],
    ["/en/sales/quotations/new", "/sales/quotations"],
    ["/th/sales/orders/order-a", "/sales/orders"],
    ["/en/sales/orders/new", "/sales/orders"],
    ["/th/hr/requests/request-a?focus=decision", "/hr/requests?view=sent"],
    ["/th/hr/leave/request-a", "/hr/requests?view=sent"],
    ["/en/hr/leave/review/request-a", "/hr/approvals"],
    ["/th/hr/review?employee=employee-a&date=2026-10-13", "/hr/team"],
    ["/th/hr/review?employee=employee-a&date=invalid", "/hr/team"],
    ["/en/hr/periods/period-a?version=2", "/hr/periods"],
    ["/th/hr/time/2026-10-13", "/hr/time"],
    ["/th/hr/time?month=2026-09", "/hr/profile"],
    ["/en/hr/holidays", "/hr/profile"],
    ["/th/hr/profile?view=details", "/hr/profile"],
    ["/en/hr/profile?view=documents", "/hr/profile"],
    ["/th/hr/profile?view=letters", "/hr/profile"],
    ["/th/hr/profile?view=letters&letter=a", "/hr/profile?view=letters"],
    ["/th/hr/settings?section=late", "/hr/settings"],
    ["/th/hr/settings?section=rest", "/hr/settings"],
    ["/en/hr/settings?section=policy", "/hr/settings?section=rest"],
    ["/en/hr/settings?section=leave", "/hr/settings?section=rest"],
    ["/th/hr/settings?section=leave-used", "/hr/settings?section=leave"],
    [
      "/en/finished-goods/products/product-a/packing",
      "/finished-goods/products/product-a",
    ],
    ["/th/master-data/customers/line", "/master-data/customers"],
    [
      "/en/master-data/customers/line?customerId=customer-a&chat=chat-a",
      "/master-data/customers/line?customerId=customer-a",
    ],
    ["/en/master-data/customers/line/settings", "/master-data/customers/line"],
    ["/th/hr/employees/employee-a?tab=private#top", "/hr/employees"],
    ["/th/purchasing/requests/new", "/purchasing"],
    ["/en/purchasing/requests/pr-1?tab=lines#top", "/purchasing"],
    ["/th/purchasing/orders/po-1?revision=2#copy", "/purchasing"],
    ["/en/purchasing/settings?section=release#rules", "/purchasing"],
    ["/th/storage-map/jobs?job=job-1", "/storage-map"],
  ])("keeps %s within its module", (href, parent) => {
    expect(moduleBackFallback(href)).toBe(parent);
    expect(resolvePageBackFallback(href, parent)).toBe(parent);
  });
  it("returns a directly linked new-employee form to its filtered list, preserving hash and locale context", () => {
    const current = "/th/hr/employees?status=active&mode=new#staff";
    expect(moduleBackFallback(current)).toBe(
      "/hr/employees?status=active#staff",
    );
    expect(resolvePageBackFallback(current, moduleBackFallback(current))).toBe(
      "/hr/employees?status=active#staff",
    );
    expect(resolvePageBackFallback(current, "/hr/employees")).toBeNull();
  });
  it("returns a settings page to its list without the page's own state", () => {
    const current =
      "/th/hr/settings?section=holidays&hyear=2026&from=search#hr-settings-holidays";
    const parent = "/hr/settings?from=search&section=rest#hr-settings-holidays";
    expect(moduleBackFallback(current)).toBe(parent);
    expect(resolvePageBackFallback(current, parent)).toBe(parent);
    expect(resolvePageBackFallback(current, "/hr/settings")).toBeNull();
  });
  it("returns an older link to one day to the month it is in", () => {
    const current =
      "/en/hr/review?employee=employee-a&date=2026-10-13&tab=certified&focus=decision&site=site-a#queue";
    expect(moduleBackFallback(current)).toBe(
      "/hr/team?site=site-a&view=month#queue",
    );
  });
  it.each([
    "view=month&show=late&department=d1&from=2026-09-26&to=2026-10-25&q=som",
    "view=days&tab=certified&q=som",
  ])(
    "returns the month of a team to today, for the same site (%s)",
    (query) => {
      const current = `/en/hr/team?${query}&site=site-a`;
      expect(moduleBackFallback(current)).toBe("/hr/team?site=site-a");
      expect(resolvePageBackFallback(current, "/hr/team?site=site-a")).toBe(
        "/hr/team?site=site-a",
      );
    },
  );
  it.each([
    "https://example.com/hr/requests",
    "//example.com/hr/requests",
    "/finished-goods",
    "/",
    "/hr/../finished-goods",
    "/hr/requests\\other",
    "/hr//requests",
    "/hr/requests\n",
    "/hr/%ZZ",
    "/hr/%5c/requests",
  ])("rejects unsafe parent %s", (parent) => {
    expect(
      resolvePageBackFallback("/th/hr/requests/request-a", parent),
    ).toBeNull();
  });
  it.each([
    "/hr/profile",
    "/en/hr/profile",
    "/hr/profile?new=true",
    "/hr/profile#top",
  ])("rejects self-loop %s instead of fabricating a prior view", (parent) => {
    expect(
      resolvePageBackFallback("/th/hr/profile?section=details#section", parent),
    ).toBeNull();
  });
  it("accepts equivalent query encoding when the new-employee form returns to its own list", () => {
    const current =
      "/th/hr/employees?status=active&search=two%20words&mode=new#staff";
    expect(
      resolvePageBackFallback(
        current,
        "/hr/employees?search=two%20words&status=active#staff",
      ),
    ).toBe("/hr/employees?search=two%20words&status=active#staff");
  });
});

it("gives the Purchasing hub no synthetic parent and refuses cross-module parents", () => {
  expect(moduleBackFallback("/en/purchasing?view=approvals")).toBeNull();
  expect(resolvePageBackFallback("/en/purchasing", "/purchasing")).toBeNull();
  expect(
    resolvePageBackFallback("/en/purchasing/requests/pr-1", "/hr/today"),
  ).toBeNull();
  expect(
    resolvePageBackFallback("/en/purchasing/orders/po-1", "/hr/today"),
  ).toBeNull();
});
