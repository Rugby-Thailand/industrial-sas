/**
 * Space insights: the rules behind the dashboard's "What it means" list. All
 * of them describe floor used by registered pallets (D8), never jobs. Pure,
 * shared by the queries (`convex/dashboard/spaceInsights.ts`) and the page.
 */
import { dayNumber, type IsoDate } from "../hr/calendar";
import type { ZoneDayValue } from "../finishedGoods/zoneMonths";

export const SPACE_INSIGHT_RULES = {
  /** "Often full", "unused" and the map's Often-full view look at this many days, today included. */
  windowDays: 30,
  /** Often full: at least this many of the window's days at `zoneFullPct` or more. */
  oftenFullDays: 10,
  /** Unused: every recorded day of the window, and now, under this share. */
  unusedBelowPct: 20,
  /** The forecast fits a straight line through this many days, today included. */
  forecastWindowDays: 60,
  /** …and stays hidden until it has this many days of history. */
  forecastMinDays: 21,
  /** A forecast further away than this is not worth a card. */
  forecastHorizonDays: 90,
  /** Height used: a building whose stacks reach under this share of the allowed height… */
  heightUsedBelowPct: 50,
  /** …once it has at least this many measured stacks. */
  heightMinStacks: 5,
} as const;

export interface WindowStats {
  /** Days at or above the full threshold (by the day's peak). */
  readonly fullDays: number;
  /** Days with a recorded level. */
  readonly recordedDays: number;
  /** The highest peak of the recorded days; null without any. */
  readonly maxPeakPct: number | null;
}

export function windowStats(
  days: readonly ZoneDayValue[],
  fullPct: number,
): WindowStats {
  let fullDays = 0;
  let maxPeakPct: number | null = null;
  for (const day of days) {
    if (day.peakPct >= fullPct) fullDays += 1;
    maxPeakPct = Math.max(maxPeakPct ?? 0, day.peakPct);
  }
  return { fullDays, recordedDays: days.length, maxPeakPct };
}

/** At least `oftenFullDays` of the last 30 days at `zoneFullPct` or more. */
export const isOftenFull = (stats: WindowStats) =>
  stats.fullDays >= SPACE_INSIGHT_RULES.oftenFullDays;

/**
 * Under 20% all month: every complete day of the window recorded (today's
 * row appears only once the zone changes, so 29 of 30), every recorded peak
 * under 20%, and under 20% now.
 */
export const isUnused = (stats: WindowStats, nowPct: number | null) =>
  stats.recordedDays >= SPACE_INSIGHT_RULES.windowDays - 1 &&
  stats.maxPeakPct !== null &&
  stats.maxPeakPct < SPACE_INSIGHT_RULES.unusedBelowPct &&
  nowPct !== null &&
  nowPct < SPACE_INSIGHT_RULES.unusedBelowPct;

/** One day of a building's floor use. */
export interface LevelPoint {
  readonly date: IsoDate;
  readonly pct: number;
}

/**
 * A building's end-of-day floor use over one fixed set of zones: each zone's
 * last share weighted by its floor area, against the floor of every zone in
 * the set. A zone without a value that day counts as empty (a zone that never
 * held a pallet has no rows at all), so every day compares the same zones.
 * Days no zone recorded are left out.
 */
export function buildingSeries(
  zones: readonly {
    readonly areaSqMm: number;
    readonly days: readonly ZoneDayValue[];
  }[],
): LevelPoint[] {
  let area = 0;
  const used = new Map<string, number>();
  for (const zone of zones) {
    if (zone.areaSqMm <= 0) continue;
    area += zone.areaSqMm;
    for (const day of zone.days)
      used.set(
        day.date,
        (used.get(day.date) ?? 0) + (day.lastPct / 100) * zone.areaSqMm,
      );
  }
  return [...used]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, total]) => ({
      date,
      pct: Math.round((total / area) * 1000) / 10,
    }));
}

export type Forecast =
  | { readonly kind: "collecting"; readonly days: number }
  /** Already at or above full, or the trend is: the often-full rule covers it. */
  | { readonly kind: "full" }
  /** Flat or falling. */
  | { readonly kind: "steady"; readonly perWeekPct: number }
  | {
      readonly kind: "filling";
      /** Whole days from today until the trend reaches `fullPct`. */
      readonly daysToFull: number;
      readonly perWeekPct: number;
      readonly fromPct: number;
      readonly toPct: number;
      readonly fromDate: IsoDate;
      /** The trend's level today, where the projection starts. */
      readonly trendPct: number;
    };

/** Slower than this (share points a day) counts as flat. */
const FLAT_PER_DAY = 0.01;

/**
 * A straight-line (least squares) trend through the points, in days from
 * today: hidden until `forecastMinDays` days are recorded. An estimate only.
 */
