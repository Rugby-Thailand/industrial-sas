/** Words and marks on a second canvas, exactly on top of the picture. */
import { turned, type Turn } from "../../../../convex/model/storageMap/shape";
import { project, type Lens } from "./camera";
import { clamp, type Box } from "./geometry";
import type { Palette } from "./palette";
import type { MapPoint } from "./types";

/** On a phone the marks are a little smaller. */
const PHONE_WIDTH = 520;

/** Room through the middle of a flat shape, as it is seen. */
export interface Chord {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function chordOf(
  lens: Lens,
  [x0, y0, , x1, y1]: Box,
  z: number,
  turn: Turn | undefined,
): Chord {
  const corner = (x: number, y: number) =>
    project(lens, ...(turned(turn, x, y) as [number, number]), z);
  const ring = [
    corner(x0, y0),
    corner(x1, y0),
    corner(x1, y1),
    corner(x0, y1),
  ] as const;
  const x = (ring[0][0] + ring[2][0]) / 2;
  const y = (ring[0][1] + ring[2][1]) / 2;
  const across: number[] = [];
  const down: number[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % 4]!;
    if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1])
      across.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
    if ((a[0] - x) * (b[0] - x) <= 0 && a[0] !== b[0])
      down.push(a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]));
  });
  const length = (list: readonly number[]) =>
    list.length > 1 ? Math.max(...list) - Math.min(...list) : 0;
  return { x, y, width: length(across), height: length(down) };
}

export interface TextStyle {
  readonly size: number;
  readonly colour: string;
  readonly bold?: boolean;
  /** A light edge round the letters, for words over stock. */
  readonly halo?: boolean;
  readonly align?: CanvasTextAlign;
}

export class Ink {
  width = 1;
  height = 1;
  palette!: Palette;
  private scale = 1;
  /** Text widths at a size of 1. Thai and Latin differ too much to guess. */
  private readonly widths = new Map<string, number>();
  private taken: [number, number, number, number][] = [];

  constructor(
    readonly g: CanvasRenderingContext2D,
    private readonly font: string,
  ) {}

  get phone() {
    return this.width < PHONE_WIDTH;
  }

  resize(width: number, height: number, scale: number) {
    this.width = width;
    this.height = height;
    this.scale = scale;
  }

  begin(palette: Palette) {
    this.palette = palette;
    this.taken = [];
    this.g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.g.clearRect(0, 0, this.width, this.height);
  }

  /** The web font arrived, so every width is another one. */
  forgetWidths() {
    this.widths.clear();
  }

  measure(text: string, size: number, bold = false) {
    const key = (bold ? "b" : "n") + text;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.g.font = `${bold ? 600 : 500} 13px ${this.font}`;
      width = this.g.measureText(text).width / 13;
      this.widths.set(key, width);
    }
    return width * size;
  }

  /** Is this rectangle, given by its middle, still free of words? */
  free(x: number, y: number, width: number, height: number) {
    const left = x - width / 2;
    const top = y - height / 2;
    return !this.taken.some(
      ([x0, y0, x1, y1]) =>
        left < x1 && left + width > x0 && top < y1 && top + height > y0,
    );
  }
  take(x: number, y: number, width: number, height: number) {
    this.taken.push([
      x - width / 2,
      y - height / 2,
      x + width / 2,
      y + height / 2,
    ]);
  }

  text(text: string, x: number, y: number, style: TextStyle) {
    const { g } = this;
    g.font = `${style.bold ? 600 : 500} ${style.size}px ${this.font}`;
    g.textAlign = style.align ?? "center";
    g.textBaseline = "middle";
    if (style.halo) {
      g.lineWidth = 3.5;
      g.lineJoin = "round";
      g.strokeStyle = this.palette.css.halo;
      g.globalAlpha = 0.85;
      g.strokeText(text, x, y);
      g.globalAlpha = 1;
    }
    g.fillStyle = style.colour;
    g.fillText(text, x, y);
  }

  /** A filled shape with round corners, given by its middle. */
  plate(
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
    fill: string,
  ) {
    const { g } = this;
    g.beginPath();
    g.roundRect(x - width / 2, y - height / 2, width, height, radius);
    g.fillStyle = fill;
    g.fill();
  }

  /** A name on a dark or blue plate that never leaves the picture. */
  pill(
    text: string,
    x: number,
    y: number,
    options: {
      readonly size: number;
      readonly height: number;
      readonly pad: number;
      readonly fill: string;
      readonly inside?: readonly [top: number, bottom: number];
    },
  ) {
    const { size, height, pad, fill } = options;
    const [top, bottom] = options.inside ?? [14, 14];
    const width = this.measure(text, size, true) + pad;
    const X = clamp(x, width / 2 + 4, this.width - width / 2 - 4);
    const Y = clamp(y, top, this.height - bottom);
    this.plate(X, Y, width, height, 6, fill);
    this.text(text, X, Y + 0.5, {
      size,
      colour: this.palette.css.halo,
      bold: true,
    });
  }

  /** Draws the same line twice: wide and light, then narrow and dark. */
  line(width: number, colour: string, draw: (g: this["g"]) => void) {
    const { g, palette } = this;
    g.lineJoin = "round";
    for (const [w, c] of [
      [width + 3, palette.css.halo],
      [width, colour],
    ] as const) {
      g.lineWidth = w;
      g.strokeStyle = g.fillStyle = c;
      draw(g);
    }
  }

  path(points: readonly MapPoint[]) {
    this.g.beginPath();
    points.forEach(([x, y], i) => {
      if (i) this.g.lineTo(x, y);
      else this.g.moveTo(x, y);
    });
  }

  /** Lines of text next to the pointer, on the side where there is room. */
  tag(
    lines: readonly {
      readonly text: string;
      readonly size: number;
      readonly bold?: boolean;
      readonly colour?: string;
    }[],
    [x, y]: MapPoint,
    fill: string,
  ) {
    if (!lines.length) return;
    const width =
      Math.max(
        ...lines.map((line) => this.measure(line.text, line.size, line.bold)),
      ) + 22;
    const height = lines.reduce((sum, line) => sum + line.size + 6, 10);
    const place = (at: number, size: number, limit: number) =>
      clamp(
        at + 16 + size > limit - 6 ? at - size - 12 : at + 16,
        6,
        Math.max(6, limit - size - 6),
      );
    const left = place(x, width, this.width);
    const top = place(y, height, this.height);
    this.plate(left + width / 2, top + height / 2, width, height, 8, fill);
    let at = top + 5;
    for (const { text, size, bold = false, colour } of lines) {
      this.text(text, left + 11, at + (size + 6) / 2 + 0.5, {
        size,
        bold,
        colour: colour ?? this.palette.css.halo,
        align: "left",
      });
      at += size + 6;
    }
  }
}
