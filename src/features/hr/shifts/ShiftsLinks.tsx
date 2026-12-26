"use client";

import { CalendarRange } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { Panel } from "@/components/ui/Panel";
import { TextLink } from "@/components/ui/TextLink";
import { ROUTES } from "@/lib/navigation";

import { SettingsHeading } from "../HrSettingsHeading";
import { SHIFT_LIST_ROUTE } from "./routes";

/** Settings entry points to the week of shifts and the shift list. */
export function ShiftsLinks() {
  const t = useTranslations("Hr.shifts");
  const id = useId();
  return (
    <Panel aria-labelledby={`${id}-title`} className="space-y-4">
      <SettingsHeading
        id={`${id}-title`}
        icon={<CalendarRange aria-hidden="true" className="size-5" />}
        title={t("settingsTitle")}
        description={t("settingsIntro")}
      />
      <div className="flex flex-wrap gap-3">
        <TextLink href={SHIFT_LIST_ROUTE}>{t("week.list")}</TextLink>
        <TextLink href={ROUTES.hrShifts}>{t("title")}</TextLink>
      </div>
    </Panel>
  );
}
