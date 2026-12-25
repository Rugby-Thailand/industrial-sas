/** Lengths of the walls and the scale bar. */
import { rimOf } from "../../../../convex/model/storageMap/shape";
import { project, type Lens } from "./camera";
import { facesOf, ringOnMap } from "./geometry";
import type { Ink } from "./ink";
import type { MapModel } from "./model";
import type { MapLabels, MapPoint } from "./types";

const TEXT = 12;

interface Edge {
  readonly from: MapPoint;
  readonly to: MapPoint;
  readonly metres: number;
}

function drawLength(
  ink: Ink,
  labels: MapLabels,
  { from, to, metres }: Edge,
  shortest: number,
) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (length < shortest) return;
  const { g, palette } = ink;
  const text = labels.metres(metres, 2);
  const width = ink.measure(text, TEXT) + 10;
  // Never upside down.
  let angle = Math.atan2(dy, dx);
  if (angle > Math.PI / 2 - 0.01) angle -= Math.PI;
  if (angle <= -Math.PI / 2 - 0.01) angle += Math.PI;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const x = (from[0] + to[0]) / 2;
  const y = (from[1] + to[1]) / 2;
  const halfWidth = (cos * width + sin * 16) / 2;
  const halfHeight = (sin * width + cos * 16) / 2;
  // A length that is cut off says nothing.
  if (
    x < halfWidth ||
    x > ink.width - halfWidth ||
    y < halfHeight ||
    y > ink.height - halfHeight
  )
    return;
  const nx = (-dy / length) * 5;
  const ny = (dx / length) * 5;
  g.strokeStyle = palette.css.quiet;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(...from);
  g.lineTo(...to);
  for (const [px, py] of [from, to]) {
    g.moveTo(px - nx, py - ny);
    g.lineTo(px + nx, py + ny);
  }
  g.stroke();
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.fillStyle = palette.css.background;
  g.fillRect(-width / 2, -8, width, 16);
  ink.text(text, 0, 0.5, { size: TEXT, colour: palette.css.quiet });
  g.restore();
  ink.take(x, y, cos * width + 10, sin * width + 10);
}

/** The length of the walls that face the viewer, for any outline. */
export function wallLengths(
  ink: Ink,
  model: MapModel,
  lens: Lens,
  labels: MapLabels,
) {
  const [floor, more] = model.shownFloors;
  if (!floor || more) return;
  const at = model.floorAt(floor.n);
  /** Outside the wall, so the line does not cover it. */
  const off = 20 / lens.pixels + 0.15;
  const edges = facesOf(ringOnMap(rimOf(floor), at)).map(
    ({ from, to, length, nx, ny }) => ({
      from: project(lens, from[0] + nx * off, from[1] + ny * off, at.z),
      to: project(lens, to[0] + nx * off, to[1] + ny * off, at.z),
      metres: length,
      faces:
        (lens.eye[0] - (from[0] + to[0]) / 2) * nx +
          (lens.eye[1] - (from[1] + to[1]) / 2) * ny >=
        0,
    }),
  );
  if (floor.shape) {
    for (const edge of edges)
      if (edge.faces || lens.depth <= 0.05) drawLength(ink, labels, edge, 74);
    return;
  }
  // A rectangle needs two of its four walls: the lower and the left one.
  const middle = ({ from, to }: Edge): MapPoint => [
    (from[0] + to[0]) / 2,
    (from[1] + to[1]) / 2,
  ];
  for (const [a, b] of [
    [edges[0]!, edges[2]!],
    [edges[3]!, edges[1]!],
  ] as const) {
    const p = middle(a);
    const q = middle(b);
    const first = Math.abs(p[1] - q[1]) > 4 ? p[1] > q[1] : p[0] < q[0];
    drawLength(ink, labels, first ? a : b, 60);
  }
}

/** Only in 2D: in 3D a metre is not the same everywhere. */
export function scaleBar(ink: Ink, lens: Lens, labels: MapLabels) {
  // A low map has no room for it beside the building.
  if (lens.depth > 0.5 || ink.height < 170) return;
  const metres =
    [0.5, 1, 2, 5, 10, 20, 50].find((m) => m * lens.pixels > 40) ?? 50;
  const width = metres * lens.pixels;
  const x = 14;
  const y = ink.height - 16;
  const { g, palette } = ink;
  g.strokeStyle = palette.css.quiet;
  g.lineWidth = 1.5;
  ink.path([
    [x, y - 4],
    [x, y],
    [x + width, y],
    [x + width, y - 4],
  ]);
  g.stroke();
  ink.text(labels.metres(metres, metres < 1 ? 1 : 0), x + width / 2, y - 9, {
    size: TEXT,
    colour: palette.css.quiet,
  });
}
