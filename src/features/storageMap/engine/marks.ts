/** What a task draws over the map: arrows, the walking route, ghosts, pins. */
import {
  fitLoad,
  hasBoards,
  loadOf,
  type Fit,
} from "../../../../convex/model/stock/fit";
import { project, type Lens } from "./camera";
import type { Ink } from "./ink";
import type { MapModel } from "./model";
import type { GlassBox } from "./painter";
import { cornersOn, type FloorPoint } from "./picking";
import { drawnHeight, seatOnMap, type PlaceNode } from "./placeBoxes";
import type {
  MapArrow,
  MapGhosts,
  MapLabels,
  MapPoint,
  MapRoute,
} from "./types";

/** The middle of the top of a place, where arrows and numbers go. */
const topOf = (lens: Lens, { middle, box }: PlaceNode) =>
  project(lens, middle[0], middle[1], lens.depth < 0.5 ? box[2] : box[5]);

export function drawArrows(
  ink: Ink,
  model: MapModel,
  lens: Lens,
  arrows: readonly MapArrow[],
) {
  const seen = new Set<string>();
  const { css } = ink.palette;
  for (const { from, to, kind } of arrows) {
    const key = `${from}>${to}`;
    const a = model.nodeOf(from);
    const b = model.nodeOf(to);
    // Ten pallets between the same places are one arrow.
    if (seen.has(key) || !a?.visible || !b?.visible) continue;
    seen.add(key);
    const p = topOf(lens, a);
    const q = topOf(lens, b);
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length < 12) continue;
    const bend: MapPoint = [
      (p[0] + q[0]) / 2,
      (p[1] + q[1]) / 2 - Math.min(70, length * 0.3),
    ];
    const angle = Math.atan2(q[1] - bend[1], q[0] - bend[0]);
    const planning = kind === "planning";
    ink.line(2.2, planning ? css.pick : css.move, (g) => {
      g.setLineDash(planning ? [] : [7, 5]);
      g.beginPath();
      g.moveTo(...p);
      g.quadraticCurveTo(...bend, ...q);
      g.stroke();
      g.setLineDash([]);
      ink.path([
        q,
        [
          q[0] - 11 * Math.cos(angle - 0.45),
          q[1] - 11 * Math.sin(angle - 0.45),
        ],
        [
          q[0] - 11 * Math.cos(angle + 0.45),
          q[1] - 11 * Math.sin(angle + 0.45),
        ],
      ]);
      g.closePath();
      g.fill();
    });
  }
}

/** The way to walk, with a number at each stop. */
export function drawRoute(
  ink: Ink,
  model: MapModel,
  lens: Lens,
  route: MapRoute,
) {
  if (route.stops.length < 2) return;
  const { css } = ink.palette;
  for (const { floor, points } of route.legs) {
    if (!model.shows(floor)) continue;
    const at = model.floorAt(floor);
    const line = points.map(([x, y]) =>
      project(lens, at.x + x, at.y + y, at.z + 0.05),
    );
    ink.line(3, css.pick, (g) => {
      g.lineCap = "round";
      ink.path(line);
      g.stroke();
      g.lineCap = "butt";
    });
  }
  // Stops that stand close together share one mark, such as 1–4.
  const radius = ink.phone ? 10 : 12;
  const size = radius + 1;
  const marks: {
    x: number;
    y: number;
    done: boolean;
    first: number;
    last: number;
  }[] = [];
  route.stops.forEach((code, i) => {
    const node = model.nodeOf(code);
    if (!node?.visible) return;
    const [x, top] = topOf(lens, node);
    const y = top - (lens.depth < 0.5 ? 0 : 20);
    const done = route.done?.has(code) === true;
    const before = marks.at(-1);
    if (
      before &&
      before.last === i &&
      before.done === done &&
      Math.hypot(before.x - x, before.y - y) < radius * 1.5
    )
      before.last = i + 1;
    else marks.push({ x, y, done, first: i + 1, last: i + 1 });
  });
  for (const { x, y, done, first, last } of marks) {
    const text = first === last ? String(first) : `${first}–${last}`;
    const width = Math.max(radius * 2, ink.measure(text, size, true) + 10);
    ink.plate(x, y, width, radius * 2, radius, done ? css.quiet : css.pick);
    ink.g.lineWidth = 2;
    ink.g.strokeStyle = css.halo;
    ink.g.stroke();
    ink.text(text, x, y + 0.5, { size, colour: css.halo, bold: true });
    ink.take(x, y, width + 4, radius * 2 + 4);
  }
}

