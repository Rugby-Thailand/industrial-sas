/** The building: floors, walls, areas, things that stand there, and racks. */
import { rimOf, type Turn } from "../../../../convex/model/storageMap/shape";
import type {
  AreaKind,
  LayoutArea,
  LayoutFloor,
  LayoutRack,
} from "../../../../convex/model/storageMap/language";
import { PAINT, type BoxList, type Paint, type Plate } from "./boxes";
import { ringOnMap, turnOnMap, wallStrips, type FloorAt } from "./geometry";
import type { Palette, Rgb } from "./palette";

const WALL = 0.12;
/** Walls are cut low, so they never hide the stock. */
const WALL_UP = 0.3;
const WALL_DOWN = 0.35;

export interface BuildingTarget {
  readonly boxes: BoxList;
  readonly plates: Plate[];
  readonly palette: Palette;
}

export function drawFloor(to: BuildingTarget, floor: LayoutFloor, at: FloorAt) {
  const { boxes, plates, palette } = to;
  const { x, y, z } = at;
  const w = floor.w / 1000;
  const d = floor.d / 1000;
  const { wall, floor: ground } = palette.surface;
  boxes.ground = z;
  const high = WALL_DOWN + WALL_UP;
  if (floor.shape || floor.holes) {
    const rim = ringOnMap(rimOf(floor), at);
    const holes = (floor.holes ?? []).map((hole) => ringOnMap(hole, at));
    plates.push({
      ring: rim,
      holes,
      bottom: z - 0.05,
      top: z,
      colour: ground,
      paint: PAINT.floor,
      ground: z,
    });
    for (const ring of [rim, ...holes.map((hole) => [...hole].reverse())])
      for (const strip of wallStrips(ring, WALL)) {
        boxes.turn = strip.turn;
        boxes.add(
          strip.x,
          strip.y,
          z - WALL_DOWN,
          strip.length,
          WALL,
          high,
          wall,
          0.2,
          PAINT.solid,
        );
      }
    boxes.turn = undefined;
    return;
  }
  const low = z - WALL_DOWN;
  boxes.add(x, y, low, w, d, WALL_DOWN, ground, 0.12, PAINT.floor);
  const side = (X: number, Y: number, W: number, D: number) =>
    boxes.add(X, Y, low, W, D, high, wall, 0.2, PAINT.solid);
  side(x - WALL, y - WALL, w + 2 * WALL, WALL);
  side(x - WALL, y + d, w + 2 * WALL, WALL);
  side(x - WALL, y, WALL, d);
  side(x + w, y, WALL, d);
}

interface Block {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
  readonly h: number;
}

/** Posts and boards of a shelf. */
export function drawShelving(
  { boxes, palette }: Pick<BuildingTarget, "boxes" | "palette">,
  { x, y, z, w, d, h }: Block,
  boards: number,
) {
  const { steel, shelfPad } = palette.surface;
  const post = 0.06;
  const wide = w >= d;
  const parts = Math.max(1, Math.round(Math.max(w, d) / 2.4));
  for (let i = 0; i <= parts; i++)
    for (const far of [0, 1])
      boxes.add(
        x + (wide ? (i * (w - post)) / parts : far * (w - post)),
        y + (wide ? far * (d - post) : (i * (d - post)) / parts),
        z,
        post,
        post,
        h,
        steel,
        0.1,
        PAINT.fixture,
      );
  for (let level = 0; level < boards; level++)
    boxes.add(
      x,
      y,
      z + 0.06 + (level * h) / boards,
      w,
      d,
      0.04,
      shelfPad,
      0.35,
      PAINT.fixture,
    );
}

/** An open cage: four posts, with a frame halfway and on top. */
function drawLift({ boxes, palette }: BuildingTarget, block: Block) {
  const { x, y, z, w, d, h } = block;
  const colour = palette.surface.lift;
  const bar = 0.1;
  const put = (
    X: number,
    Y: number,
    Z: number,
    W: number,
    D: number,
    H: number,
    edge: number,
  ) => boxes.add(X, Y, Z, W, D, H, colour, edge, PAINT.fixture);
  put(x, y, z + 0.008, w, d, 0.05, 0.25);
  for (const X of [x, x + w - bar])
    for (const Y of [y, y + d - bar]) put(X, Y, z + 0.05, bar, bar, h, 0.3);
  for (const high of [h * 0.5, h]) {
    const Z = z + high - 0.05;
    for (const Y of [y, y + d - bar]) put(x, Y, Z, w, bar, bar, 0.2);
    for (const X of [x, x + w - bar]) put(X, y, Z, bar, d, bar, 0.2);
  }
}

function drawDesk({ boxes, palette }: BuildingTarget, block: Block) {
  const { x, y, z, w, d, h } = block;
  const colour = palette.surface.desk;
  const board = 0.05;
  const paint = PAINT.fixture;
  boxes.add(x, y, z + h - board, w, d, board, colour, 0.4, paint);
  const high = h - 0.06;
  for (const far of [0, 1])
    if (w > d)
      boxes.add(
        x + far * (w - board),
        y,
        z + 0.01,
        board,
        d,
        high,
        colour,
        0.25,
        paint,
      );
    else
      boxes.add(
        x,
        y + far * (d - board),
        z + 0.01,
        w,
        board,
        high,
        colour,
        0.25,
        paint,
      );
}

