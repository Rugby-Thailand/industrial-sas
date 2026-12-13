import type { OccupancyStep } from "@/features/storageLayouts";
import { SPACE_INSIGHT_RULES } from "../../../../convex/model/dashboard/spaceInsights";

/**
 * The space map's one scale, used for floor use now, for days full in the
 * last 30, and for each day of a zone's 30-day strip (decision D1 of the
 * mobile redesign: calm greys until a zone needs action).
 */

/** Zones from this share show a warning before they count as full. */
export const NEARLY_FULL_PCT = 85;
export const OFTEN_FULL_DAYS = SPACE_INSIGHT_RULES.oftenFullDays;
const SOME_FULL_DAYS = Math.ceil(OFTEN_FULL_DAYS / 2);

/** % of floor used: <20, 20–49, 50 to nearly full, nearly full, full. */
export function pctStep(pct: number, fullPct: number): OccupancyStep {
  if (pct >= fullPct) return 4;
  if (pct >= NEARLY_FULL_PCT) return 3;
  if (pct >= 50) return 2;
  if (pct >= 20) return 1;
  return 0;
}

/** A % value's status ink on the same scale: amber nearly full, red full. */
export function pctTone(pct: number, fullPct: number) {
  const step = pctStep(pct, fullPct);
  return step === 4 ? "danger" : step === 3 ? "warning" : undefined;
}

/** Days full of the last 30: none, 1–4, 5–9, often full (10+). */
export function daysStep(days: number): OccupancyStep {
  if (days >= OFTEN_FULL_DAYS) return 4;
  if (days >= SOME_FULL_DAYS) return 3;
  if (days > 0) return 2;
  return 1;
}

/** A legend entry: the values one step covers, `to` null when open-ended. */
export interface Band {
  readonly step: OccupancyStep;
  readonly from: number;
  readonly to: number | null;
}

/** The % bands the full setting leaves (a low setting drops some). */
export function pctBands(fullPct: number): readonly Band[] {
  const starts = [0, 20, 50, NEARLY_FULL_PCT] as const;
  const bands: Band[] = [];
  starts.forEach((from, step) => {
    const to = Math.min(starts[step + 1] ?? fullPct, fullPct) - 1;
    if (from <= to) bands.push({ step: step as OccupancyStep, from, to });
  });
  bands.push({ step: 4, from: fullPct, to: null });
  return bands;
}

export const DAY_BANDS: readonly Band[] = [
  { step: 1, from: 0, to: 0 },
  { step: 2, from: 1, to: SOME_FULL_DAYS - 1 },
  { step: 3, from: SOME_FULL_DAYS, to: OFTEN_FULL_DAYS - 1 },
  { step: 4, from: OFTEN_FULL_DAYS, to: null },
];

/** The fill and label ink of each step for HTML (legend swatches, strips). */
export const STEP_SWATCH = [
  "bg-occupancy-0 text-occupancy-0-contrast border-dashed",
  "bg-occupancy-1 text-occupancy-1-contrast",
  "bg-occupancy-2 text-occupancy-2-contrast",
  "bg-occupancy-3 text-occupancy-3-contrast",
  "bg-occupancy-4 text-occupancy-4-contrast",
] as const;

/**
 * A zone bar's fill on the same scale (fullest zones): the map's pale greys
 * would vanish as bars, so a zone below nearly full takes `data-neutral`;
 * nearly full and full take the map's amber and red, beside its icons.
 */
export const ZONE_BAR_FILL = [
  "bg-data-neutral",
  "bg-data-neutral",
  "bg-data-neutral",
  "bg-occupancy-3",
  "bg-occupancy-4",
] as const;

/** A step's zone fill as a CSS variable, for inline styles (the liquid gauge). */
export const zoneFillVar = (step: OccupancyStep) =>
  `var(--token-${ZONE_BAR_FILL[step].slice("bg-".length)})`;