/** Where the chosen pallets will stand. */
function ghostBoxes(model: MapModel, ghosts: MapGhosts): GlassBox[] {
  const node = model.nodeOf(ghosts.code);
  if (!node?.visible) return [];
  const { place, turn, box } = node;
  if (model.view.plan && place.rack) {
    const [x0, y0, z0, x1, y1] = box;
    return [{ box: [x0, y0, z0, x1, y1, z0 + 0.3], turn }];
  }
  const fit: Fit = ghosts.settings
    ? fitLoad(place, loadOf(place, ghosts.settings))
    : node.fit;
  const at = model.floorAt(place.floor);
  const tops = new Map<number, number>();
  if (!ghosts.settings)
    for (const { pallet, box: standing } of node.standing) {
      const { c } = pallet.seat;
      tops.set(c, Math.max(tops.get(c) ?? 0, standing[5] - box[2] - 0.03));
    }
  const board = place.h / 1000 / fit.up;
  return [...ghosts.seats]
    .sort((a, b) => a.l - b.l)
    .map(({ c, l, heightMm }) => {
      const seat = seatOnMap(place, fit, c, at);
      const height = drawnHeight(place, fit, heightMm);
      const below = tops.get(c) ?? 0;
      const bottom = hasBoards(place)
        ? box[2] + 0.1 + l * board
        : box[2] + 0.03 + below;
      tops.set(c, below + height);
      return {
        box: [
          seat.x,
          seat.y,
          bottom,
          seat.x + seat.w,
          seat.y + seat.d,
          // Of a size being tried, each level has to show.
          bottom + height - (ghosts.settings ? 0.03 : 0),
        ],
        turn,
      };
    });
}

/** Ghost pallets, or the selected place up to its height limit. */
export function glassBoxes(
  model: MapModel,
  lens: Lens,
  selected: PlaceNode | undefined,
  ghosts: MapGhosts | null,
): GlassBox[] {
  if (ghosts) return ghostBoxes(model, ghosts);
  if (!selected?.visible || lens.depth <= 0.05) return [];
  const [x0, y0, z0, x1, y1] = selected.box;
  const top = z0 + selected.place.h / 1000 - 0.03;
  return [{ box: [x0, y0, z0, x1, y1, top], turn: selected.turn }];
}

/** The name of the selected place, or of the one under the pointer. */
export function drawPin(
  ink: Ink,
  model: MapModel,
  lens: Lens,
  node: PlaceNode,
  fill: string,
  glass: readonly GlassBox[],
) {
  if (!node.visible) return;
  const flat = lens.depth < 0.5;
  const { place, box, middle, look } = node;
  const top = Math.max(box[5], ...glass.map((ghost) => ghost.box[5]));
  const [x, y] = project(lens, middle[0], middle[1], flat ? box[2] : top);
  const { phone } = ink;
  ink.pill(
    model.shortName(place.floor, flat && place.bay ? place.bay : look.name),
    x,
    y - (flat ? 0 : 18),
    {
      size: phone ? 12 : 13,
      height: phone ? 20 : 24,
      pad: phone ? 12 : 18,
      fill,
    },
  );
}

/** The pallet that a row in a list points at. */
export function drawOutline(ink: Ink, lens: Lens, { box, turn }: GlassBox) {
  const corners = cornersOn(box, turn);
  const ring = (z: number) => corners.map(([x, y]) => project(lens, x, y, z));
  const low = ring(box[2]);
  const high = ring(box[5]);
  ink.line(2.5, ink.palette.css.pick, (g) => {
    ink.path(high);
    g.closePath();
    if (lens.depth > 0.1) {
      low.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
      g.closePath();
      low.forEach((p, i) => {
        g.moveTo(...p);
        g.lineTo(...high[i]!);
      });
    }
    g.stroke();
  });
}

/** Find a pallet that stands on the shown floors. */
export function standingBox(
  model: MapModel,
  palletId: string,
): GlassBox | null {
  const at = model.boxes.pallets.findIndex((pallet) => pallet?.id === palletId);
  const node = at < 0 ? undefined : model.nodes[model.boxes.owners[at]!];
  const found = node?.standing.find(({ pallet }) => pallet.id === palletId);
  return node && found ? { box: found.box, turn: node.turn } : null;
}

export function drawSelectBox(ink: Ink, [x0, y0, x1, y1]: ScreenBox) {
  const { g, palette } = ink;
  g.fillStyle = g.strokeStyle = palette.css.pick;
  g.globalAlpha = 0.12;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  g.globalAlpha = 1;
  g.lineWidth = 1.5;
  g.strokeRect(x0, y0, x1 - x0, y1 - y0);
}
export type ScreenBox = readonly [
  left: number,
  top: number,
  right: number,
  bottom: number,
];

export const tapeLength = (points: readonly FloorPoint[]) =>
  points.length > 1
    ? Math.hypot(points[1]!.x - points[0]!.x, points[1]!.y - points[0]!.y)
    : null;

export function drawTape(
  ink: Ink,
  lens: Lens,
  labels: MapLabels,
  points: readonly FloorPoint[],
) {
  const { g, palette } = ink;
  const ends = points.map(({ x, y, z }) => project(lens, x, y, z + 0.04));
  if (ends.length > 1)
    ink.line(2, palette.css.pick, () => {
      ink.path(ends);
      g.stroke();
    });
  for (const [x, y] of ends) {
    ink.plate(x, y, 9, 9, 4.5, palette.css.pick);
    g.lineWidth = 2;
    g.strokeStyle = palette.css.halo;
    g.stroke();
  }
  const metres = tapeLength(points);
  if (metres === null) return;
  const [a, b] = [ends[0]!, ends[1]!];
  ink.pill(
    labels.metres(metres, 2),
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2 - 18,
    {
      size: 13,
      height: 24,
      pad: 16,
      fill: palette.css.pick,
      inside: [16, 16],
    },
  );
}
