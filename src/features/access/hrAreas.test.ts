import { describe, expect, it } from "vitest";

import {
  CODE,
  FEATURE_KEYS,
  FEATURE_REGISTRY,
  validateRoleCellSelection,
} from "../../../convex/model/authorization/featureRegistry";
import {
  HR_AREAS,
  hrArea,
  levelOf,
  withExtra,
  withLevel,
  type HrLevel,
} from "./hrAreas";

const OUTSIDE: readonly string[] = [
  CODE.customers.read,
  CODE.accessAdministration.read,
];

describe("HR parts of a role", () => {
  it("lists every HR part of the registry, once", () => {
    expect([...HR_AREAS].sort()).toEqual(
      FEATURE_KEYS.filter(
        (key) => FEATURE_REGISTRY[key].section === "hr",
      ).sort(),
    );
  });

  it.each(HR_AREAS)(
    "stores a savable choice for %s and touches nothing else",
    (key) => {
      const area = hrArea(key);
      for (const from of [...area.levels, undefined])
        for (const to of area.levels) {
          const before =
            from === undefined ? OUTSIDE : withLevel(area, OUTSIDE, from);
          const after = withLevel(area, before, to);
          expect(levelOf(area, new Set(after))).toBe(to);
          expect(after).toEqual(expect.arrayContaining([...OUTSIDE]));
          expect(
            validateRoleCellSelection(
              after.filter((code) => !OUTSIDE.includes(code)),
            ),
          ).toEqual([]);
          if (to === "none")
            expect([...after].sort()).toEqual([...OUTSIDE].sort());
        }
      for (const extra of area.extras) {
        const ticked = withExtra(OUTSIDE, extra, true);
        expect(ticked).toContain(extra.code);
        expect(
          validateRoleCellSelection(
            ticked.filter((code) => !OUTSIDE.includes(code)),
          ),
        ).toEqual([]);
        expect(withExtra(ticked, extra, false)).not.toContain(extra.code);
      }
    },
  );

  it("calls a part of Edit what it is, and keeps its codes until a choice is made", () => {
    const holidays = hrArea("companyHolidays");
    const codes = [CODE.companyHolidays.read, CODE.companyHolidays.create];
    expect(levelOf(holidays, new Set(codes))).toBe("some");
    // The other parts change without it.
    expect(withLevel(hrArea("hrSchedule"), codes, "edit")).toEqual([
      ...codes,
      CODE.hrSchedule.update,
    ]);
    expect(withLevel(holidays, codes, "view")).toEqual([
      CODE.companyHolidays.read,
    ]);
  });

  it("keeps a tick through View and Edit, and drops it at None", () => {
    const pay = hrArea("hrPayroll");
    const approve = pay.extras.find(({ action }) => action === "approve")!;
    const approver = withExtra([], approve, true);
    expect(approver).toEqual([CODE.hrPayroll.read, CODE.hrPayroll.approve]);
    for (const level of ["edit", "view"] satisfies HrLevel[])
      expect(withLevel(pay, approver, level)).toContain(CODE.hrPayroll.approve);
    expect(withLevel(pay, approver, "none")).toEqual([]);
  });
});
