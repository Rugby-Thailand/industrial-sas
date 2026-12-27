/**
 * What fits in a place, and why something does not. The map uses these rules
 * to light up places; the server runs the same ones before it writes.
 * Every place has its own pallet size and stacking.
 */
import type { Load } from "../storageMap/language";
import {
  conditionAt,
  type BoardPallet,
  type BoardPlace,
  type PlaceSettings,
  type PlaceState,
  type Seat,
  type SeatedPallet,
} from "./board";

/** Air beside a pallet, so a person can put it down. */
export const AIR_MM = 70;
/** A rack is a little deeper than the pallet that sticks out of it. */
const RACK_OVERHANG_MM = 60;
/** Beam above a rack level. */
const RACK_BEAM_MM = 100;
/** Rounding of a height that was divided over levels. */
const SLACK_MM = 0.5;

export interface Fit {
  readonly cols: number;
  readonly rows: number;
  /** The pallet as it stands: width across, depth back. */
  readonly pw: number;
  readonly pd: number;
  /** As many as the height allows, and as many as may stand there. */
  readonly max: number;
  readonly up: number;
}

type FitPlace = Pick<BoardPlace, "w" | "d" | "h" | "rack">;

/** A shelf has a board for every level, so nothing stands on a pallet. */
export const hasBoards = (place: Pick<BoardPlace, "use">) =>
  place.use === "shelf";
/** Only goods that are booked or fetched to leave may stand here. */
export const isStaging = (place: Pick<BoardPlace, "use">) =>
  place.use === "out";

/** What was set for this place, else what the plan says. */
export const loadOf = (
  place: Pick<BoardPlace, "load">,
  settings: PlaceSettings = {},
): Load => ({
  w: settings.pw ?? place.load.w,
  d: settings.pd ?? place.load.d,
  h: settings.ph ?? place.load.h,
  high: settings.high ?? place.load.high,
  // The way they stand belongs to the pallet size in the plan.
  ...(place.load.grid && !settings.pw && !settings.pd
    ? { grid: place.load.grid }
    : {}),
});

/** Columns, rows and levels for one pallet size, the better way round. */
export function fitLoad(place: FitPlace, load: Load): Fit {
  const lay = (pw: number, pd: number) => ({
    cols: Math.floor(place.w / (pw + AIR_MM)),
    rows: Math.floor(
      (place.d + (place.rack ? RACK_OVERHANG_MM : 0)) / (pd + AIR_MM),
    ),
    pw,
    pd,
  });
  const max = Math.max(1, Math.floor(place.h / load.h));
  const up = place.rack ? 1 : Math.min(Math.max(load.high || max, 1), max);
  if (load.grid)
    return {
      cols: load.grid[0],
      rows: load.grid[1],
      pw: load.w,
      pd: load.d,
      max,
      up: Math.min(Math.max(load.high || max, 1), max),
    };
  const straight = lay(load.w, load.d);
  const across = lay(load.d, load.w);
  return {
    ...(across.cols * across.rows > straight.cols * straight.rows
      ? across
      : straight),
    max,
    up,
  };
}

export const fitOf = (place: BoardPlace, settings?: PlaceSettings) =>
  fitLoad(place, loadOf(place, settings));

/** Positions on the floor of the place. */
export const positionsOf = (fit: Fit) => fit.cols * fit.rows;
export const roomFor = (fit: Fit) => positionsOf(fit) * fit.up;

/** The height one level may take. */
export const levelHeight = (place: Pick<BoardPlace, "h" | "rack">, fit: Fit) =>
  place.rack ? place.h - RACK_BEAM_MM : place.h / fit.up;

/** Positions are counted along the width first. */
const cellOf = (fit: Fit, c: number) => ({
  col: c % Math.max(1, fit.cols),
  row: Math.floor(c / Math.max(1, fit.cols)),
});

/**
 * The bottom-left corner of a pallet on a position inside the place. Every
 * position has an equal share of the place and the pallet stands in the middle
 * of it, so one that is a little wider than planned (`roomIn`) neither reaches
 * into the next position nor past the edge.
 */
export function seatOrigin(
  place: FitPlace,
  fit: Fit,
  c: number,
  size: { readonly w: number; readonly d: number } = { w: fit.pw, d: fit.pd },
) {
  const { col, row } = cellOf(fit, c);
  const middle = (length: number, parts: number, part: number, side: number) =>
    Math.max(
      0,
      Math.round(((part + 0.5) * length) / Math.max(1, parts) - side / 2),
    );
  return {
    x: middle(place.w, fit.cols, col, size.w),
    y: middle(place.d, fit.rows, row, size.d),
  };
}

