"use client";

import {
  CalendarDays,
  CalendarRange,
  MapPin,
  TreePalm,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useCan } from "@/hooks/useCan";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { settingsPath } from "@/lib/hrSettingsSections";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { RowIcon } from "../parts/RowIcon";
import { SHIFT_LIST_ROUTE } from "../shifts/routes";
import type { WaitingItem, WaitingSource } from "./useWaiting";

/**
 * What the company still needs before HR works by itself. The server names
 * only the steps this person may do, and none once everything is there.
 */
export function useStartList(): WaitingSource {
  const t = useTranslations("Hr.start");
  const era = useLocale() === "th" ? 543 : 0;
  const { today, permissions } = useHrAccess();
  const holidays = useCan("companyHolidays", "create");
  const settings =
    permissions.includes(HR_CODES.rules) ||
    permissions.includes(HR_CODES.schedule);
  const asks =
    today !== undefined &&
    (settings || holidays || permissions.includes(HR_CODES.peopleManage));
  const answer = useHrQuery(hrRefs.startList, asks ? { today } : "skip", false);
  const value = answer?.ok && answer.value.ok ? answer.value : undefined;
  const items: WaitingItem[] = [];
  const add = (
    key: "people" | "clock" | "shifts" | "holidays" | "leave",
    icon: LucideIcon,
    href: string,
    facts?: string,
  ) =>
    items.push({
      key: `start:${key}`,
      leading: <RowIcon icon={icon} />,
      title: t(key),
      ...(facts === undefined ? {} : { facts }),
      href,
    });
  if (value?.people) add("people", UserPlus, `${ROUTES.hrEmployees}?mode=new`);
  if (value?.clock)
    add("clock", MapPin, settingsPath("places"), value.clock.name);
  if (value?.shifts)
    add("shifts", CalendarRange, SHIFT_LIST_ROUTE, value.shifts.name);
  if (value?.holidays) {
    const { warehouseId, year, name } = value.holidays;
    add(
      "holidays",
      CalendarDays,
      settings
        ? `${settingsPath("holidays")}&hsite=${encodeURIComponent(warehouseId)}&hyear=${year}`
        : ROUTES.hrHolidays,
      t("holidaysFacts", { year: String(Number(year) + era), site: name }),
    );
  }
  if (value?.leave) add("leave", TreePalm, settingsPath("leave"));
  return {
    items,
    loading: asks && answer === undefined,
    failed: answer !== undefined && value === undefined,
  };
}
