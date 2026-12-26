import { useTranslations } from "next-intl";

import { hoursText } from "./dates";
import { closedBy, type Mark } from "./weekModel";
import type { RosterCell } from "./types";

/** The words for a day: what it is, and why it cannot be changed. */
export function useMarkText() {
  const t = useTranslations("Hr.shifts.week");
  const locks = useTranslations("Hr.shifts.locks");
  const text = (mark: Mark): string => {
    switch (mark.kind) {
      case "SHIFT":
        return `${mark.shift.name} ${hoursText(mark.shift)}`;
      case "USUAL":
        return `${t("usual")} ${hoursText(mark.hours)}`;
      case "OFF":
        return t("off");
      case "LEAVE":
        return t("leave");
      case "HOLIDAY":
        return t("holiday", { name: mark.name });
      case "NONE":
        return "";
    }
  };
  const why = (cell: RosterCell): string | null => {
    const closed = closedBy(cell);
    if (closed === null) return null;
    return closed === "HOLIDAY"
      ? locks("HOLIDAY", { name: cell.plan.holidayName ?? "" })
      : locks(closed);
  };
  return { text, why };
}
