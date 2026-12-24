/**
 * Everything on the map is a box, in one flat array that goes to the graphics
 * card as it is. That is why 10,000 places are one draw call.
 */
import type { Turn } from "../../../../convex/model/storageMap/shape";
import { turned } from "../../../../convex/model/storageMap/shape";
import type { Rgb } from "./palette";
import type { MapPallet } from "./types";

/** How a box is painted. The shader and the software painter share these. */
export const PAINT = {
  floor: 1,
  aisle: 2,
  hatched: 3,
  solid: 4,
  fixture: 5,
  goods: 6,
  /** Goods on a wooden pallet. */
  pallet: 7,
  /** The same with warning stripes. */
  striped: 8,
  glass: 9,
  /** A pad in the colour of its fullness, age or expiry. */
  tintedPad: 10,
} as const;
export type Paint = (typeof PAINT)[keyof typeof PAINT];

/** Numbers of one box: x y z, w d h, place, angle, paint, floor, colour. */
export const FIELDS = 11;
export const BOX_BYTES = FIELDS * 4;
export const COLOUR_BYTE = 40;

export class BoxList {
  count = 0;
  data = new Float32Array(0);
  bytes = new Uint8Array(0);
  /** The place each box belongs to, or -1. */
  owners: number[] = [];
  pallets: (MapPallet | null)[] = [];

  /** These hold for every box until they are changed. */
  place = -1;
  pallet: MapPallet | null = null;
  /** Height of the floor the shadows fall on. */
  ground = 0;
  turn: Turn | undefined;

  private grow(count: number) {
    if (this.data.length >= count * FIELDS) return;
    const data = new Float32Array(Math.ceil(count * 1.4) * FIELDS);
    data.set(this.data);
    this.data = data;
    this.bytes = new Uint8Array(data.buffer);
  }

  clear() {
    this.count = 0;
    this.owners.length = this.pallets.length = 0;
    this.place = -1;
    this.pallet = null;
    this.turn = undefined;
  }

  /** `edge` is how strongly the edges of the box are drawn, 0 to 1. */
  add(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    h: number,
    colour: Rgb,
    edge: number,
    paint: Paint,
  ) {
    const index = this.count++;
    this.grow(this.count);
    const { data, bytes, turn } = this;
    const at = index * FIELDS;
    const corner = turned(turn, x, y);
    data[at] = corner[0];
    data[at + 1] = corner[1];
    data[at + 2] = z;
    data[at + 3] = w;
    data[at + 4] = d;
    data[at + 5] = h;
    data[at + 6] = this.place;
    data[at + 7] = turn?.a ?? 0;
    data[at + 8] = paint;
    data[at + 9] = this.ground;
    const byte = at * 4 + COLOUR_BYTE;
    bytes[byte] = colour[0];
    bytes[byte + 1] = colour[1];
    bytes[byte + 2] = colour[2];
    bytes[byte + 3] = edge * 255;
    this.owners[index] = this.place;
    this.pallets[index] = this.pallet;
  }

  /** Copies the last boxes over older ones and drops them from the end. */
  moveTail(from: number, to: number) {
    const size = this.count - from;
    this.data.copyWithin(to * FIELDS, from * FIELDS, this.count * FIELDS);
    for (let i = 0; i < size; i++) {
      this.owners[to + i] = this.owners[from + i]!;
      this.pallets[to + i] = this.pallets[from + i]!;
    }
    this.count = from;
    this.owners.length = this.pallets.length = from;
  }

  /** Boxes without a size are not drawn. */
  blank(from: number, size: number) {
    this.data.fill(0, from * FIELDS, (from + size) * FIELDS);
    for (let i = from; i < from + size; i++) {
      this.owners[i] = -1;
      this.pallets[i] = null;
    }
  }
}

/** A flat or raised shape that is no rectangle, in metres on the map. */
export interface Plate {
  readonly ring: readonly (readonly [number, number])[];
  readonly holes: readonly (readonly [number, number])[][];
  readonly bottom: number;
  readonly top: number;
  readonly colour: Rgb;
  readonly paint: Paint;
  readonly ground: number;
}
