"use client";

import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/ui/PageHeader";

import { HolidayCalendar } from "./holidays/HolidayCalendar";
import { useHrBack } from "./HrShared";

/** The company's holidays: a year at a glance, and for HR where it is made. */
export function HrHolidaysScreen() {
  const t = useTranslations("Hr.holidayYear");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} {...back} />
      <HolidayCalendar surface="holidays" />
    </>
  );
}
