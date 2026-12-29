/** Payslip pages with nothing on them: no menu, bar or search offers one. */
import { describe, expect, it } from "vitest";

import { modulePlaces } from "./moduleNavigation";
import { canOpenTarget, visibleDesktopNavigation } from "./navigation";
import { HR_CODES, PAYROLL_CODES, payslipsOff } from "./navigationHr";
import { matchDestinations } from "./search/matchDestinations";

const STAFF = [HR_CODES.self];
const OFFICE = [HR_CODES.self, HR_CODES.peopleRead, HR_CODES.payslips];
const PAYROLL = [...OFFICE, PAYROLL_CODES.read];
const NOTHING = { own: false, files: false };

const withPayslips = (
  held: readonly string[],
  payslips: Parameters<typeof payslipsOff>[1],
) => [...held, ...payslipsOff(held, payslips)];
const places = (granted: readonly string[]) => {
  const items = visibleDesktopNavigation(granted).flatMap(
    (section) => section.items,
  );
  return {
    menu: items.map((item) => item.key),
    bar: modulePlaces("hr", items).map((item) => item.key),
  };
};
const found = (granted: readonly string[], query: string) =>
  matchDestinations(query, granted, (entry) => entry.key).map(
    (match) => match.destination.key,
  );

describe("a payslip page with nothing on it", () => {
  it("is not offered to staff until they have a payslip", () => {
    const none = withPayslips(STAFF, NOTHING);
    expect(places(none).menu).not.toContain("hr.payslips");
    expect(places(none).bar).toEqual([
      "hr.today",
      "hr.requests",
      "hr.announcements",
      "hr.profile",
    ]);
    expect(found(none, "สลิปเงินเดือน")).toEqual([]);
    const some = withPayslips(STAFF, { own: true, files: false });
    expect(places(some).menu).toContain("hr.payslips");
    expect(places(some).bar).toContain("hr.payslips");
  });

  it("is not offered to HR while no file can be brought in", () => {
    const none = withPayslips(OFFICE, NOTHING);
    expect(places(none).menu).not.toContain("hr.payroll");
    expect(places(none).bar).not.toContain("hr.payroll");
    expect(canOpenTarget({ key: "hr.payslipImport" }, none)).toBe(false);
    const some = withPayslips(OFFICE, { own: false, files: true });
    expect(places(some).bar).toContain("hr.payroll");
    expect(canOpenTarget({ key: "hr.payslipImport" }, some)).toBe(true);
  });

  it("leaves Payroll to whoever reads pay, and hides nothing while unknown", () => {
    const none = withPayslips(PAYROLL, NOTHING);
    expect(places(none).menu).toContain("hr.payroll");
    expect(canOpenTarget({ key: "hr.payslipImport" }, none)).toBe(false);
    expect(withPayslips(OFFICE, undefined)).toEqual(OFFICE);
  });
});
