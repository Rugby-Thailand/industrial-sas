/** Shared by the tests: looks, a scene without a canvas, and a palette. */
import type { CompiledLayout } from "../../../../convex/model/storageMap/language";
import { bestFit, lensOf, type Camera, type Lens, type Stage } from "./camera";
import { MapModel, type ModelView } from "./model";
import type { Palette } from "./palette";
import type { MapPallet, MapPlaceLook, MapScene } from "./types";

/** Any colour will do: every surface gets the same grey. */
const GREY = new Proxy({} as Record<string, unknown>, {
  get: () => [128, 128, 128],
});
const TEST_PALETTE = {
  dark: false,
  surface: GREY,
  tone: GREY,
  css: new Proxy({}, { get: () => "grey" }),
} as unknown as Palette;

export const STAGE: Stage = { width: 1000, height: 700 };

export const palletAtSeat = (
  id: string,
  c = 0,
  l = 0,
  more: Partial<MapPallet> = {},
): MapPallet => ({
  id,
  seat: { c, l },
  state: "stored",
  sizeMm: { w: 1_100, d: 1_000, h: 1_200 },
  tone: "stored",
  dim: false,
  ...more,
});

export const lookWith = (
  pallets: readonly MapPallet[],
  more: Partial<MapPlaceLook> = {},
): MapPlaceLook => ({
  id: null,
  name: "A-1",
  capacity: 8,
  stored: pallets.length,
  planned: 0,
  waiting: 0,
  closed: false,
  counting: false,
  held: false,
  issue: false,
  pallets,
  tone: "none",
  ...more,
});

export const sceneOf = (
  layout: CompiledLayout,
  places: Iterable<readonly [string, MapPlaceLook]> = [],
): MapScene => ({ key: layout.name, layout, places: new Map(places) });

export const modelOf = (scene: MapScene, view: Partial<ModelView> = {}) =>
  new MapModel(scene, {
    floor: null,
    plan: false,
    mode: "stock",
    palette: TEST_PALETTE,
    ...view,
  });

export const lensFor =
  (model: MapModel) =>
  (camera: Camera): Lens => {
    const { w, d } = model.layout;
    return lensOf(camera, STAGE, {
      x: w / 2000,
      y: d / 2000,
      radius: Math.hypot(w, d) / 1000,
    });
  };
export const fittedCamera = (model: MapModel, view: "2d" | "3d") =>
  bestFit(
    lensFor(model),
    model.bounds(),
    model.corners(),
    view,
    model.layout.floors.length,
  );
