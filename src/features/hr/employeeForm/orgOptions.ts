"use client";

import type { useTranslations } from "next-intl";

import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";

import { orgItems, type MasterRow } from "../HrOrgShared";
import type { EmployeeRecord } from "./employeeDraft";

type OrgOption = Pick<MasterRow, "id" | "name" | "status">;

/**
 * Active branch/department/position/level choices, plus the employee's
 * current (possibly inactive) reference so it stays selected unchanged.
 */
export function useOrgOptions(employee: EmployeeRecord | undefined) {
  const current = (id: string | undefined) =>
    id === undefined ? {} : { currentId: id };
  return {
    branch: orgItems<OrgOption>(
      useQuery(hrRefs.branchOptions, current(employee?.branchId)),
    ),
    department: orgItems<OrgOption>(
      useQuery(hrRefs.departmentOptions, current(employee?.departmentId)),
    ),
    position: orgItems<OrgOption>(
      useQuery(hrRefs.positionOptions, current(employee?.positionId)),
    ),
    level: orgItems<OrgOption>(
      useQuery(hrRefs.levelOptions, current(employee?.levelId)),
    ),
  };
}

export function orgOptions(
  rows: readonly OrgOption[] | undefined,
  value: string,
  currentName: string | undefined,
  none: string | null,
  t: ReturnType<typeof useTranslations<"Hr.employees">>,
) {
  const shown = (rows ?? []).map((row) => ({
    value: row.id,
    label:
      row.status === "ACTIVE"
        ? row.name
        : t("inactiveOption", { name: row.name }),
  }));
  return [
    ...(none === null ? [] : [{ value: "", label: none }]),
    ...(value !== "" && !shown.some((option) => option.value === value)
      ? [{ value, label: currentName ?? t("selectedOption") }]
      : []),
    ...shown,
  ];
}
