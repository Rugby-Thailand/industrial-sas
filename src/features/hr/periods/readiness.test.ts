import { describe, expect, it } from "vitest";

import { fixHref, joinReadiness, readinessOf } from "./readiness";

const row = (
  employeeId: string,
  businessDate: string,
  status = "READY",
  issue?: string,
) => ({
  employeeId,
  employeeCode: employeeId,
  employeeName: `Name ${employeeId}`,
  businessDate,
  status,
  issue,
});

describe("people finished", () => {
  it("counts people and not days, with the first day to look at", () => {
    const count = readinessOf(
      [
        row("e1", "2026-11-02"),
        row("e1", "2026-11-03"),
        row("e2", "2026-11-02"),
        row("e2", "2026-11-03", "EXCEPTION", "MISSING_END"),
        row("e2", "2026-11-04", "EXCEPTION", "MISSING_RECORD"),
      ],
      true,
    );
    expect(count.total).toBe(2);
    expect(count.left).toEqual([
      {
        employeeId: "e2",
        name: "Name e2",
        date: "2026-11-03",
        status: "EXCEPTION",
        issue: "MISSING_END",
        more: 1,
      },
    ]);
  });

  it("does not count days that have not come while the month runs", () => {
    const rows = [
      row("e1", "2026-12-26", "IN_PROGRESS"),
      row("e1", "2026-12-27", "UPCOMING"),
      row("e2", "2026-12-20", "EXCEPTION", "MISSING_END"),
      row("e2", "2026-12-27", "UPCOMING"),
    ];
    expect(readinessOf(rows, false).left).toMatchObject([
      { employeeId: "e2", more: 0 },
    ]);
  });

  it("holds a running shift back once the month has ended, decisions first", () => {
    const { left } = readinessOf(
      [
        row("e1", "2026-11-30", "IN_PROGRESS"),
        row("e2", "2026-11-29", "IN_PROGRESS"),
        row("e2", "2026-11-30", "EXCEPTION", "PENDING_CORRECTION"),
      ],
      true,
    );
    expect(left).toMatchObject([
      { employeeId: "e1", status: "IN_PROGRESS", date: "2026-11-30" },
      { employeeId: "e2", issue: "PENDING_CORRECTION", date: "2026-11-30" },
    ]);
  });

  it("adds the pages of a large workplace together", () => {
    const page = (id: string, status: string) =>
      readinessOf([row(id, "2026-11-02", status)], true);
    const all = joinReadiness(page("e1", "READY"), page("e2", "EXCEPTION"));
    expect(all.total).toBe(2);
    expect(all.left).toHaveLength(1);
  });
});

describe("where a day is put right", () => {
  const all = { review: true, people: true };
  const person = {
    employeeId: "e2",
    date: "2026-11-03",
    status: "EXCEPTION",
    issue: "MISSING_END",
  };

  it("is Review, opened on that person and day", () => {
    expect(fixHref(person, all)).toBe("/hr/review?employee=e2&date=2026-11-03");
  });

  it("is the person when attendance lies outside their employment", () => {
    expect(fixHref({ ...person, issue: "OUTSIDE_EMPLOYMENT" }, all)).toBe(
      "/hr/employees?employee=e2&mode=edit&focus=details",
    );
  });

  it("is nowhere for a running shift or without the permission", () => {
    expect(
      fixHref({ ...person, status: "IN_PROGRESS", issue: undefined }, all),
    ).toBeNull();
    expect(fixHref(person, { review: false, people: true })).toBeNull();
    expect(
      fixHref(
        { ...person, issue: "OUTSIDE_EMPLOYMENT" },
        { review: true, people: false },
      ),
    ).toBeNull();
  });
});
