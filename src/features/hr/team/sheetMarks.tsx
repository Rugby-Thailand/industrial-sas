"use client";

import { CircleAlert, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { hrRefs } from "@/lib/convex/hrApi";

import {
  SHEET_GROUPS,
  type SheetGroup,
} from "../../../../convex/model/hr/timeStatus";
import { splitMinutes } from "../format";
import type { HrPageRow } from "../HrPagedList";
import { MARK_LOOK } from "../me/dayMark";
import { KIND_ICON } from "../parts/requestKinds";
import { useDayWords } from "../parts/useDayWords";

export type SheetPerson = HrPageRow<typeof hrRefs.timeBoard>;
export type SheetDay = SheetPerson["days"][number];

export const GROUP_ICON: Readonly<
  Record<SheetGroup, { readonly icon: LucideIcon; readonly ink: string }>
> = {
  FIX: { icon: CircleAlert, ink: "text-danger" },
  LATE: { icon: MARK_LOOK.LATE.icon!, ink: MARK_LOOK.LATE.ink },
  ABSENT: { icon: MARK_LOOK.ABSENT.icon!, ink: MARK_LOOK.ABSENT.ink },
  LEAVE: { icon: MARK_LOOK.LEAVE.icon!, ink: MARK_LOOK.LEAVE.ink },
};

/** What stands at the end of a row, in reading order. */
export const TOTALS = [
  { key: "LATE", ...GROUP_ICON.LATE },
  { key: "ABSENT", ...GROUP_ICON.ABSENT },
  { key: "LEAVE", ...GROUP_ICON.LEAVE },
  { key: "OVERTIME", icon: KIND_ICON.OVERTIME, ink: "text-muted" },
] as const;

/** `5:30`; a whole month of overtime stays this short. */
const hoursText = (value: number): string => {
  const { hours, minutes } = splitMinutes(value);
  return `${hours}:${String(minutes).padStart(2, "0")}`;
};

/** The totals of a person: short to draw, and in words. */
export function useTotals(timezone: string) {
  const t = useTranslations("Hr.timeSheet");
  const words = useDayWords(timezone);
  return ({ totals }: Pick<SheetPerson, "totals">) =>
    TOTALS.map(({ key, icon, ink }) => {
      const name = t(`totals.${key}`);
      if (key === "OVERTIME") {
        const minutes = totals.overtimeMinutes;
        return {
          key,
          icon,
          ink,
          text: minutes > 0 ? hoursText(minutes) : null,
          spoken: `${name} ${words.minutes(minutes)}`,
        };
      }
      const count = SHEET_GROUPS[key].reduce(
        (sum, chip) => sum + (totals.chips[chip] ?? 0),
        0,
      );
      return {
        key,
        icon,
        ink,
        text: count > 0 ? String(count) : null,
        spoken: t("days", { name, count }),
      };
    });
}
