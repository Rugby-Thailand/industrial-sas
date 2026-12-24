import { DASHBOARD_SETTING_LIMITS } from "../../../../convex/model/dashboard/settings";
import {
  STOCK_SETTING_LIMITS,
  type StockRules,
} from "../../../../convex/model/stock/settings";

/** What somebody changed; `null` is a number that cannot be read yet. */
export type RuleEdit = {
  readonly [Field in keyof StockRules]?: StockRules[Field] | null;
};

export const RULE_LIMITS = {
  ...STOCK_SETTING_LIMITS,
  fullPercent: DASHBOARD_SETTING_LIMITS.zoneFullPct,
  oldDays: DASHBOARD_SETTING_LIMITS.oldStockDays,
} as const;
export type NumberRule = keyof typeof RULE_LIMITS;

export function isInRange(field: keyof StockRules, value: unknown): boolean {
  if (!(field in RULE_LIMITS)) return value !== null;
  const { min, max } = RULE_LIMITS[field as NumberRule];
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

/** Without what is as it was: typing the old number again changes nothing. */
export const editRules = (saved: StockRules, edit: RuleEdit): RuleEdit =>
  Object.fromEntries(
    Object.entries(edit).filter(
      ([field, value]) => saved[field as keyof StockRules] !== value,
    ),
  );

/** The changes that can be shown on the map and saved. */
export const shownRules = (edit: RuleEdit) =>
  Object.fromEntries(
    Object.entries(edit).filter(([field, value]) =>
      isInRange(field as keyof StockRules, value),
    ),
  ) as Partial<StockRules>;
