/** The one thing the map needs from a way of painting. */
import type { Turn } from "../../../../convex/model/storageMap/shape";
import type { Lens } from "./camera";
import type { Box } from "./geometry";
import type { BoxRange, MapModel } from "./model";
import type { Rgb } from "./palette";

export interface GlassBox {
  readonly box: Box;
  readonly turn: Turn | undefined;
}

export interface Picture {
  readonly model: MapModel;
  readonly lens: Lens;
  readonly selected: number;
  readonly hovered: number;
  readonly glass: readonly GlassBox[];
  /** The picture is moving on slow graphics: leave the shadows out. */
  readonly rough: boolean;
}

export interface Painter {
  readonly software: boolean;
  /** Everything changed. */
  load(model: MapModel): void;
  /** Only these boxes changed. */
  patch(model: MapModel, ranges: readonly BoxRange[]): void;
  /** Only `model.dims` changed. */
  dim(model: MapModel): void;
  paint(picture: Picture): void;
  dispose(): void;
}

/** How strongly stock keeps its colour in 2D, where pads are pale. */
export const FLAT_TINT = { stock: 0.42, tinted: 0.68 } as const;
/** Height of the wooden pallet under the goods. */
export const WOOD = 0.13;
/** Walls and stock are lit from one side. */
export const SHADE = {
  east: 0.74,
  west: 0.88,
  south: 0.82,
  north: 0.7,
} as const;
/** How much light a side gets that faces this way. */
export const light = (nx: number, ny: number) =>
  nx * nx * (nx > 0 ? SHADE.east : SHADE.west) +
  ny * ny * (ny > 0 ? SHADE.south : SHADE.north);
export const lit = (colour: Rgb, share: number): Rgb => [
  colour[0] * share,
  colour[1] * share,
  colour[2] * share,
];
