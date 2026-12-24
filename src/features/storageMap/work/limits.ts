/**
 * What a spot takes: how high, which pallet, open or closed, which goods. The
 * form works with what will be sent, so the page shows exactly what the
 * server would do. Null gives the building plan's value again.
 */
import type {
  BoardPlace,
  PlaceSettings,
  PlaceState,
} from "../../../../convex/model/stock/board";
import {
  clashOf,
  fitOf,
  loadOf,
  positionsOf,
  roomFor,
  type ClashReason,
  type Fit,
} from "../../../../convex/model/stock/fit";

/** Whole mm, as the server checks them. */
export const SIDE_MM = { min: 300, max: 3000 };
export const HEIGHT_MM = { min: 100, max: 3000 };
/** Spots one change may touch. */
export const MOST_SPOTS = 60;

export interface LimitsSet {
  readonly closedReason?: string | null;
  readonly palletWidthMm?: number | null;
  readonly palletDepthMm?: number | null;
  readonly palletHeightMm?: number | null;
  readonly stackHigh?: number | null;
  readonly condition?: string | null;
}

/** A place as it would be with these changes. */
export function withLimits(
  settings: PlaceSettings,
  set: LimitsSet,
): PlaceSettings {
  const value = <T>(asked: T | null | undefined, now: T | undefined) =>
    asked === undefined ? now : (asked ?? undefined);
  return {
    ...settings,
    closed: value(set.closedReason, settings.closed),
    pw: value(set.palletWidthMm, settings.pw),
    pd: value(set.palletDepthMm, settings.pd),
    ph: value(set.palletHeightMm, settings.ph),
    high: value(set.stackHigh, settings.high),
    condition:
      set.condition === "ANY" ? "" : value(set.condition, settings.condition),
  };
}

export interface Clash {
  readonly state: PlaceState;
  /** Null: not even one pallet of this size fits. */
  readonly reason: ClashReason | null;
}
const sizes = (set: LimitsSet) =>
  [
    set.palletWidthMm,
    set.palletDepthMm,
    set.palletHeightMm,
    set.stackHigh,
  ].some((value) => value !== undefined);

/** What a change would do, before it is saved. */
export function effectOf(states: readonly PlaceState[], set: LimitsSet) {
  let room = 0;
  let before = 0;
  const clashes: Clash[] = [];
  for (const state of states) {
    const { place, seats, settings } = state;
    const fit = fitOf(place, withLimits(settings, set));
    room += roomFor(fit);
    before += roomFor(fitOf(place, settings));
    if (!sizes(set)) continue;
    const reason = clashOf(place, seats, fit);
    if (reason || !positionsOf(fit)) clashes.push({ state, reason });
  }
  return { room, before, clashes };
}

/** The same code and values as the server's refusal. */
export function clashError({ state, reason }: Clash): {
  readonly code: string;
  readonly values: Readonly<Record<string, string | number>>;
} {
  const place = state.place.code;
  if (!reason) return { code: "PLACE_TOO_SMALL", values: { place } };
  const { code, ...values } = reason;
  return {
    code,
    values:
      reason.code === "PALLET_TOO_HIGH"
        ? {
            place,
            pallet: reason.pallet,
            height: reason.height / 1000,
            level: Math.floor(reason.level / 10) / 100,
          }
        : ({ place, ...values } as Record<string, string | number>),
  };
}

/** The form of one spot. Sizes are null while a field is empty. */
export interface SpotForm {
  readonly w: number | null;
  readonly d: number | null;
  readonly h: number | null;
  /** Null: as many as the plan says. */
  readonly high: number | null;
  readonly open: boolean;
  readonly reason: string;
  /** "" is the plan's, "ANY" is good for everything. */
  readonly condition: string;
}
export function formOf({ place, settings }: PlaceState): SpotForm {
  const { w, d, h } = loadOf(place, settings);
  return {
    w,
    d,
    h,
    high: settings.high ?? null,
    open: settings.closed === undefined,
    reason: settings.closed ?? "",
    condition:
      settings.condition === undefined ? "" : settings.condition || "ANY",
  };
}
/** The size and height the building plan has for a place. */
export const planForm = ({ load }: BoardPlace) => ({
  w: load.w,
  d: load.d,
  h: load.h,
  high: null,
});

/** Only what differs from what is set now. */
export function changesOf(
  { place, settings }: PlaceState,
  form: SpotForm,
): LimitsSet {
  const size = (value: number | null, plan: number, now: number | undefined) =>
    value === null || value === (now ?? plan)
      ? undefined
      : value === plan
        ? null
        : value;
  const changes: Record<string, string | number | null | undefined> = {
    palletWidthMm: size(form.w, place.load.w, settings.pw),
    palletDepthMm: size(form.d, place.load.d, settings.pd),
    palletHeightMm: size(form.h, place.load.h, settings.ph),
    stackHigh: form.high === (settings.high ?? null) ? undefined : form.high,
    closedReason: form.open
      ? settings.closed === undefined
        ? undefined
        : null
      : form.reason.trim() === settings.closed
        ? undefined
        : form.reason.trim(),
    condition:
      form.condition === formOf({ place, settings, seats: [] }).condition
        ? undefined
        : form.condition || null,
  };
  return Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  ) as LimitsSet;
}

/** Every position of an empty place, to draw how such pallets would stand. */
export const allSeats = (fit: Fit, heightMm: number) =>
  Array.from({ length: roomFor(fit) }, (_, i) => ({
    c: i % positionsOf(fit),
    l: Math.floor(i / positionsOf(fit)),
    heightMm,
  }));
