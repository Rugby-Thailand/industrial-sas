/** The boxes of one place: its pad, then the pallets on it. */
import type { LayoutPlace } from "../../../../convex/model/storageMap/language";
import type { Turn } from "../../../../convex/model/storageMap/shape";
import {
  hasBoards,
  isStaging,
  positionsOf,
  seatOrigin,
  type Fit,
} from "../../../../convex/model/stock/fit";
import { PAINT, type BoxList, type Paint } from "./boxes";
import { drawShelving } from "./buildingBoxes";
import type { Box, FloorAt } from "./geometry";
import { fullnessStep, strongest } from "./looks";
import type { Palette, Rgb } from "./palette";
import type { MapMode, MapPallet, MapPlaceLook, MapPoint } from "./types";

/** Height of a pallet nobody measured yet. */
const USUAL_HEIGHT_MM = 1200;

export interface PlaceNode {
  readonly index: number;
  readonly place: LayoutPlace;
  /** Index of all levels of its rack bay, itself included. */
  readonly bay: readonly number[];
  /** Its rack runs along the depth of the floor. */
  readonly down: boolean;
  look: MapPlaceLook;
  fit: Fit;
  visible: boolean;
  turn: Turn | undefined;
  /** What a click on this place hits, before the turn. */
  box: Box;
  middle: MapPoint;
  /** Its boxes in the list. */
  first: number;
  size: number;
  standing: { readonly pallet: MapPallet; readonly box: Box }[];
}

export interface PlaceTarget {
  readonly boxes: BoxList;
  readonly palette: Palette;
  readonly mode: MapMode;
  /** Seen from above: a rack bay is one bar for all its levels. */
  readonly plan: boolean;
  readonly fullPercent: number;
}

/** Drawn height of a pallet: never through the level above it. */
export const drawnHeight = (
  place: Pick<LayoutPlace, "h">,
  fit: Fit,
  heightMm: number | null,
) =>
  Math.min(
    (heightMm ?? USUAL_HEIGHT_MM) / 1000,
    (place.h / 1000 - 0.1) / fit.up,
  );

/** Where a position lies on the map, before the turn. */
export function seatOnMap(
  place: LayoutPlace,
  fit: Fit,
  c: number,
  at: Pick<FloorAt, "x" | "y">,
) {
  const corner = seatOrigin(place, fit, c);
  return {
    x: at.x + (place.x + corner.x) / 1000,
    y: at.y + (place.y + corner.y) / 1000,
    w: fit.pw / 1000,
    d: fit.pd / 1000,
  };
}

/**
 * Pallets in drawing order, lowest first. When the place shrank under them
 * they are drawn on the positions there are; the data stays as it is.
 */
export function seated(look: MapPlaceLook, fit: Fit) {
  if (look.hidden) return [];
  const positions = Math.max(1, positionsOf(fit));
  const list = look.pallets
    .map((pallet) => ({ pallet, c: pallet.seat.c, l: pallet.seat.l }))
    .sort((a, b) => a.l - b.l || a.c - b.c);
  if (list.every(({ c, l }) => c < positions && l < fit.up)) return list;
  return list.slice(0, positions * fit.up).map(({ pallet }, i) => ({
    pallet,
    c: i % positions,
    l: Math.floor(i / positions),
  }));
}

/** All levels of a rack bay together. */
export function bayTotals(looks: readonly MapPlaceLook[]) {
  const total = { capacity: 0, stored: 0, planned: 0, waiting: 0 };
  for (const look of looks) {
    total.capacity += look.capacity;
    total.stored += look.stored;
    total.planned += look.planned;
    total.waiting += look.waiting;
  }
  return total;
}

function padColour(
  node: PlaceNode,
  bay: readonly MapPlaceLook[] | null,
  { palette, mode, plan, fullPercent }: PlaceTarget,
): Rgb {
  const { surface, tone } = palette;
  const { look, place } = node;
  if (look.closed) return surface.closed;
  if (look.hidden) return tone.reserved;
  if (mode === "fullness") {
    if (!bay) return look.tone === "none" ? surface.pad : tone[look.tone];
    const { stored, planned, capacity } = bayTotals(bay);
    const share = capacity ? (stored + planned) / capacity : 0;
    return tone[`full-${fullnessStep(share, fullPercent)}`];
  }
  if (mode !== "stock" && plan) {
    const heat = bay ? strongest(bay.map((level) => level.tone)) : look.tone;
    if (heat !== "none") return tone[heat];
  }
  if (isStaging(place)) return surface.waitingPad;
  return hasBoards(place) ? surface.shelfPad : surface.pad;
}

