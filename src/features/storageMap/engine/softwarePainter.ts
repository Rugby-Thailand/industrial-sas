/**
 * The same picture without a graphics card: every box as a few filled shapes,
 * from the furthest to the nearest.
 */
import { turned } from "../../../../convex/model/storageMap/shape";
import { COLOUR_BYTE, BOX_BYTES, FIELDS, PAINT, type Plate } from "./boxes";
import { project, type Lens } from "./camera";
import { facesOf, mix } from "./geometry";
import { DIM, type MapModel } from "./model";
import { FLAT_TINT, SHADE, WOOD, type Painter, type Picture } from "./painter";
import { blendRgb, cssOf, type Rgb } from "./palette";

type Point3 = readonly [number, number, number];

const light = (nx: number, ny: number) =>
  nx * nx * (nx > 0 ? SHADE.east : SHADE.west) +
  ny * ny * (ny > 0 ? SHADE.south : SHADE.north);
const lit = (colour: Rgb, share: number): Rgb => [
  colour[0] * share,
  colour[1] * share,
  colour[2] * share,
];

/** Floors first, then what lies flat on them, then what stands there. */
const LAYER = { floor: 0, flat: 1, pad: 2, farWall: 2.5, standing: 3 } as const;

/** Box numbers in the order to paint them. A plate is -1 minus its number. */
export function paintOrder({ boxes, plates, view }: MapModel, lens: Lens) {
  const { data, count } = boxes;
  const { eye, back } = lens;
  const apart = view.floor === null ? 1000 : 0;
  const nearness = (x: number, y: number, z: number) =>
    (x - eye[0]) * back[0] + (y - eye[1]) * back[1] + (z - eye[2]) * back[2];
  const order: { index: number; layer: number; near: number }[] = plates.map(
    ({ ring, paint, ground, top }, i) => {
      const middle = (axis: 0 | 1) =>
        ring.reduce((sum, p) => sum + p[axis], 0) / ring.length;
      return {
        index: -1 - i,
        layer:
          ground * apart +
          (paint === PAINT.floor
            ? LAYER.floor
            : paint < PAINT.solid
              ? LAYER.flat
              : LAYER.standing),
        near: nearness(middle(0), middle(1), top * lens.rise),
      };
    },
  );
  for (let index = 0; index < count; index++) {
    const o = index * FIELDS;
    const w = data[o + 3]!;
    if (!w) continue;
    const [x, y, z] = [data[o]!, data[o + 1]!, data[o + 2]!];
    const [d, h] = [data[o + 4]!, data[o + 5]!];
    const c = Math.cos(data[o + 7]!);
    const s = Math.sin(data[o + 7]!);
    const paint = data[o + 8]!;
    const ground = data[o + 9]!;
    const low = h < 0.1;
    // The walls of an odd-shaped floor run between other walls, so their
    // middle says too little: those that face away go behind the stock.
    const farWall =
      plates.length > 0 &&
      paint === PAINT.solid &&
      h > 0.4 &&
      d < 0.13 &&
      (eye[0] - x) * s - (eye[1] - y) * c < 0;
    const layer =
      paint === PAINT.floor
        ? LAYER.floor
        : paint === PAINT.aisle || (paint === PAINT.hatched && low)
          ? LAYER.flat
          : (paint === PAINT.solid || paint === PAINT.tintedPad) &&
              low &&
              z - ground < 0.1
            ? LAYER.pad
            : farWall
              ? LAYER.farWall
              : LAYER.standing;
    order.push({
      index,
      layer: ground * apart + layer,
      near: nearness(
        x + (w * c - d * s) / 2,
        y + (w * s + d * c) / 2,
        (z + h / 2) * lens.rise,
      ),
    });
  }
  return order
    .sort((a, b) => a.layer - b.layer || a.near - b.near)
    .map(({ index }) => index);
}

