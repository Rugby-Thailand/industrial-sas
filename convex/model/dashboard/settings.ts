/**
 * Inventory dashboard settings, one set per warehouse: the cut-off day and
 * the alert limits every widget shares. A warehouse without saved settings
 * uses the defaults.
 */

export type DashboardSettingsValues = {
  /** Last day of a cut-off cycle (inclusive); a shorter month ends on its last day. */
  readonly cutoffDay: number;
  /** "Ship soon": due today or within this many days. */
  readonly soonDays: number;
  /** "Very late": more than this many days past the delivery date. */
  readonly veryLateDays: number;
  /** "Old stock" (waiting too long): in stock for at least this many days. */
  readonly oldStockDays: number;
  /**
   * "Longer than usual": in stock this many times the median days in stock
   * of the customer's jobs still here.
   */
  readonly longerThanUsual: number;
  /** A zone counts as full at this share of its floor (percent). */
  readonly zoneFullPct: number;
};

export type DashboardSettingField = keyof DashboardSettingsValues;

export const DASHBOARD_SETTING_LIMITS: Readonly<
  Record<
    DashboardSettingField,
    { readonly min: number; readonly max: number; readonly integer: boolean }
  >
> = {
  cutoffDay: { min: 1, max: 31, integer: true },
  soonDays: { min: 1, max: 30, integer: true },
  veryLateDays: { min: 1, max: 90, integer: true },
  oldStockDays: { min: 7, max: 730, integer: true },
  longerThanUsual: { min: 1.1, max: 10, integer: false },
  zoneFullPct: { min: 50, max: 100, integer: true },
};

export const DEFAULT_DASHBOARD_SETTINGS: DashboardSettingsValues = {
  cutoffDay: 25,
  soonDays: 3,
  veryLateDays: 7,
  oldStockDays: 90,
  longerThanUsual: 2,
  zoneFullPct: 95,
};

export const DASHBOARD_SETTING_FIELDS = Object.keys(
  DEFAULT_DASHBOARD_SETTINGS,
) as DashboardSettingField[];

/** The first value outside its limits, or null when all may be saved. */
export function dashboardSettingProblem(
  values: DashboardSettingsValues,
): DashboardSettingField | null {
  for (const field of DASHBOARD_SETTING_FIELDS) {
    const value = values[field];
    const { min, max, integer } = DASHBOARD_SETTING_LIMITS[field];
    if (
      !Number.isFinite(value) ||
      value < min ||
      value > max ||
      (integer && !Number.isInteger(value))
    )
      return field;
  }
  return null;
}

export const sameDashboardSettings = (
  left: DashboardSettingsValues,
  right: DashboardSettingsValues,
) => DASHBOARD_SETTING_FIELDS.every((field) => left[field] === right[field]);