export type ClashReason =
  | { readonly code: "STACKS_TOO_HIGH"; readonly high: number }
  | {
      readonly code: "TOO_MANY_STACKS";
      readonly stacks: number;
      readonly fits: number;
    }
  | {
      readonly code: "PALLET_TOO_HIGH";
      readonly pallet: string;
      readonly height: number;
      readonly level: number;
    };

/** Why today's pallets would not fit with another size or stacking. */
export function clashOf(
  place: BoardPlace,
  seats: readonly SeatedPallet[],
  fit: Fit,
): ClashReason | null {
  if (!seats.length) return null;
  const tops = new Map<number, number>();
  for (const { c, l } of seats) tops.set(c, Math.max(tops.get(c) ?? 0, l + 1));
  const high = Math.max(...tops.values());
  if (high > fit.up) return { code: "STACKS_TOO_HIGH", high };
  const fits = positionsOf(fit);
  if (tops.size > fits)
    return { code: "TOO_MANY_STACKS", stacks: tops.size, fits };
  const level = levelHeight(place, fit);
  const tall = seats.find(({ pallet }) => (pallet.h ?? 0) > level + SLACK_MM);
  return tall
    ? {
        code: "PALLET_TOO_HIGH",
        pallet: tall.pallet.code,
        height: tall.pallet.h ?? 0,
        level,
      }
    : null;
}

/**
 * After a change of size: every stack on a position that still exists. Nobody
 * moved the pallets, so a stack keeps its row and its turn in it where it can,
 * also when that position has another number now, and takes the nearest free
 * one else. Returns the new column of each column that has to change.
 */
export function reseated(
  seats: readonly SeatedPallet[],
  before: Fit,
  after: Fit,
): ReadonlyMap<number, number> {
  const fits = positionsOf(after);
  const columns = [...new Set(seats.map(({ c }) => c))].sort((a, b) => a - b);
  // More stacks than positions, from before anybody asked: they stay.
  if (columns.length > fits) return new Map();
  const next = new Map<number, number>();
  const lost: number[] = [];
  for (const c of columns) {
    const { col, row } = cellOf(before, c);
    if (col < after.cols && row < after.rows)
      next.set(c, row * after.cols + col);
    else lost.push(c);
  }
  const free = new Set(Array.from({ length: fits }, (_, c) => c));
  for (const c of next.values()) free.delete(c);
  for (const c of lost) {
    const was = cellOf(before, c);
    const away = (to: number) => {
      const { col, row } = cellOf(after, to);
      return Math.hypot(col - was.col, row - was.row);
    };
    const near = [...free].reduce((a, b) => (away(b) < away(a) ? b : a));
    next.set(c, near);
    free.delete(near);
  }
  return new Map([...next].filter(([from, to]) => from !== to));
}

/**
 * Free positions, lowest level first. Nothing goes on top of a pallet that is
 * not there yet or is about to leave. A shelf offers every empty board.
 */
export function freeSeats(state: PlaceState): Seat[] {
  const { place, settings, seats } = state;
  const fit = fitOf(place, settings);
  const n = positionsOf(fit);
  const free: Seat[] = [];
  if (hasBoards(place)) {
    const used = new Set(seats.map(({ c, l }) => l * n + c));
    for (let i = 0; i < n * fit.up; i++)
      if (!used.has(i)) free.push({ c: i % n, l: Math.floor(i / n) });
    return free;
  }
  const top = new Array<number>(n).fill(0);
  for (const seat of seats)
    if (seat.c < n)
      top[seat.c] =
        seat.state !== "stored" || seat.move
          ? Infinity
          : Math.max(top[seat.c]!, seat.l + 1);
  for (let l = 0; l < fit.up; l++)
    for (let c = 0; c < n; c++) if (l >= top[c]!) free.push({ c, l });
  return free;
}

/** The pallet that stands directly on this one, if any. */
export const above = (state: PlaceState, seat: Seat) =>
  hasBoards(state.place)
    ? undefined
    : state.seats.find((other) => other.c === seat.c && other.l === seat.l + 1);

/** Everything that stands on this pallet, the highest first. */
export const allAbove = (state: PlaceState, seat: Seat) =>
  hasBoards(state.place)
    ? []
    : state.seats
        .filter((other) => other.c === seat.c && other.l > seat.l)
        .sort((a, b) => b.l - a.l);

export type Refusal =
  | { readonly code: "CLOSED"; readonly reason: string }
  | { readonly code: "COUNTING" }
  | { readonly code: "STAGING_ONLY" }
  | { readonly code: "ALREADY_HERE" }
  | {
      readonly code: "CONDITION";
      readonly needs: string;
      readonly has: string;
    }
  | { readonly code: "NOT_MEASURED"; readonly pallet: string }
  | { readonly code: "TOO_SMALL" }
  | { readonly code: "PALLET_TOO_WIDE"; readonly pallet: string }
  | {
      readonly code: "PALLET_TOO_HIGH";
      readonly pallet: string;
      readonly height: number;
      readonly level: number;
    }
  | { readonly code: "FULL" };

