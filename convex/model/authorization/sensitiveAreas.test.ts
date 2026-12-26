import { describe, expect, it } from "vitest";

import { DEFAULT_ROLES } from "../../lib/permissions";
import { CODE, SENSITIVE_PERMISSION_CODES } from "./featureRegistry";
import { AREA_RULES, newlyOpened, reachOf } from "./sensitiveAreas";

const reach = (codes: Iterable<string>) => Object.fromEntries(reachOf(codes));

describe("what the Access page answers for", () => {
  it("counts every payroll code and payslip files as seeing salaries", () => {
    for (const code of Object.values(CODE.hrPayroll))
      expect(reach([code])).toMatchObject({ salaries: "all" });
    expect(reach([CODE.hrPayslipFiles.update])).toEqual({
      salaries: "payslipFiles",
    });
  });

  it("covers every HR or access code that needs a second administrator", () => {
    const covered = new Set(
      Object.values(AREA_RULES).flatMap(({ codes }) => codes),
    );
    for (const code of SENSITIVE_PERMISSION_CODES)
      // Permanent Delete is about losing data, not about seeing it.
      expect(covered.has(code) || code.endsWith(".delete")).toBe(true);
  });

  it("says what each built-in role opens", () => {
    expect(
      Object.fromEntries(
        DEFAULT_ROLES.map(({ key, permissionCodes }) => [
          key,
          reach(permissionCodes),
        ]),
      ),
    ).toEqual({
      ORG_ADMIN: {
        salaries: "payslipFiles",
        private: "all",
        warnings: "all",
        access: "all",
      },
      WAREHOUSE_MANAGER: {},
      HR_EMPLOYEE: {},
      HR_SUPERVISOR: {},
      HR_OFFICER: { private: "all" },
      HR_ADMIN: { salaries: "payslipFiles", private: "all", warnings: "all" },
      PAYROLL_OFFICER: { salaries: "all", private: "all" },
      PAYROLL_APPROVER: { salaries: "all" },
      SUPERVISOR: {},
    });
  });

  it("names only what a change adds, a part before the whole", () => {
    const files = [CODE.hrPayslipFiles.update];
    const pay = [...files, CODE.hrPayroll.read];
    expect(newlyOpened([], files)).toEqual(["payslipFiles"]);
    expect(newlyOpened(files, pay)).toEqual(["salaries"]);
    expect(newlyOpened(pay, files)).toEqual([]);
    expect(newlyOpened(pay, [...pay, CODE.hrPayroll.approve])).toEqual([]);
    expect(newlyOpened([], [CODE.hrPayroll.recordPayment])).toEqual([
      "salaries",
      "bankFile",
    ]);
  });
});
