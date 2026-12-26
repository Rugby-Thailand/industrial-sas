"use client";

import { DatedRules } from "./DatedRules";
import { RangeControl } from "./RangeControl";
import type { RuleField } from "./ruleVersions";
import { useSettingsWords } from "./useSettingsWords";

interface Reminders {
  readonly clockIn: number | null;
  readonly clockOut: number | null;
}

const STEPS = [null, 5, 10, 15, 30, 45, 60, 90, 120];

export const REMINDER_FIELD: RuleField<Reminders> = {
  name: "reminders",
  read: (rules) => ({
    clockIn: rules?.reminders?.missingClockIn ?? null,
    clockOut: rules?.reminders?.forgottenClockOut ?? null,
  }),
  write: (rules, { clockIn, clockOut }) => {
    if (rules === null) return null;
    const { reminders: _before, ...rest } = rules;
    return clockIn === null && clockOut === null
      ? rest
      : {
          ...rest,
          reminders: {
            ...(clockIn === null ? {} : { missingClockIn: clockIn }),
            ...(clockOut === null ? {} : { forgottenClockOut: clockOut }),
          },
        };
  },
};

/** When people hear about a clock-in or a clock-out that did not come. */
export function ReminderRules() {
  const { t, minutes, reminders: say } = useSettingsWords();
  const format = (value: number | null) =>
    value === null ? t("off") : t("after", { time: minutes(value) });
  return (
    <DatedRules
      field={REMINDER_FIELD}
      say={({ clockIn, clockOut }) => say(clockIn, clockOut)}
    >
      {({ draft, disabled, change }) => (
        <div className="space-y-2">
          <RangeControl<number | null>
            label={t("noClockIn")}
            steps={STEPS}
            value={draft.clockIn}
            format={format}
            disabled={disabled}
            onChange={(clockIn) => change({ ...draft, clockIn })}
          />
          <RangeControl<number | null>
            label={t("noClockOut")}
            steps={STEPS}
            value={draft.clockOut}
            format={format}
            disabled={disabled}
            onChange={(clockOut) => change({ ...draft, clockOut })}
          />
        </div>
      )}
    </DatedRules>
  );
}
