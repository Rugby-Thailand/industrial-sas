/** What a task draws over the map: arrows, the walking route, ghosts, pins. */
import {
  fitLoad,
  hasBoards,
  loadOf,
  type Fit,
} from "../../../../convex/model/stock/fit";
import { project, type Lens } from "./camera";
import { clamp, facesOf } from "./geometry";
import type { Ink } from "./ink";
import type { MapModel } from "./model";
import { light, lit, WOOD, type GlassBox } from "./painter";
import { blendRgb, cssOf, type Rgb } from "./palette";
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
  const radius = ink.phone ? 10 : 12;
  const size = radius + 1;
  const stops = route.stops.flatMap((code, i) => {
    const node = model.nodeOf(code);
    if (!node?.visible) return [];
    const [x, top] = topOf(lens, node);
    const y = top - (lens.depth < 0.5 ? 0 : 20);
    return [{ x, y, n: i + 1, done: route.done?.has(code) === true }];
  });
  const marks = stopMarks(stops, radius * 2, ink, (text) =>
    Math.max(radius * 2, ink.measure(text, size, true) + 10),
  );
  for (const { text, x, y, width, done } of marks) {
    ink.plate(x, y, width, radius * 2, radius, done ? css.quiet : css.pick);
    ink.g.lineWidth = 2;
    ink.g.strokeStyle = css.halo;
    ink.g.stroke();
    ink.text(text, x, y + 0.5, { size, colour: css.halo, bold: true });
    ink.take(x, y, width + 4, radius * 2 + 4);
  }
}

interface Stop {
  readonly x: number;
  readonly y: number;
  readonly n: number;
  readonly done: boolean;
}
/** Between two marks, and between a mark and the edge of the picture. */
const APART = 3;

/**
 * Where the numbers of the stops go. Stops that follow each other and stand
 * close share one mark, such as 1–4. A mark that would cover another one makes
 * room for it, and one at the edge stays whole.
 */
export function stopMarks(
  stops: readonly Stop[],
  height: number,
  picture: { readonly width: number; readonly height: number },
  widthOf: (text: string) => number,
) {
  const runs: { from: Stop; last: number }[] = [];
  for (const stop of stops) {
    const run = runs.at(-1);
    if (
      run?.last === stop.n - 1 &&
      run.from.done === stop.done &&
      Math.hypot(run.from.x - stop.x, run.from.y - stop.y) < height + APART
    )
      run.last = stop.n;
    else runs.push({ from: stop, last: stop.n });
  }
  const step = height + APART;
  const marks: {
    readonly text: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly done: boolean;
  }[] = [];
  for (const { from, last } of runs) {
    const text = last === from.n ? String(from.n) : `${from.n}–${last}`;
    const width = widthOf(text);
    // A stop outside the picture is not drawn at its edge: it is not there.
    const near = (at: number, size: number, most: number) =>
      at < -size || at > most + size
        ? at
        : clamp(at, size / 2 + APART, most - size / 2 - APART);
    const covers = (x: number, y: number) =>
      marks.some(
        (mark) =>
          Math.abs(mark.x - x) < (mark.width + width) / 2 + APART - 1 &&
          Math.abs(mark.y - y) < height + APART - 1,
      );
    const spots = [0, 1, 2].flatMap((far): [number, number][] =>
      far
        ? [
            [0, -step * far],
            [0, step * far],
            [(width + APART) * far, 0],
            [-(width + APART) * far, 0],
          ]
        : [[0, 0]],
    );
    const at = spots
      .map(
        ([dx, dy]) =>
          [
            near(from.x + dx, width, picture.width),
            near(from.y + dy, height, picture.height),
          ] as const,
      )
      .find(([x, y]) => !covers(x, y));
    marks.push({
      text,
      x: at?.[0] ?? near(from.x, width, picture.width),
      y: at?.[1] ?? near(from.y, height, picture.height),
      width,
      done: from.done,
    });
  }
  return marks;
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
  sticker?: string,
) {
  if (!node.visible) return;
  const flat = lens.depth < 0.5;
  const { place, box, middle, look } = node;
  const top = Math.max(box[5], ...glass.map((ghost) => ghost.box[5]));
  const [x, y] = project(lens, middle[0], middle[1], flat ? box[2] : top);
  const { phone } = ink;
  ink.pill(
    [
      model.shortName(place.floor, flat && place.bay ? place.bay : look.name),
      sticker,
    ]
      .filter(Boolean)
      .join(" · "),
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

/**
 * The pallet that is open, or that a row of the open place points at: whole,
 * and with its number. One in another place only gets an outline.
 */
export function drawHighlight(
  ink: Ink,
  model: MapModel,
  lens: Lens,
  node: PlaceNode | undefined,
  id: string,
  /** From 0 to 1 while it comes up out of its stack and goes back. */
  progress: number,
): string | undefined {
  const found = node?.visible
    ? node.standing.find(({ pallet }) => pallet.id === id)
    : undefined;
  if (found && node) {
    const lift = Math.sin(progress * Math.PI) * 14;
    drawWhole(ink, lens, { box: found.box, turn: node.turn }, found, lift);
    return found.pallet.code;
  }
  const pointed = standingBox(model, id);
  if (pointed) drawOutline(ink, lens, pointed);
  return undefined;
}

/** A pallet as the map draws it, but over everything that stands in front. */
function drawWhole(
  ink: Ink,
  lens: Lens,
  { box, turn }: GlassBox,
  { pallet: { tone } }: PlaceNode["standing"][number],
  lift: number,
) {
  const { surface, tone: tones, css } = ink.palette;
  const corners = cornersOn(box, turn);
  const at = ([x, y]: MapPoint, z: number): MapPoint => {
    const [across, down] = project(lens, x, y, z);
    return [across, down - lift];
  };
  const goods = tone === "none" ? surface.pad : tones[tone];
  const colour = tone === "hold" ? blendRgb(goods, surface.hold, 0.55) : goods;
  const boards = Math.min(box[2] + WOOD, box[5]);
  const fill = (points: readonly MapPoint[], paint: Rgb, share: number) => {
    ink.path(points);
    ink.g.fillStyle = cssOf(lit(paint, share));
    ink.g.fill();
  };
  const seen: MapPoint[][] = [];
  if (lens.depth > 0.05)
    for (const { from, to, nx, ny } of facesOf(corners)) {
      const [x, y] = lens.eye;
      if ((x - from[0]) * nx + (y - from[1]) * ny <= 0) continue;
      const side = (low: number, high: number) => [
        at(from, low),
        at(to, low),
        at(to, high),
        at(from, high),
      ];
      fill(side(boards, box[5]), colour, light(nx, ny));
      fill(side(box[2], boards), surface.wood, light(nx, ny));
      seen.push(side(box[2], box[5]));
    }
  const top = corners.map((corner) => at(corner, box[5]));
  fill(top, colour, 1);
  seen.push(top);
  ink.line(2.5, css.pick, (g) => {
    for (const face of seen) {
      ink.path(face);
      g.closePath();
      g.stroke();
    }
  });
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
