"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/ui/SectionCard";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";

import type { EmployeeRecord } from "./EmployeeForm";
import { formatBusinessDate, workDaysLabel } from "./format";
import { Facts, PlanText } from "./HrShared";

/**
 * An employee's work details for somebody who may read people but not change
 * them. It asks the server for nothing: the record is already loaded.
 */
export function EmployeeSummary({
  employee,
  onDone,
}: {
  readonly employee: EmployeeRecord;
  readonly onDone: () => void;
}) {
  const t = useTranslations("Hr.employees");
  const locale = useLocale();
  const date = (value: string | undefined) =>
    value === undefined ? undefined : formatBusinessDate(value, locale);
  const facts: readonly (readonly [string, ReactNode])[] = [
    ["code", employee.code],
    ["department", employee.departmentName],
    ["position", employee.positionName],
    ["level", employee.levelName],
    ["branch", employee.branchName],
    ["supervisor", employee.supervisorName],
    [
      "employmentType",
      employee.employmentType &&
        t(`employmentTypeValue.${employee.employmentType}`),
    ],
    ["employmentStart", date(employee.employmentStartDate)],
    ["employmentEnd", date(employee.employmentEndDate)],
    [
      "schedule",
      employee.schedule ? (
        <>
          {workDaysLabel(employee.schedule.workDays, locale, t("everyDay"))}
          {" · "}
          <PlanText plan={{ kind: "SCHEDULED", ...employee.schedule }} />
        </>
      ) : (
        t("noSchedule")
      ),
    ],
  ];
  return (
    <SectionCard
      id={FOCUS_TARGET_IDS.details}
      title={employee.displayName}
      data-testid="hr-employee-summary"
    >
      <div id={FOCUS_TARGET_IDS.schedule}>
        <Facts
          items={facts.flatMap(([key, value]) =>
            value ? [{ label: t(key), value }] : [],
          )}
        />
      </div>
      <Button type="button" variant="outline" onClick={onDone}>
        {t("backToList")}
      </Button>
    </SectionCard>
  );
}
