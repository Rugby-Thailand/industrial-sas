/**
 * How stock looks on the map: the tone of every place and pallet for each way
 * of colouring, and what the legend counts. The legend is also the filter.
 */
import type {
  BoardPallet,
  PlaceState,
  SeatedPallet,
} from "../../../../convex/model/stock/board";
import { fitOf, roomFor } from "../../../../convex/model/stock/fit";
import type {
  LegendKey,
  MapMode,
  MapPallet,
  MapPlaceLook,
  MapTone,
} from "./types";

const DAY_MS = 86_400_000;
export const DEFAULT_FULL_PERCENT = 95;
/** From here a place is nearly full, unless "full" itself is set lower. */
const NEARLY_FULL = 0.85;

export interface LookRules {
  readonly mode: MapMode;
  /** Milliseconds, for the days in stock. */
  readonly now: number;
  /** ISO day at the warehouse, for expiry. */
  readonly today: string;
  /** From this share a place is full. */
  readonly fullPercent: number;
  /** From this many days a pallet is old. */
  readonly oldDays: number;
  /** Expires soon: within this many days. */
  readonly soonDays: number;
}

export interface PlaceNotes {
  readonly id?: string | null | undefined;
  readonly name?: string | undefined;
  /** Somebody reported a problem here. */
  readonly issue?: boolean | undefined;
  /** Blind count: not counted yet, so its pallets must not be seen. */
  readonly hidden?: boolean | undefined;
}

type Step<N extends number> = N;

/** Empty, under half, half or more, nearly full, full. */
export function fullnessStep(
  share: number,
  fullPercent = DEFAULT_FULL_PERCENT,
): Step<0 | 1 | 2 | 3 | 4> {
  const full = fullPercent / 100;
  if (share <= 0) return 0;
  if (share < 0.5) return 1;
  if (share < Math.min(NEARLY_FULL, full)) return 2;
  return share < full ? 3 : 4;
}

/** Thirds of the "old" setting, then old. */
export function ageStep(days: number, oldDays: number): Step<0 | 1 | 2 | 3> {
  if (days >= oldDays) return 3;
  if (days >= (oldDays * 2) / 3) return 2;
  return days >= oldDays / 3 ? 1 : 0;
}

export const daysInStock = (since: number, now: number) =>
  Math.max(0, Math.floor((now - since) / DAY_MS));

/** Days until a pallet expires, below zero when it has. Null without a date. */
export const daysLeft = (expires: string | undefined, today: string) =>
  expires === undefined
    ? null
    : Math.round((Date.parse(expires) - Date.parse(today)) / DAY_MS);

/** No date, later, soon, expired. */
export function expiryStep(
  left: number | null,
  soonDays: number,
): Step<0 | 1 | 2 | 3> {
  if (left === null) return 0;
  if (left < 0) return 3;
  return left <= soonDays ? 2 : 1;
}

function toneOf(
  seat: SeatedPallet,
  rules: LookRules,
  fullness: MapTone,
): MapTone {
  if (rules.mode === "fullness") return fullness;
  if (seat.state !== "stored") return "reserved";
  const pallet: BoardPallet = seat.pallet;
  if (rules.mode === "age")
    return `age-${ageStep(daysInStock(pallet.since, rules.now), rules.oldDays)}`;
  if (rules.mode === "expiry")
    return `expiry-${expiryStep(daysLeft(pallet.expires, rules.today), rules.soonDays)}`;
  if (pallet.hold !== undefined) return "hold";
  return pallet.shipmentId === undefined ? "stored" : "out";
}

/** The highest step wins, so one old pallet colours its place. */
export function strongest(tones: Iterable<MapTone>): MapTone {
  let best: MapTone = "none";
  for (const tone of tones)
    if (/-\d$/.test(tone) && (best === "none" || tone > best)) best = tone;
  return best;
}

/** What the map shows for one place. */
export function lookOf(
  state: PlaceState,
  rules: LookRules,
  notes: PlaceNotes = {},
): MapPlaceLook {
  const { place, settings, seats } = state;
  const capacity = roomFor(fitOf(place, settings));
  const fullness: MapTone = `full-${fullnessStep(
    capacity ? Math.min(1, seats.length / capacity) : 0,
    rules.fullPercent,
  )}`;
  const pallets = seats.map((seat): MapPallet => {
    const { pallet, state: standing, c, l } = seat;
    return {
      id: pallet.id,
      code: pallet.code,
      seat: { c, l },
      state: standing,
      sizeMm: { w: pallet.w, d: pallet.d, h: pallet.h },
      tone: toneOf(seat, rules, fullness),
      dim: false,
    };
  });
  const here = seats.filter((seat) => seat.state === "stored");
  return {
    id: notes.id === undefined ? place.id : notes.id,
    name: notes.name ?? place.code,
    capacity,
    stored: here.length,
    planned: seats.length - here.length,
    waiting: here.filter(({ pallet }) => pallet.shipmentId !== undefined)
      .length,
    closed: settings.closed !== undefined,
    counting: state.counting === true,
    held: here.some(({ pallet }) => pallet.hold !== undefined),
    issue: notes.issue === true,
    hidden: notes.hidden,
    settings,
    pallets,
    tone:
      rules.mode === "fullness"
        ? fullness
        : strongest(pallets.map((pallet) => pallet.tone)),
  };
}

export interface LegendEntry {
  readonly key: LegendKey;
  readonly count: number;
}

const LEGEND: Readonly<Record<MapMode, readonly LegendKey[]>> = {
  stock: ["empty", "stored", "reserved", "out", "hold", "closed"],
  fullness: ["full-0", "full-1", "full-2", "full-3", "full-4"],
  age: ["age-0", "age-1", "age-2", "age-3"],
  expiry: ["expiry-3", "expiry-2", "expiry-1", "expiry-0"],
};
/** Left out of the legend while nothing on the floor has them. */
const ONLY_WHEN_USED: ReadonlySet<LegendKey> = new Set([
  "out",
  "hold",
  "closed",
]);

/** Does this place belong to a legend entry? A place can belong to several. */
export function placeMatches(look: MapPlaceLook, key: LegendKey) {
  if (look.hidden) return key === "closed" && look.closed;
  if (key === "empty") return look.pallets.length === 0;
  if (key === "closed") return look.closed;
  if (key === "stored") return look.stored > 0;
  if (key === "reserved") return look.planned > 0;
  if (key.startsWith("full-")) return look.tone === key;
  return look.pallets.some((pallet) => pallet.tone === key);
}

/** In a place that matches: is this one of the pallets meant? */
export const palletMatches = (pallet: MapPallet, key: LegendKey) =>
  key === "out" || key === "hold" || /^(age|expiry)-/.test(key)
    ? pallet.tone === key
    : true;

/** What the legend shows for the places of the floors on the map. */
export function legendOf(
  looks: Iterable<MapPlaceLook>,
  mode: MapMode,
): LegendEntry[] {
  const counts = new Map(LEGEND[mode].map((key) => [key, 0]));
  for (const look of looks)
    for (const key of LEGEND[mode])
      if (placeMatches(look, key)) counts.set(key, counts.get(key)! + 1);
  return [...counts]
    .filter(([key, count]) => count > 0 || !ONLY_WHEN_USED.has(key))
    .map(([key, count]) => ({ key, count }));
}
