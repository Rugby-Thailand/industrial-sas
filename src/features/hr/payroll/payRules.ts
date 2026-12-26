import type { FunctionArgs } from "convex/server";

import type { RefValue } from "@/lib/convex/clientRef";
import type { payrollRefs } from "@/lib/convex/payrollApi";

import { bahtInput, parseBaht } from "./money";

type Answer = Extract<RefValue<typeof payrollRefs.settings>, { ok: true }>;
export type PaySettings = NonNullable<Answer["settings"]>;

/** The calendar month end, whatever its length. */
export const MONTH_END = 31;
export const CUT_OFF_DAYS = [
  ...Array.from({ length: 28 }, (_, index) => index + 1),
  MONTH_END,
] as const;
export const PAY_DATE_RULES = [
  "LAST_DAY",
  "LAST_WORKING_DAY",
  "DAY_THIS_MONTH",
  "DAY_NEXT_MONTH",
] as const;

/** Every answer as it stands in the form; empty is "not set". */
export interface PayRulesDraft {
  readonly frequency: string;
  readonly cutOffDay: string;
  readonly midCutOffDay: string;
  readonly payDate: string;
  readonly payDay: string;
  readonly monthDays: string;
  readonly hoursPerDay: string;
  readonly fund: string;
  readonly pvdEmployeeBasisPoints: string;
  readonly pvdEmployerBasisPoints: string;
}
export type PayRulesField = keyof PayRulesDraft;

const UNSET: PayRulesDraft = {
  frequency: "",
  cutOffDay: "",
  midCutOffDay: "",
  payDate: "",
  payDay: "",
  monthDays: "",
  hoursPerDay: "",
  fund: "",
  pvdEmployeeBasisPoints: "",
  pvdEmployerBasisPoints: "",
};

/** Nothing is filled in before the company has answered. */
export function rulesDraft(settings: PaySettings | null): PayRulesDraft {
  if (settings === null) return UNSET;
  const { payDate, pvdEmployeeBasisPoints, pvdEmployerBasisPoints } = settings;
  const fund = pvdEmployeeBasisPoints > 0 || pvdEmployerBasisPoints > 0;
  return {
    frequency: settings.frequency,
    cutOffDay: String(settings.cutOffDay),
    midCutOffDay:
      settings.midCutOffDay === undefined ? "" : String(settings.midCutOffDay),
    payDate: payDate.rule,
    payDay: "day" in payDate ? String(payDate.day) : "",
    monthDays: String(settings.monthDays),
    hoursPerDay: String(settings.hoursPerDay),
    fund: fund ? "SOME" : "NONE",
    // A hundredth of a percent is to a percent what a satang is to a baht.
    pvdEmployeeBasisPoints: fund ? bahtInput(pvdEmployeeBasisPoints) : "",
    pvdEmployerBasisPoints: fund ? bahtInput(pvdEmployerBasisPoints) : "",
  };
}

export const needsPayDay = (rule: string): boolean =>
  rule === "DAY_THIS_MONTH" || rule === "DAY_NEXT_MONTH";

const whole = (text: string, low: number, high: number): number | null => {
  const value = /^\d{1,2}$/.test(text.trim()) ? Number(text) : NaN;
  return value >= low && value <= high ? value : null;
};
/** A provident fund takes 2 to 15 percent from each side. */
const percent = (text: string): number | null => {
  const value = parseBaht(text);
  return value !== null && value >= 200 && value <= 1500 ? value : null;
};

type Settings = FunctionArgs<typeof payrollRefs.saveSettings>["settings"];

/** The settings to save, or the fields that still need an answer. */
export function rulesFrom(
  draft: PayRulesDraft,
):
  | { readonly settings: Settings }
  | { readonly missing: readonly PayRulesField[] } {
  const missing: PayRulesField[] = [];
  const need = <Value>(field: PayRulesField, value: Value | null): Value => {
    if (value === null) missing.push(field);
    return value as Value;
  };
  const twice = draft.frequency === "TWICE";
  const frequency = need(
    "frequency",
    twice ? "TWICE" : draft.frequency === "ONCE" ? "ONCE" : null,
  );
  const cutOffDay = need("cutOffDay", whole(draft.cutOffDay, 1, MONTH_END));
  const mid = twice ? whole(draft.midCutOffDay, 1, 28) : null;
  if (twice) need("midCutOffDay", mid === cutOffDay ? null : mid);
  const rule = need(
    "payDate",
    PAY_DATE_RULES.find((one) => one === draft.payDate) ?? null,
  );
  const day = needsPayDay(draft.payDate)
    ? need("payDay", whole(draft.payDay, 1, 31))
    : null;
  const monthDays = need("monthDays", whole(draft.monthDays, 1, 31));
  const hoursPerDay = need("hoursPerDay", whole(draft.hoursPerDay, 1, 12));
  const some = draft.fund === "SOME";
  need("fund", some || draft.fund === "NONE" ? draft.fund : null);
  const rate = (field: PayRulesField) =>
    some ? need(field, percent(draft[field])) : 0;
  const pvdEmployeeBasisPoints = rate("pvdEmployeeBasisPoints");
  const pvdEmployerBasisPoints = rate("pvdEmployerBasisPoints");
  if (missing.length > 0) return { missing };
  return {
    settings: {
      frequency,
      cutOffDay,
      ...(mid === null ? {} : { midCutOffDay: mid }),
      payDate:
        rule === "DAY_THIS_MONTH" || rule === "DAY_NEXT_MONTH"
          ? { rule, day: day! }
          : { rule },
      monthDays,
      hoursPerDay,
      // Fixed for every company here: see the page's own words.
      requireSeparateApprover: true,
      payslipRelease: "PAID",
      pvdEmployeeBasisPoints,
      pvdEmployerBasisPoints,
    },
  };
}

type Calendar = FunctionArgs<typeof payrollRefs.previewDates>["calendar"];

/** When the company pays, once those questions are answered; else null. */
export function calendarFrom(draft: PayRulesDraft): Calendar | null {
  const answer = rulesFrom({
    ...draft,
    monthDays: "30",
    hoursPerDay: "8",
    fund: "NONE",
  });
  if ("missing" in answer) return null;
  const { frequency, cutOffDay, midCutOffDay, payDate } = answer.settings;
  return {
    frequency,
    cutOffDay,
    payDate,
    ...(midCutOffDay === undefined ? {} : { midCutOffDay }),
  };
}