export type Room =
  | { readonly free: number; readonly refusal?: undefined }
  | { readonly free: 0; readonly refusal: Refusal };

const refuse = (refusal: Refusal): Room => ({ free: 0, refusal });

export type ComingPallet = Pick<
  BoardPallet,
  "id" | "code" | "productId" | "w" | "d" | "h" | "shipmentId" | "fetched"
>;

/**
 * May these pallets go to this place? `free` says for how many there is room;
 * a refusal says why there is none. `conditionOf` gives what a product needs.
 */
export function roomIn(
  state: PlaceState,
  pallets: readonly ComingPallet[],
  conditionOf: (productId: string) => string,
): Room {
  const { place, settings } = state;
  if (settings.closed !== undefined)
    return refuse({ code: "CLOSED", reason: settings.closed });
  if (state.counting) return refuse({ code: "COUNTING" });
  if (isStaging(place) && pallets.some((p) => !p.shipmentId && !p.fetched))
    return refuse({ code: "STAGING_ONLY" });
  if (pallets.some((p) => state.seats.some((s) => s.pallet.id === p.id)))
    return refuse({ code: "ALREADY_HERE" });
  const has = conditionAt(state);
  if (has)
    for (const p of pallets) {
      const needs = conditionOf(p.productId);
      if (needs && needs !== has)
        return refuse({ code: "CONDITION", needs, has });
    }
  const fit = fitOf(place, settings);
  if (!positionsOf(fit)) return refuse({ code: "TOO_SMALL" });
  const long = Math.max(fit.pw, fit.pd) + AIR_MM;
  const short = Math.min(fit.pw, fit.pd) + AIR_MM;
  const level = levelHeight(place, fit);
  for (const { code, w, d, h } of pallets) {
    if (w === null || d === null || h === null)
      return refuse({ code: "NOT_MEASURED", pallet: code });
    if (Math.max(w, d) > long || Math.min(w, d) > short)
      return refuse({ code: "PALLET_TOO_WIDE", pallet: code });
    if (h > level + SLACK_MM)
      return refuse({
        code: "PALLET_TOO_HIGH",
        pallet: code,
        height: h,
        level,
      });
  }
  const free = freeSeats(state).length;
  return free ? { free } : refuse({ code: "FULL" });
}

/**
 * Gives every stored pallet of a place its position. Pallets placed by the map
 * carry one; older rows only have their corner, so they get the nearest free
 * column, bottom pallets first. A position past the plan is still listed.
 */
export function seatsFor<
  P extends {
    readonly slot?: Seat | undefined;
    /** Corner inside the place, when known. */
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly z?: number | undefined;
    /** The key of the pallet it stands on. */
    readonly on?: string | undefined;
    readonly key: string;
  },
>(place: BoardPlace, fit: Fit, rows: readonly P[]): Map<string, Seat> {
  const seats = new Map<string, Seat>();
  const taken = new Set<string>();
  const put = (key: string, seat: Seat) => {
    seats.set(key, seat);
    taken.add(`${seat.c}|${seat.l}`);
  };
  for (const row of rows) if (row.slot) put(row.key, row.slot);
  const left = rows
    .filter((row) => !row.slot)
    .sort((a, b) => (a.z ?? 0) - (b.z ?? 0) || (a.key < b.key ? -1 : 1));
  const n = Math.max(1, positionsOf(fit));
  for (const row of left) {
    const below = row.on === undefined ? undefined : seats.get(row.on);
    if (below) {
      let l = below.l + 1;
      while (taken.has(`${below.c}|${l}`)) l++;
      put(row.key, { c: below.c, l });
      continue;
    }
    let best: Seat | undefined;
    let distance = Infinity;
    for (let c = 0; c < n; c++) {
      if (taken.has(`${c}|0`)) continue;
      const at = seatOrigin(place, fit, c);
      const away =
        row.x === undefined || row.y === undefined
          ? c
          : Math.hypot(at.x - row.x, at.y - row.y);
      if (away < distance) {
        distance = away;
        best = { c, l: 0 };
      }
    }
    // More stands here than the plan has room for: go on past the last one.
    for (let l = 0; !best; l++)
      for (let c = 0; c < n && !best; c++)
        if (l > 0 && !taken.has(`${c}|${l}`)) best = { c, l };
    put(row.key, best);
  }
  return seats;
}
