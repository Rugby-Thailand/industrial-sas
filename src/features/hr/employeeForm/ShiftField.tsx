"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";

import { workDaysLabel } from "../format";
import {
  NO_SHIFT,
  OWN_HOURS,
  USUAL_HOURS,
  type Draft,
  type FormParts,
} from "./employeeDraft";
import { SelectField } from "./MemberPickerField";

interface Shift {
  readonly id: string;
  readonly name: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
  readonly breakMinutes: number;
}
type Hours = Partial<Draft>;

const hoursOf = (shift: Shift): Hours => ({
  shift: shift.id,
  hasSchedule: true,
  startTime: shift.startTime,
  endTime: shift.endTime,
  endsNextDay: shift.endsNextDay,
  breakMinutes: String(shift.breakMinutes),
});

/**
 * The shifts of the workplace a new person starts at. Its only shift is taken
 * by itself; with several, somebody has to say which.
 */
export function useFirstShift(siteId: string, take: (hours: Hours) => void) {
  const outcome = useQuery(
    hrRefs.shifts,
    siteId === "" ? "skip" : { warehouseId: siteId, status: "ACTIVE" },
  );
  const [takenFor, setTakenFor] = useState("");
  const value = outcome?.ok
    ? (outcome.value as { ok: boolean; items?: readonly Shift[] })
    : undefined;
  const shifts = value?.items ?? [];
  const pending = siteId !== "" && outcome === undefined;
  if (!pending && takenFor !== siteId) {
    setTakenFor(siteId);
    take(
      shifts.length === 1
        ? hoursOf(shifts[0]!)
        : // Nothing stays of the hours of the workplace chosen before.
          { ...USUAL_HOURS, shift: shifts.length > 1 ? "" : OWN_HOURS },
    );
  }
  return { shifts, pending };
}

/** Which shift, when there are several; and the week that follows from it. */
export function ShiftField({
  parts,
  shifts,
}: {
  readonly parts: FormParts;
  readonly shifts: readonly Shift[];
}) {
  const t = useTranslations("Hr.employees");
  const locale = useLocale();
  const { id, draft, errors, set } = parts;
  if (shifts.length < 2) return null;
  const choose = (value: string) => {
    const shift = shifts.find((one) => one.id === value);
    const hours: Hours =
      shift === undefined
        ? { shift: value, hasSchedule: value !== NO_SHIFT }
        : hoursOf(shift);
    for (const [key, next] of Object.entries(hours))
      set(key as keyof Draft, next);
  };
  return (
    <SelectField
      id={`${id}-shift`}
      label={t("shift")}
      required
      value={draft.shift}
      onChange={choose}
      {...(draft.shift === "" || !draft.hasSchedule
        ? {}
        : {
            hint: `${t("workDays")} ${workDaysLabel(draft.workDays, locale, t("everyDay"))}`,
          })}
      options={[
        ...shifts.map((shift) => ({
          value: shift.id,
          label: `${shift.name} · ${shift.startTime}–${shift.endTime}`,
        })),
        ...(draft.shift === OWN_HOURS
          ? [{ value: OWN_HOURS, label: t("ownHours") }]
          : []),
        { value: NO_SHIFT, label: t("shiftLater") },
      ]}
      error={errors.shift}
      placeholder={t("chooseShift")}
      empty={t("noOptions")}
    />
  );
}