/** Null when even a plain canvas gives nothing to paint on. */
export function createSoftwarePainter(
  canvas: HTMLCanvasElement,
): Painter | null {
  const context = canvas.getContext("2d");
  if (!context) return null;
  const g = context;

  function outline(lens: Lens, points: readonly Point3[]) {
    points.forEach(([x, y, z], i) => {
      const p = project(lens, x, y, z);
      if (i) g.lineTo(p[0], p[1]);
      else g.moveTo(p[0], p[1]);
    });
    g.closePath();
  }
  function face(
    lens: Lens,
    points: readonly Point3[],
    fill: string,
    line?: string,
  ) {
    g.beginPath();
    outline(lens, points);
    g.fillStyle = fill;
    g.fill();
    if (!line) return;
    g.strokeStyle = line;
    g.stroke();
  }

  /** The sides towards the eye, then the top. */
  function solid(
    lens: Lens,
    [x, y, z, w, d, h, angle]: readonly number[] & { length: 7 },
    paint: (points: readonly Point3[], light: number) => void,
  ) {
    const c = Math.cos(angle!);
    const s = Math.sin(angle!);
    const at = (along: number, across: number, high: number): Point3 => [
      x! + along * c - across * s,
      y! + along * s + across * c,
      z! + high,
    ];
    if (lens.depth > 0.05) {
      const dx = lens.eye[0] - x!;
      const dy = lens.eye[1] - y!;
      const along = dx * c + dy * s;
      const across = dy * c - dx * s;
      const side = (a: readonly number[], b: readonly number[], n: number[]) =>
        paint(
          [
            at(a[0]!, a[1]!, 0),
            at(b[0]!, b[1]!, 0),
            at(b[0]!, b[1]!, h!),
            at(a[0]!, a[1]!, h!),
          ],
          light(n[0]! * c - n[1]! * s, n[0]! * s + n[1]! * c),
        );
      if (along > w!) side([w!, 0], [w!, d!], [1, 0]);
      if (along < 0) side([0, 0], [0, d!], [-1, 0]);
      if (across > d!) side([0, d!], [w!, d!], [0, 1]);
      if (across < 0) side([0, 0], [w!, 0], [0, -1]);
    }
    paint([at(0, 0, h!), at(w!, 0, h!), at(w!, d!, h!), at(0, d!, h!)], 1);
  }

  function paintPlate(lens: Lens, plate: Plate) {
    const { ring, holes, bottom, top, colour } = plate;
    if (top - bottom > 0.03 && lens.depth > 0.05)
      for (const edge of [ring, ...holes])
        for (const { from, to, nx, ny } of facesOf(edge))
          if ((lens.eye[0] - from[0]) * nx + (lens.eye[1] - from[1]) * ny > 0)
            face(
              lens,
              [
                [...from, bottom],
                [...to, bottom],
                [...to, top],
                [...from, top],
              ],
              cssOf(lit(colour, light(nx, ny))),
            );
    g.beginPath();
    for (const edge of [ring, ...holes])
      outline(
        lens,
        edge.map(([x, y]): Point3 => [x, y, top]),
      );
    g.fillStyle = cssOf(colour);
    g.fill("evenodd");
  }

  function paintBox(picture: Picture, index: number) {
    const { model, lens } = picture;
    const { boxes, dims, view } = model;
    const { surface } = view.palette;
    const { data, bytes } = boxes;
    const o = index * FIELDS;
    const byte = index * BOX_BYTES + COLOUR_BYTE;
    const paint = data[o + 8]!;
    const place = data[o + 6]!;
    const goods = paint >= PAINT.goods && paint <= PAINT.striped;
    const dim = dims[index] === DIM.dimmed ? 0.86 : 0;
    const edge =
      (bytes[byte + 3]! / 255) * (goods ? mix(0.45, 1, lens.depth) : 1);
    let colour: Rgb = [bytes[byte]!, bytes[byte + 1]!, bytes[byte + 2]!];
    if (goods || paint === PAINT.tintedPad)
      colour = blendRgb(
        blendRgb(
          surface.pad,
          colour,
          view.mode === "stock" ? FLAT_TINT.stock : FLAT_TINT.tinted,
        ),
        colour,
        lens.depth,
      );
    if (paint === PAINT.striped) colour = blendRgb(colour, surface.hold, 0.55);
    let hot = 0;
    if (dims[index] === DIM.picked) hot = 0.8;
    else if (place >= 0 && place === picture.selected) hot = goods ? 0 : 0.35;
    else if (place >= 0 && place === picture.hovered) hot = 0.22;

    const [x, y, z] = [data[o]!, data[o + 1]!, data[o + 2]!];
    const [w, d, h] = [data[o + 3]!, data[o + 4]!, data[o + 5]!];
    const angle = data[o + 7]!;
    const wood =
      (paint === PAINT.pallet || paint === PAINT.striped) && lens.depth > 0.05
        ? WOOD
        : 0;
    if (wood)
      solid(lens, [x, y, z, w, d, wood, angle], (points, share) =>
        face(
          lens,
          points,
          cssOf(blendRgb(lit(surface.wood, share), surface.floor, dim)),
        ),
      );
    const line =
      edge > 0.02
        ? cssOf(
            blendRgb(
              blendRgb(colour, goods ? lit(colour, 0.42) : surface.ink, edge),
              surface.floor,
              dim,
            ),
          )
        : undefined;
    solid(lens, [x, y, z + wood, w, d, h - wood, angle], (points, share) => {
      const plain = blendRgb(lit(colour, share), surface.floor, dim);
      face(
        lens,
        points,
        cssOf(hot ? blendRgb(plain, surface.pick, hot) : plain),
        line,
      );
    });
  }

  return {
    software: true,
    // It reads the model itself, so there is nothing to send.
    load() {},
    patch() {},
    dim() {},
    paint(picture) {
      const { model, lens, glass } = picture;
      const { surface, css } = model.view.palette;
      const scale = canvas.width / lens.width;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.fillStyle = css.background;
      g.fillRect(0, 0, lens.width, lens.height);
      g.lineJoin = "round";
      g.lineWidth = 1;
      for (const index of paintOrder(model, lens))
        if (index < 0) paintPlate(lens, model.plates[-1 - index]!);
        else paintBox(picture, index);
      for (const { box, turn } of glass) {
        const [x0, y0, z0, x1, y1, z1] = box;
        const [x, y] = turned(turn, x0, y0);
        solid(
          lens,
          [x, y, z0, x1 - x0, y1 - y0, z1 - z0, turn?.a ?? 0],
          (points) => face(lens, points, cssOf(surface.pick, 0.16), css.pick),
        );
      }
    },
    dispose() {},
  };
}
