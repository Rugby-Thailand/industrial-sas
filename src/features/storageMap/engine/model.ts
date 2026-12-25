/**
 * The building and its stock as boxes. The building is drawn once for each
 * floor and theme; stock is written over in place, so a change of one pallet
 * touches one place.
 */
import type {
  LayoutFloor,
  LayoutPlace,
} from "../../../../convex/model/storageMap/language";
import { onFloorAt, turned } from "../../../../convex/model/storageMap/shape";
import { fitLoad, loadOf, roomFor } from "../../../../convex/model/stock/fit";
import { BoxList, type Plate } from "./boxes";
import { drawArea, drawFloor, drawRack } from "./buildingBoxes";
import { turnOnMap, type Box, type FloorAt } from "./geometry";
import { DEFAULT_FULL_PERCENT, palletMatches, placeMatches } from "./looks";
import type { Palette } from "./palette";
import { drawPlace, type PlaceNode } from "./placeBoxes";
import type {
  MapFilter,
  MapMode,
  MapPallet,
  MapPlaceLook,
  MapPoint,
  MapScene,
} from "./types";

/** "All floors" draws them this far apart, in metres. */
const FLOOR_GAP = 3;
const liftOf = (floors: readonly LayoutFloor[], i: number) =>
  floors[i]!.z / 1000 + i * FLOOR_GAP;
/** With more changes than this, writing everything again is quicker. */
const PATCH_LIMIT = 300;

export const DIM = { none: 0, picked: 128, dimmed: 255 } as const;

export interface PlaceGroup {
  readonly name: string;
  readonly floor: number;
  readonly rack: boolean;
  readonly members: number[];
  /** Where its name is painted in the aisle, in metres on the map. */
  readonly sign: MapPoint | null;
  box: Box;
}

export interface ModelView {
  /** The number of the floor, or null for all of them. */
  readonly floor: number | null;
  readonly plan: boolean;
  readonly mode: MapMode;
  readonly palette: Palette;
}

/** Boxes that changed: the first one and how many. */
export type BoxRange = readonly [first: number, size: number];

const emptyLook = (place: LayoutPlace): MapPlaceLook => ({
  id: null,
  name: place.code,
  capacity: roomFor(fitLoad(place, place.load)),
  stored: 0,
  planned: 0,
  waiting: 0,
  closed: false,
  counting: false,
  held: false,
  issue: false,
  pallets: [],
  tone: "none",
});

export class MapModel {
  readonly boxes = new BoxList();
  plates: Plate[] = [];
  readonly nodes: PlaceNode[];
  readonly groups = new Map<string, PlaceGroup>();
  /** One byte for each box: dimmed, picked or as it is. */
  dims = new Uint8Array(0);
  /** Which places match the filter, or null without one. */
  lit: boolean[] | null = null;
  private readonly byCode: ReadonlyMap<string, number>;
  private readonly floorsAt = new Map<number, FloorAt>();
  private fixedBoxes = 0;
  /** Boxes that were left behind by places that grew. */
  private wasted = 0;

  constructor(
    public scene: MapScene,
    public view: ModelView,
  ) {
    const { places, racks } = scene.layout;
    const bays = new Map<string, number[]>();
    const down = new Set(
      racks.filter((r) => r.down).map((r) => `${r.floor}|${r.name}`),
    );
    places.forEach((place, i) => {
      if (!place.rack) return;
      const key = `${place.floor}|${place.bay}`;
      const list = bays.get(key);
      if (list) list.push(i);
      else bays.set(key, [i]);
    });
    this.nodes = places.map((place, index): PlaceNode => {
      const look = scene.places.get(place.code) ?? emptyLook(place);
      return {
        index,
        place,
        bay: (place.rack && bays.get(`${place.floor}|${place.bay}`)) || [index],
        down: down.has(`${place.floor}|${place.group}`),
        look,
        fit: fitLoad(place, loadOf(place, look.settings)),
        visible: false,
        turn: undefined,
        box: [0, 0, 0, 0, 0, 0],
        middle: [0, 0],
        first: 0,
        size: 0,
        standing: [],
      };
    });
    this.byCode = new Map(places.map((place, i) => [place.code, i]));
    this.build();
  }

