"use client";

import type { WorkRuleConfig } from "../../../../convex/model/hr/workRuleConfig";
import { RuleBar } from "../parts/RuleBar";
import { DatedRules } from "./DatedRules";
import { RangeControl } from "./RangeControl";
import type { RuleField } from "./ruleVersions";
import { useSettingsWords } from "./useSettingsWords";

interface Late {
  readonly late: number;
  readonly veryLate: number | null;
  readonly absent: number | null;
}

const LATE = [0, 5, 10, 15, 20, 25, 30];
const VERY_LATE = [15, 30, 45, 60, 90, 120, 180];
const ABSENT = [60, 120, 180, 240, 300, 360, 420, 480, null];

/** A record without lateness starts from five minutes and four hours. */
export const LATE_FIELD: RuleField<Late> = {
  name: "late",
  read: (rules) => ({
    late: rules?.attendance.lateAfterMinutes ?? 5,
    veryLate: rules?.attendance.veryLateAfterMinutes ?? null,
    absent:
      rules === null ? 240 : (rules.attendance.absentAfterMinutes ?? null),
  }),
  write: (rules, { late, veryLate, absent }) => {
    const {
      lateAfterMinutes: _late,
      veryLateAfterMinutes: _very,
      absentAfterMinutes: _absent,
      ...rest
    } = rules?.attendance ?? ({} as WorkRuleConfig["attendance"]);
    return {
      ...rules,
      attendance: {
        ...rest,
        lateAfterMinutes: late,
        ...(veryLate === null ? {} : { veryLateAfterMinutes: veryLate }),
        ...(absent === null ? {} : { absentAfterMinutes: absent }),
      },
    };
  },
};

/** Late and absent: one bar along the start of a shift, set by hand. */
export function LateRules() {
  const { t, minutes, late: say } = useSettingsWords();
  return (
    <DatedRules
      field={LATE_FIELD}
      say={(value) => say(value.late, value.absent)}
    >
      {({ draft, disabled, change }) => {
        const beyond = draft.veryLate ?? draft.absent;
        return (
          <>
            <RuleBar
              lateAfter={draft.late}
              veryLateAfter={draft.veryLate}
              absentAfter={draft.absent}
            />
            <div className="space-y-2">
              <RangeControl
                label={t("lateAfter")}
                steps={LATE.filter((step) => beyond === null || step < beyond)}
                value={draft.late}
                format={minutes}
                disabled={disabled}
                onChange={(late) => change({ ...draft, late })}
              />
              {draft.veryLate === null ? null : (
                <RangeControl<number>
                  label={t("veryLateAfter")}
                  steps={VERY_LATE.filter(
                    (step) =>
                      step > draft.late &&
                      (draft.absent === null || step < draft.absent),
                  )}
                  value={draft.veryLate}
                  format={minutes}
                  disabled={disabled}
                  onChange={(veryLate) => change({ ...draft, veryLate })}
                />
              )}
              <RangeControl<number | null>
                label={t("absentAfter")}
                steps={ABSENT.filter(
                  (step) =>
                    step === null || step > (draft.veryLate ?? draft.late),
                )}
                value={draft.absent}
                format={(value) =>
                  value === null ? t("notCounted") : minutes(value)
                }
                disabled={disabled}
                onChange={(absent) => change({ ...draft, absent })}
              />
            </div>
          </>
        );
      }}
    </DatedRules>
  );
}