export function forecast(
  points: readonly LevelPoint[],
  today: IsoDate,
  fullPct: number,
): Forecast {
  const origin = dayNumber(today)!;
  const usable = points.filter((point) => dayNumber(point.date) !== null);
  if (usable.length < SPACE_INSIGHT_RULES.forecastMinDays)
    return { kind: "collecting", days: usable.length };
  const last = usable.at(-1)!;
  if (last.pct >= fullPct) return { kind: "full" };
  const xs = usable.map((point) => dayNumber(point.date)! - origin);
  const n = usable.length;
  const meanX = xs.reduce((sum, x) => sum + x, 0) / n;
  const meanY = usable.reduce((sum, point) => sum + point.pct, 0) / n;
  let sxx = 0;
  let sxy = 0;
  usable.forEach((point, index) => {
    const dx = xs[index]! - meanX;
    sxx += dx * dx;
    sxy += dx * (point.pct - meanY);
  });
  const slope = sxx > 0 ? sxy / sxx : 0;
  const perWeekPct = Math.round(slope * 7 * 10) / 10;
  if (slope <= FLAT_PER_DAY) return { kind: "steady", perWeekPct };
  const trendPct = meanY - slope * meanX;
  // The trend line is already at full today (the last day dipped below it).
  if (trendPct >= fullPct) return { kind: "full" };
  return {
    kind: "filling",
    // The epsilon keeps float noise from adding a day.
    daysToFull: Math.max(1, Math.ceil((fullPct - trendPct) / slope - 1e-9)),
    perWeekPct,
    fromPct: usable[0]!.pct,
    toPct: last.pct,
    fromDate: usable[0]!.date,
    trendPct: Math.round(trendPct * 10) / 10,
  };
}

/** A forecast worth a card: filling, and full within the horizon. */
export const showsForecast = (
  value: Forecast,
): value is Extract<Forecast, { kind: "filling" }> =>
  value.kind === "filling" &&
  value.daysToFull <= SPACE_INSIGHT_RULES.forecastHorizonDays;

/** A held placement as height reads it (geometric placements only). */
export interface StackedPlacement {
  readonly palletId: string;
  readonly supportPalletId?: string | null | undefined;
  readonly zMm: number;
  readonly heightMm: number;
}

/**
 * The top of each stack in one zone (mm from the zone floor): a placement
 * that no other placement rests on.
 */
export function stackTops(placements: readonly StackedPlacement[]) {
  const carrying = new Set(
    placements.flatMap(({ supportPalletId }) =>
      supportPalletId ? [supportPalletId] : [],
    ),
  );
  return placements
    .filter(({ palletId, heightMm }) => heightMm > 0 && !carrying.has(palletId))
    .map(({ zMm, heightMm }) => Math.max(0, zMm) + heightMm);
}

export interface HeightUse {
  readonly stacks: number;
  /** How much of the allowed stacking height the stacks reach (0–100). */
  readonly usedPct: number;
  readonly averageTopMm: number;
  readonly averageAllowedMm: number;
}

/** Stack tops against each one's zone limit (`maxStackHeightMm`). */
export function heightUse(
  stacks: readonly { readonly topMm: number; readonly allowedMm: number }[],
): HeightUse | null {
  const measured = stacks.filter(({ allowedMm }) => allowedMm > 0);
  if (!measured.length) return null;
  const top = measured.reduce((sum, stack) => sum + stack.topMm, 0);
  const allowed = measured.reduce((sum, stack) => sum + stack.allowedMm, 0);
  return {
    stacks: measured.length,
    usedPct: Math.min(100, Math.round((top / allowed) * 100)),
    averageTopMm: Math.round(top / measured.length),
    averageAllowedMm: Math.round(allowed / measured.length),
  };
}

export const showsHeightUse = (use: HeightUse | null): use is HeightUse =>
  use !== null &&
  use.stacks >= SPACE_INSIGHT_RULES.heightMinStacks &&
  use.usedPct < SPACE_INSIGHT_RULES.heightUsedBelowPct;

/** A storage condition as placement checks compare it; blank is ANY. */
export const storageConditionKey = (value: string | null | undefined) =>
  value?.trim().toUpperCase() || "ANY";

/**
 * A product kept in a zone of another storage condition, by the rule
 * placement scanning refuses (`STORAGE_CONDITION_MISMATCH`): both name a
 * condition, and they differ. It can still happen when a product or zone
 * changes after the pallet was put away.
 */
export function wrongStorageCondition(
  productCondition: string | null | undefined,
  zoneCondition: string | null | undefined,
) {
  const product = storageConditionKey(productCondition);
  const zone = storageConditionKey(zoneCondition);
  return product !== "ANY" && zone !== "ANY" && product !== zone;
}