  get layout() {
    return this.scene.layout;
  }
  indexOf(code: string) {
    return this.byCode.get(code) ?? -1;
  }
  nodeOf(code: string | null | undefined) {
    return code == null ? undefined : this.nodes[this.indexOf(code)];
  }
  shows(floor: number) {
    return this.view.floor === null || this.view.floor === floor;
  }
  get shownFloors(): LayoutFloor[] {
    return this.layout.floors.filter((floor) => this.shows(floor.n));
  }
  floorAt(floor: number): FloorAt {
    return this.floorsAt.get(floor)!;
  }
  /**
   * With every floor on the map: does one above lie between this place and
   * the eye? `toEye` is the way back to the camera.
   */
  coveredBy(
    { place, middle, box }: PlaceNode,
    [ex, ey, ez]: readonly [number, number, number],
  ) {
    const { floors } = this.layout;
    const own = floors.findIndex(({ n }) => n === place.floor);
    const z = liftOf(floors, own) + box[2] - this.floorAt(place.floor).z;
    return floors.some((floor, i) => {
      if (i <= own) return false;
      const up = (liftOf(floors, i) - z) / ez;
      const at = (from: number, way: number) => (from + way * up) * 1000;
      return onFloorAt(
        floor,
        at(middle[0], ex) - floor.x,
        at(middle[1], ey) - floor.y,
      );
    });
  }
  /** The codes a click on this place means. */
  codesOf(node: PlaceNode) {
    return this.view.plan
      ? node.bay.map((i) => this.nodes[i]!.place.code)
      : [node.place.code];
  }
  /** The name people use on the floor: without the building in front. */
  shortName(floor: number, name: string) {
    const own = this.layout.floors.find(({ n }) => n === floor)?.name;
    const short = name.replace(`${this.layout.name}-`, "");
    return own ? short.replace(`${own}-`, "") : short;
  }

  /** Floor, theme or view changed: everything again. */
  setView(view: ModelView) {
    const before = this.view;
    this.view = view;
    if (before.floor !== view.floor || before.palette !== view.palette)
      this.build();
    else this.buildPlaces();
  }

  private build() {
    const { boxes, layout } = this;
    const { palette } = this.view;
    boxes.clear();
    this.plates = [];
    this.floorsAt.clear();
    layout.floors.forEach((floor, i) =>
      this.floorsAt.set(floor.n, {
        x: floor.x / 1000,
        y: floor.y / 1000,
        z: this.view.floor === null ? liftOf(layout.floors, i) : 0,
      }),
    );
    const to = { boxes, plates: this.plates, palette };
    for (const floor of this.shownFloors)
      drawFloor(to, floor, this.floorAt(floor.n));
    for (const area of layout.areas)
      if (this.shows(area.floor)) drawArea(to, area, this.floorAt(area.floor));
    for (const rack of layout.racks)
      if (this.shows(rack.floor)) drawRack(to, rack, this.floorAt(rack.floor));
    this.fixedBoxes = boxes.count;
    this.buildPlaces();
  }

  private buildPlaces() {
    const { boxes, nodes, groups, layout } = this;
    boxes.count = boxes.owners.length = boxes.pallets.length = this.fixedBoxes;
    this.wasted = 0;
    for (const node of nodes) {
      node.visible = this.shows(node.place.floor);
      node.first = boxes.count;
      if (node.visible) this.draw(node);
      node.size = boxes.count - node.first;
    }
    groups.clear();
    for (const { index, visible, place } of nodes) {
      if (!visible) continue;
      const key = `${place.floor}|${place.group}`;
      const group = groups.get(key);
      if (group) {
        group.members.push(index);
        continue;
      }
      const at = this.floorAt(place.floor);
      const sign = layout.signs.find(
        (s) => s.floor === place.floor && s.group === place.group,
      );
      groups.set(key, {
        name: this.shortName(place.floor, place.group),
        floor: place.floor,
        rack: place.rack === true,
        members: [index],
        sign: sign ? [at.x + sign.x / 1000, at.y + sign.y / 1000] : null,
        box: [0, 0, 0, 0, 0, 0],
      });
    }
    for (const group of groups.values()) this.measure(group);
  }

