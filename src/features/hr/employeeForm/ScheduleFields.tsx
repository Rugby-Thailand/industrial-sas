"use client";

import { useLocale, useTranslations } from "next-intl";

import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

import { weekdayName } from "../format";
import { OWN_HOURS, type FormParts } from "./employeeDraft";

export function ScheduleFields({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, draft, errors, set } = parts;
  const locale = useLocale();
  // Hours changed by hand are no longer those of the chosen shift.
  const setHours: typeof set = (key, value) => {
    set(key, value);
    set("shift", OWN_HOURS);
  };
  return (
    <>
      <label className="flex min-h-touch items-center gap-2 text-sm text-text">
        <CheckboxControl
          checked={draft.hasSchedule}
          onChange={(e) => setHours("hasSchedule", e.target.checked)}
        />
        {t("hasSchedule")}
      </label>
      {draft.hasSchedule ? (
        <>
          <fieldset
            aria-describedby={errors.schedule ? `${id}-days-error` : undefined}
          >
            <legend className="mb-2 text-sm font-medium text-text">
              {t("workDays")}
            </legend>
            <div className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                <label
                  key={day}
                  className="flex min-h-touch min-w-touch items-center gap-2 rounded-md border border-border px-3 text-sm text-text"
                >
                  <CheckboxControl
                    checked={draft.workDays.includes(day)}
                    onChange={(e) =>
                      set(
                        "workDays",
                        e.target.checked
                          ? [...draft.workDays, day]
                          : draft.workDays.filter((value) => value !== day),
                      )
                    }
                  />
                  {weekdayName(day, locale)}
                </label>
              ))}
            </div>
            {errors.schedule ? (
              <p
                id={`${id}-days-error`}
                role="alert"
                className="mt-2 text-xs text-danger"
              >
                {errors.schedule}
              </p>
            ) : null}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField
              id={`${id}-shift-start`}
              label={t("shiftStart")}
              required
            >
              {(field) => (
                <Input
                  {...field}
                  type="time"
                  value={draft.startTime}
                  onChange={(e) => setHours("startTime", e.target.value)}
                />
              )}
            </FormField>
            <FormField id={`${id}-shift-end`} label={t("shiftEnd")} required>
              {(field) => (
                <Input
                  {...field}
                  type="time"
                  value={draft.endTime}
                  onChange={(e) => setHours("endTime", e.target.value)}
                />
              )}
            </FormField>
            <FormField
              id={`${id}-break`}
              label={t("breakMinutes")}
              hint={t("breakHint")}
              error={errors.breakMinutes}
            >
              {(field) => (
                <Input
                  {...field}
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  value={draft.breakMinutes}
                  onChange={(e) => setHours("breakMinutes", e.target.value)}
                />
              )}
            </FormField>
          </div>
          <label className="flex min-h-touch items-center gap-2 text-sm text-text">
            <CheckboxControl
              checked={draft.endsNextDay}
              onChange={(e) => setHours("endsNextDay", e.target.checked)}
            />
            {t("endsNextDay")}
          </label>
        </>
      ) : (
        <p className="text-sm text-muted">{t("noScheduleHint")}</p>
      )}
    </>
  );
}