/** Steps that climb to one side, with a landing halfway if there is one. */
function drawSteps(
  { boxes, palette }: BuildingTarget,
  area: LayoutArea,
  { x, y, z, w, d, h }: Block,
) {
  const up = area.up!;
  const alongX = up.endsWith("x");
  const backwards = up.startsWith("-");
  const length = alongX ? w : d;
  const landing = (area.landing ?? 0) / 1000;
  const run = length - landing;
  const steps = Math.max(4, Math.round(run / 0.3));
  const before = landing ? Math.round(steps / 2) : steps;
  let from = 0;
  const put = (size: number, high: number) => {
    const at = backwards ? length - from - size : from;
    boxes.add(
      alongX ? x + at : x,
      alongX ? y : y + at,
      z + 0.008,
      alongX ? size : w,
      alongX ? d : size,
      high,
      palette.surface.platform,
      0.4,
      PAINT.fixture,
    );
    from += size;
  };
  for (let i = 0; i < steps; i++) {
    if (landing && i === before) put(landing, (h * before) / steps);
    put(run / steps, (h * (i + 1)) / steps);
  }
}

function drawFixture(to: BuildingTarget, kind: AreaKind, block: Block) {
  const { boxes, palette } = to;
  const { x, y, z, w, d, h } = block;
  const { surface } = palette;
  if (kind === "lift") return drawLift(to, block);
  if (kind === "desk") return drawDesk(to, block);
  if (kind === "shelf") return drawShelving(to, { ...block, z: z + 0.01 }, 3);
  if (kind === "door")
    // A little larger than the wall it sits in.
    return boxes.add(
      x - 0.01,
      y - 0.01,
      z - 0.34,
      w + 0.02,
      d + 0.02,
      0.67,
      surface.door,
      0.1,
      PAINT.fixture,
    );
  boxes.add(
    x,
    y,
    z + 0.01,
    w,
    d,
    h,
    kind === "water" ? surface.lift : surface.steel,
    0.35,
    PAINT.fixture,
  );
}

const FIXTURES: ReadonlySet<AreaKind> = new Set([
  "lift",
  "shelf",
  "desk",
  "water",
  "board",
  "door",
  "post",
]);

export function drawArea(to: BuildingTarget, area: LayoutArea, at: FloorAt) {
  const { boxes, plates, palette } = to;
  const { surface } = palette;
  const { z } = at;
  const block: Block = {
    x: at.x + area.x / 1000,
    y: at.y + area.y / 1000,
    z,
    w: area.w / 1000,
    d: area.d / 1000,
    h: area.h / 1000,
  };
  const { x, y, w, d, h } = block;
  boxes.ground = z;
  if (area.shape) {
    const [colour, paint]: [Rgb, Paint] =
      area.kind === "aisle"
        ? [surface.aisle, PAINT.aisle]
        : area.kind === "closed"
          ? [surface.closed, PAINT.hatched]
          : [surface.platform, PAINT.fixture];
    plates.push({
      ring: ringOnMap(area.shape, at),
      holes: [],
      bottom: z + 0.006,
      top: z + 0.006 + Math.max(h, 0.012),
      colour,
      paint,
      ground: z,
    });
    return;
  }
  boxes.turn = turnOnMap(area.turn, at);
  const solid = Math.max(h, 0.02);
  if (FIXTURES.has(area.kind)) drawFixture(to, area.kind, block);
  else if (area.kind === "stairs" && area.up) drawSteps(to, area, block);
  else if (area.kind === "aisle")
    boxes.add(x, y, z + 0.004, w, d, 0.012, surface.aisle, 0, PAINT.aisle);
  else if (area.kind === "closed")
    boxes.add(
      x,
      y,
      z + 0.008,
      w,
      d,
      solid + (h ? 0.06 : 0),
      surface.closed,
      0.22,
      PAINT.hatched,
    );
  else if (area.kind === "platform")
    boxes.add(
      x,
      y,
      z + 0.008,
      w,
      d,
      solid,
      surface.platform,
      0.25,
      PAINT.fixture,
    );
  else
    // Stairs with no way up in the plan: six steps that go down.
    for (let i = 0; i < 6; i++)
      boxes.add(
        x,
        y + (d * i) / 6,
        z + 0.008,
        w,
        d / 6,
        (Math.max(h, 0.1) * (6 - i)) / 6,
        surface.platform,
        0.4,
        PAINT.fixture,
      );
  boxes.turn = undefined;
}

/** Posts at every bay and a beam under every level. */
export function drawRack(
  { boxes, palette }: BuildingTarget,
  rack: LayoutRack,
  at: FloorAt,
) {
  const x = at.x + rack.x / 1000;
  const y = at.y + rack.y / 1000;
  const bay = rack.bay / 1000;
  const depth = rack.d / 1000;
  const level = rack.lv / 1000;
  const post = 0.09;
  boxes.ground = at.z;
  const turn: Turn | undefined = turnOnMap(rack.turn, at);
  boxes.turn = turn;
  const put = (
    along: number,
    across: number,
    z: number,
    length: number,
    high: number,
  ) =>
    boxes.add(
      x + (rack.down ? across : along),
      y + (rack.down ? along : across),
      z,
      rack.down ? post : length,
      rack.down ? length : post,
      high,
      palette.surface.steel,
      0.1,
      PAINT.fixture,
    );
  for (const across of [0, depth - post]) {
    for (let b = 0; b <= rack.bays; b++)
      put(
        b * bay - post / 2,
        across,
        at.z + 0.03,
        post,
        level * (rack.levels - 1) + 1.1,
      );
    for (let l = 1; l < rack.levels; l++)
      put(0, across, at.z + l * level - 0.1, rack.bays * bay, 0.1);
  }
  boxes.turn = undefined;
}