  private draw(node: PlaceNode) {
    const { boxes, view } = this;
    const at = this.floorAt(node.place.floor);
    node.turn = turnOnMap(node.place.turn, at);
    boxes.place = node.index;
    boxes.turn = node.turn;
    boxes.ground = at.z;
    drawPlace(
      {
        boxes,
        palette: view.palette,
        mode: view.mode,
        plan: view.plan,
        fullPercent: this.scene.fullPercent ?? DEFAULT_FULL_PERCENT,
      },
      node,
      at,
      node.bay.map((i) => this.nodes[i]!.look),
    );
    boxes.place = -1;
    boxes.turn = undefined;
    const [x0, y0, , x1, y1] = node.box;
    node.middle = turned(node.turn, (x0 + x1) / 2, (y0 + y1) / 2);
  }

  /** The box around a whole row or rack, also when it is turned. */
  private measure(group: PlaceGroup) {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (const index of group.members) {
      const { box, turn } = this.nodes[index]!;
      const [x0, y0, z0, x1, y1, z1] = box;
      const corners = turn
        ? [
            turned(turn, x0, y0),
            turned(turn, x1, y0),
            turned(turn, x1, y1),
            turned(turn, x0, y1),
          ]
        : [[x0, y0] as const, [x1, y1] as const];
      for (const [x, y] of corners) {
        low[0] = Math.min(low[0]!, x);
        low[1] = Math.min(low[1]!, y);
        high[0] = Math.max(high[0]!, x);
        high[1] = Math.max(high[1]!, y);
      }
      low[2] = Math.min(low[2]!, z0);
      high[2] = Math.max(high[2]!, z1);
    }
    group.box = [low[0]!, low[1]!, low[2]!, high[0]!, high[1]!, high[2]!];
  }

  /** The same building with other stock. Null as in `setLooks`. */
  setStock(scene: MapScene): BoxRange[] | null {
    const before = this.scene;
    this.scene = scene;
    const changed = new Map<string, MapPlaceLook>();
    for (const { place, look } of this.nodes) {
      const { code } = place;
      const next =
        scene.places.get(code) ??
        (before.places.has(code) ? emptyLook(place) : look);
      if (next !== look) changed.set(code, next);
    }
    const ranges = this.setLooks(changed);
    if (before.fullPercent === scene.fullPercent) return ranges;
    this.buildPlaces();
    return null;
  }

  /**
   * Draws the places that changed over their old boxes, or at the end when
   * they need more. Null: everything moved, so the painter loads it all.
   */
  setLooks(changed: ReadonlyMap<string, MapPlaceLook>): BoxRange[] | null {
    const redraw = new Set<number>();
    for (const [code, look] of changed) {
      const node = this.nodes[this.indexOf(code)];
      if (!node || node.look === look) continue;
      if (node.look.settings !== look.settings)
        node.fit = fitLoad(node.place, loadOf(node.place, look.settings));
      node.look = look;
      if (!node.visible) continue;
      if (this.view.plan && node.place.level > 0)
        for (const i of node.bay)
          if (this.nodes[i]!.place.level === 1) redraw.add(i);
      if (!this.view.plan || node.place.level === 0) redraw.add(node.index);
    }
    const { boxes } = this;
    if (redraw.size > PATCH_LIMIT || this.wasted > 2000 + boxes.count * 0.25) {
      this.buildPlaces();
      return null;
    }
    const end = boxes.count;
    const ranges: BoxRange[] = [];
    const groups = new Set<string>();
    for (const index of redraw) {
      const node = this.nodes[index]!;
      const { first, size } = node;
      const tail = boxes.count;
      this.draw(node);
      const needs = boxes.count - tail;
      if (needs <= size) {
        boxes.moveTail(tail, first);
        boxes.blank(first + needs, size - needs);
      } else {
        boxes.blank(first, size);
        this.wasted += size;
        node.first = tail;
        node.size = needs;
      }
      ranges.push([first, size]);
      groups.add(`${node.place.floor}|${node.place.group}`);
    }
    for (const key of groups) this.measure(this.groups.get(key)!);
    if (boxes.count > end) ranges.push([end, boxes.count - end]);
    return ranges;
  }