/** One bar for a rack bay: how much of all its levels is taken. */
function drawBayBar(
  { boxes, palette }: PlaceTarget,
  looks: readonly MapPlaceLook[],
  { x, y, w, d }: { x: number; y: number; w: number; d: number },
  ground: number,
  down: boolean,
) {
  const { capacity, stored, planned, waiting } = bayTotals(looks);
  if (!capacity || looks.some((look) => look.hidden)) return;
  const inset = 0.05;
  const W = w - 2 * inset;
  const D = d - 2 * inset;
  let from = 0;
  const parts: [number, Rgb][] = [
    [stored - waiting, palette.tone.stored],
    [waiting, palette.tone.out],
    [planned, palette.tone.reserved],
  ];
  for (const [count, colour] of parts) {
    const share = count / capacity;
    if (share > 0)
      boxes.add(
        x + inset + (down ? 0 : W * from),
        y + inset + (down ? D * from : 0),
        ground + 0.05,
        down ? W : W * share,
        down ? D * share : D,
        0.02,
        colour,
        0.2,
        PAINT.goods,
      );
    from += share;
  }
}

const palletPaint = (pallet: MapPallet, shelf: boolean): [Paint, number] => {
  if (pallet.tone === "reserved") return [PAINT.goods, 0.55];
  if (pallet.tone === "hold" || pallet.tone === "expiry-3")
    return [PAINT.striped, 0.28];
  return [shelf ? PAINT.goods : PAINT.pallet, 0.28];
};

export function drawPlace(
  to: PlaceTarget,
  node: PlaceNode,
  at: FloorAt,
  bayLooks: readonly MapPlaceLook[],
) {
  const { boxes, palette, mode, plan } = to;
  const { place, look, fit } = node;
  const { rack = false, level } = place;
  const x = at.x + place.x / 1000;
  const y = at.y + place.y / 1000;
  const w = place.w / 1000;
  const d = place.d / 1000;
  const z = at.z + place.z / 1000 + (rack && level > 1 ? 0 : 0.02);
  node.standing = [];
  node.box = [x, y, z, x + w, y + d, z + 0.9];
  // From above only the lowest level of a rack is there.
  if (plan && level > 1) return;

  const inset = rack ? 0.03 : 0.04;
  const pad = {
    x: x + inset,
    y: y + inset,
    w: w - 2 * inset,
    d: d - 2 * inset,
  };
  const bay = plan && rack ? bayLooks : null;
  const paint = look.closed
    ? PAINT.hatched
    : mode === "stock"
      ? PAINT.solid
      : PAINT.tintedPad;
  boxes.add(
    pad.x,
    pad.y,
    bay ? at.z + 0.02 : z,
    pad.w,
    pad.d,
    0.025,
    padColour(node, bay, to),
    rack && !bay ? 0.3 : 0.5,
    paint,
  );
  if (bay) {
    if (mode === "stock") drawBayBar(to, bay, pad, at.z, node.down);
    return;
  }

  const shelf = hasBoards(place);
  const board = shelf ? place.h / 1000 / fit.up : 0;
  let high = 0.03;
  if (shelf && !plan) {
    drawShelving(to, { ...pad, z, h: place.h / 1000 }, fit.up);
    high = place.h / 1000;
  }
  const tops = new Map<number, number>();
  for (const { pallet, c, l } of seated(look, fit)) {
    const seat = seatOnMap(place, fit, c, at);
    const below = tops.get(c) ?? 0;
    const bottom = shelf ? z + 0.1 + l * board : z + 0.03 + below;
    const height = drawnHeight(place, fit, pallet.sizeMm.h);
    const [how, edge] = palletPaint(pallet, shelf);
    boxes.pallet = pallet;
    boxes.add(
      seat.x,
      seat.y,
      bottom,
      seat.w,
      seat.d,
      height,
      pallet.tone === "none" ? palette.tone.stored : palette.tone[pallet.tone],
      edge,
      how,
    );
    boxes.pallet = null;
    node.standing.push({
      pallet,
      box: [
        seat.x,
        seat.y,
        bottom,
        seat.x + seat.w,
        seat.y + seat.d,
        bottom + height,
      ],
    });
    tops.set(c, below + height);
    high = Math.max(high, below + height + 0.03);
  }
  node.box = [x, y, z, x + w, y + d, z + (rack ? Math.max(high, 0.9) : high)];
}
