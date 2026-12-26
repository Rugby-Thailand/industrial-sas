"use client";

import {
  Briefcase,
  CalendarCheck,
  CalendarDays,
  CalendarX,
  Hash,
  MapPin,
  Network,
  Sun,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { DescriptionList } from "@/components/ui/DescriptionList";
import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";

import { formatBusinessDate, workDaysLabel } from "../format";
import { PlanText } from "../HrShared";

type Employee = Extract<
  RefValue<typeof hrRefs.profile>,
  { readonly linked: true }
>["employee"];

/** My job as HR keeps it: what each thing is, and what it says. */
export function JobDetails({ employee }: { readonly employee: Employee }) {
  const t = useTranslations("Hr.profile");
  const locale = useLocale();
  const { position, department, schedule, site } = employee;
  const named = (row: NonNullable<Employee["position"]>) =>
    locale === "th" ? row.name : (row.nameEn ?? row.name);
  const date = (value: string) => formatBusinessDate(value, locale);
  const facts: readonly (readonly [string, LucideIcon, ReactNode])[] = [
    [t("code"), Hash, employee.code],
    ...(position ? [[t("position"), Briefcase, named(position)] as const] : []),
    ...(department
      ? [[t("department"), Network, named(department)] as const]
      : []),
    ...(site
      ? [[t("site"), MapPin, `${site.code} · ${site.name}`] as const]
      : []),
    [t("supervisor"), UserCheck, employee.supervisorName ?? t("noSupervisor")],
    [t("started"), CalendarCheck, date(employee.employmentStartDate)],
    ...(employee.employmentEndDate === undefined
      ? []
      : [[t("ends"), CalendarX, date(employee.employmentEndDate)] as const]),
    ...(schedule === undefined
      ? [[t("shift"), Sun, t("noSchedule")] as const]
      : [
          [
            t("shift"),
            Sun,
            <PlanText key="plan" plan={{ kind: "SCHEDULED", ...schedule }} />,
          ] as const,
          [
            t("workDays"),
            CalendarDays,
            workDaysLabel(schedule.workDays, locale, t("everyDay")),
          ] as const,
        ]),
  ];
  return (
    <div className="max-w-3xl space-y-3">
      <DescriptionList
        layout="lines"
        items={facts.map(([label, Icon, value]) => ({
          id: label,
          label: (
            <span className="flex items-center gap-3">
              <Icon aria-hidden="true" className="size-5" />
              {label}
            </span>
          ),
          value,
        }))}
      />
      <p className="text-xs leading-5 text-muted">{t("readOnly")}</p>
    </div>
  );
}
