"use client";

import { useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";

import { Facts } from "../HrShared";

const CSV_COLUMNS =
  "period_id, period_version, site_code, employee_code, employee_name, business_date, timezone, planned_start, planned_end, actual_start, actual_end, worked_minutes, outside_shift_minutes, disposition, correction_reason";

/** What is the same for every company and cannot be changed here. */
export function SystemFacts() {
  const t = useTranslations("Hr.settings");
  const access = useHrAccess();
  return (
    <section
      id={FOCUS_TARGET_IDS.policy}
      aria-label={t("policy")}
      className="max-w-3xl"
    >
      <Facts
        items={[
          { label: t("timezone"), value: access.timezone ?? "—" },
          { label: t("clockMethod"), value: t("clockMethodValue") },
          { label: t("holidayEdits"), value: t("holidayNote") },
          { label: t("limits"), value: t("limitsValue") },
          { label: t("reverification"), value: t("reverificationValue") },
          {
            label: t("csv"),
            value: (
              <>
                <span className="block font-mono text-xs break-words">
                  {CSV_COLUMNS}
                </span>
                <span className="mt-1 block font-normal text-muted">
                  {t("csvNote")}
                </span>
              </>
            ),
          },
        ]}
      />
    </section>
  );
}