  /** Dims what does not match and marks what is ticked. */
  mark(
    filter: MapFilter | null,
    selected: readonly string[],
    picked: ReadonlySet<string>,
  ) {
    const several = selected.length > 1 ? new Set(selected) : null;
    const { boxes } = this;
    this.lit = null;
    if (filter || several) {
      const lit = this.nodes.map(({ place, look }) =>
        filter?.room
          ? (filter.room.get(place.code) ?? 0) > 0
          : (!several || several.has(place.code)) &&
            (!filter?.places || filter.places.has(place.code)) &&
            (!filter?.legend || placeMatches(look, filter.legend)) &&
            (!filter?.pallets ||
              look.pallets.some(({ id }) => filter.pallets!.has(id))),
      );
      if (this.view.plan)
        for (const { index, bay, place } of this.nodes)
          if (place.level === 1) lit[index] = bay.some((i) => lit[i]);
      this.lit = lit;
    }
    const palletOff = (pallet: MapPallet) =>
      pallet.dim ||
      (!filter?.room &&
        ((filter?.pallets && !filter.pallets.has(pallet.id)) ||
          (filter?.legend && !palletMatches(pallet, filter.legend))));
    if (this.dims.length < boxes.count)
      this.dims = new Uint8Array(boxes.count * 2);
    for (let i = 0; i < boxes.count; i++) {
      const pallet = boxes.pallets[i];
      const owner = boxes.owners[i]!;
      this.dims[i] =
        pallet && pallet.state !== "target" && picked.has(pallet.id)
          ? DIM.picked
          : (this.lit && owner >= 0 && !this.lit[owner]) ||
              (pallet && palletOff(pallet))
            ? DIM.dimmed
            : DIM.none;
    }
  }

  /** The room the camera has to keep in view. */
  bounds(): Box {
    const box: [number, number, number, number, number, number] = [
      Infinity,
      Infinity,
      Infinity,
      -Infinity,
      -Infinity,
      -Infinity,
    ];
    for (const floor of this.shownFloors) {
      const { x, y, z } = this.floorAt(floor.n);
      const racks = this.layout.racks.filter((r) => r.floor === floor.n);
      const high = racks.length
        ? Math.max(0.5, ...racks.map((r) => (r.lv * r.levels) / 1000))
        : 2.2;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.min(box[2], z);
      box[3] = Math.max(box[3], x + floor.w / 1000);
      box[4] = Math.max(box[4], y + floor.d / 1000);
      box[5] = Math.max(box[5], z + high);
    }
    return box;
  }

  /** Points that have to stay in view: every floor, low and high. */
  corners(): [number, number, number][] {
    const bounds = this.bounds();
    const floors = this.shownFloors;
    if (floors.some((floor) => !floor.shape))
      return [bounds[0], bounds[3]].flatMap((x) =>
        [bounds[1], bounds[4]].flatMap((y): [number, number, number][] => [
          [x, y, bounds[2]],
          [x, y, bounds[5]],
        ]),
      );
    return floors.flatMap((floor, i) => {
      const at = this.floorAt(floor.n);
      const high = i === floors.length - 1 ? bounds[5] : at.z + 2.2;
      return floor.shape!.flatMap(([x, y]): [number, number, number][] => [
        [at.x + x / 1000, at.y + y / 1000, at.z],
        [at.x + x / 1000, at.y + y / 1000, high],
      ]);
    });
  }
}
