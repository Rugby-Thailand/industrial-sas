"use client";

import { Lock } from "lucide-react";

import {
  MINIMUM_OVERTIME_RATES,
  type OvertimeRates,
} from "../../../../convex/model/hr/workRuleConfig";
import { DatedRules } from "./DatedRules";
import { RangeControl } from "./RangeControl";
import { sameValue, type RuleField } from "./ruleVersions";
import { useSettingsWords } from "./useSettingsWords";

const RATES = [
  "workday",
  "holidayWork",
  "holidayWorkUnpaidDay",
  "holidayOvertime",
] as const satisfies readonly (keyof OvertimeRates)[];

/** One scale for all four, so the handles compare: 1 to 5 times. */
const STEPS = [
  10_000, 15_000, 20_000, 25_000, 30_000, 35_000, 40_000, 45_000, 50_000,
];

/** Rates left out are the legal minimum, so the minimum is never stored. */
export const OVERTIME_FIELD: RuleField<OvertimeRates> = {
  name: "overtime",
  read: (rules) => ({ ...MINIMUM_OVERTIME_RATES, ...rules?.overtime?.rates }),
  write: (rules, rates) => {
    if (rules === null) return null;
    const { overtime, ...rest } = rules;
    const { rates: _before, ...kept } = overtime ?? {};
    const next = sameValue(rates, MINIMUM_OVERTIME_RATES)
      ? kept
      : { ...kept, rates };
    return Object.keys(next).length === 0 ? rest : { ...rest, overtime: next };
  },
};

/** Four rates that stop at what the law allows. */
export function OvertimeRules() {
  const { t, times, overtime: say } = useSettingsWords();
  return (
    <DatedRules field={OVERTIME_FIELD} say={say}>
      {({ draft, disabled, change }) => (
        <div className="space-y-3">
          <div className="space-y-2">
            {RATES.map((rate) => (
              <RangeControl
                key={rate}
                label={t(`rate.${rate}`)}
                steps={STEPS}
                value={draft[rate]}
                format={times}
                disabled={disabled}
                onChange={(value) =>
                  change({
                    ...draft,
                    [rate]: Math.max(value, MINIMUM_OVERTIME_RATES[rate]),
                  })
                }
              />
            ))}
          </div>
          <p className="flex items-start gap-1.5 text-xs leading-5 text-muted">
            <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t("legalStop")}
          </p>
        </div>
      )}
    </DatedRules>
  );
}
