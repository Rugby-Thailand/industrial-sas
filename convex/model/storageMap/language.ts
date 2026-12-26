/**
 * The layout language: metres in, integer millimetres out.
 *
 * A layout file under `layouts/` describes one building with the functions of
 * `LayoutApi`. `compileLayout` runs it and returns the plain data that the
 * map, the checks and the sync to the database use. Pure: the same file always
 * gives the same layout.
 *
 * There is no rule for a whole warehouse. Every row, rack or place names its
 * own pallet size and how many pallets may stand on top of each other.
 */
import {
  makeTurn,
  ringArea,
  ringBounds,
  type FloorShape,
  type Outlined,
  type Point,
  type Ring,
  type Turn,
} from "./shape";

/** A name in both languages, or one name that is the same in both. */
export type Label = string | { readonly th: string; readonly en: string };

/** What a place is for. No value: normal storage. */
export type PlaceUse =
  /** A shelf: every level has its own board, so nothing stands on a pallet. */
  | "shelf"
  /** Goods booked to leave wait here. */
  | "out";

export type AreaKind =
  | "aisle"
  | "closed"
  | "platform"
  | "stairs"
  | "lift"
  | "shelf"
  | "desk"
  | "water"
  | "board"
  | "door"
  | "post";

/** The pallet a place is planned for, in millimetres. */
export interface Load {
  readonly w: number;
  readonly d: number;
  readonly h: number;
  /** Pallets on top of each other. 0: as many as fit under the height. */
  readonly high: number;
  /** How the pallets stand when the plan says so: columns, then rows. */
  readonly grid?: readonly [number, number] | undefined;
}

export interface LayoutFloor extends FloorShape {
  readonly n: number;
  readonly name?: string | undefined;
  /** Offset of the floor inside the building. */
  readonly x: number;
  readonly y: number;
  /** Height above the ground floor. */
  readonly z: number;
  /** Clear height. */
  readonly h: number;
}

export interface LayoutPlace extends Outlined {
  readonly code: string;
  /** The row or rack it belongs to. */
  readonly group: string;
  readonly floor: number;
  /** Height of its floor or shelf board above the building floor. */
  readonly z: number;
  readonly h: number;
  /** Rack level from 1, or 0 on the floor. */
  readonly level: number;
  /** The rack upright it belongs to, or "". */
  readonly bay: string;
  readonly rack?: boolean | undefined;
  readonly use?: PlaceUse | undefined;
  readonly load: Load;
}

export interface LayoutArea extends Outlined {
  readonly kind: AreaKind;
  /** Absent: the map names it by its kind. */
  readonly label?: Label | undefined;
  readonly floor: number;
  readonly h: number;
  /** Stairs: the way up and the depth of the landing. */
  readonly up?: "x" | "-x" | "y" | "-y" | undefined;
  readonly landing?: number | undefined;
}

export interface LayoutRack {
  readonly name: string;
  readonly floor: number;
  readonly x: number;
  readonly y: number;
  readonly bay: number;
  readonly d: number;
  /** Height of one level. */
  readonly lv: number;
  readonly bays: number;
  readonly levels: number;
  /** Runs along the depth of the floor instead of its width. */
  readonly down: boolean;
  readonly turn?: Turn | undefined;
}

export interface LayoutSign {
  readonly floor: number;
  readonly group: string;
  readonly x: number;
  readonly y: number;
}

/** A size that somebody still has to check on site. Values in metres. */
export interface LayoutMeasure {
  readonly id: string;
  readonly label: Label;
  readonly value: number;
  readonly used: number;
  /** Where the value comes from. */
  readonly from: Label;
  /** Its number on the measuring sheet. */
  readonly no?: number | undefined;
}

export interface LayoutLimit {
  readonly label: Label;
  readonly need: number;
  readonly have: number;
}

export interface CompiledLayout {
  readonly name: string;
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly shape?: Ring | undefined;
  readonly floors: readonly LayoutFloor[];
  readonly places: readonly LayoutPlace[];
  readonly areas: readonly LayoutArea[];
  readonly racks: readonly LayoutRack[];
  readonly signs: readonly LayoutSign[];
  readonly measures: readonly LayoutMeasure[];
  readonly limits: readonly LayoutLimit[];
}

type Corners = readonly Point[];

interface LoadOptions {
  readonly pallet?: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  /** Pallets on top of each other. */
  readonly high?: number;
  /** How they stand: columns, then rows. */
  readonly fits?: readonly [number, number];
}
interface PlaceOptions {
  readonly use?: PlaceUse;
  /** Free height above the place, when it differs from the floor. */
  readonly height?: number;
}
interface At {
  readonly x?: number;
  readonly y?: number;
  /** Degrees, about the first corner. */
  readonly turn?: number;
}

export type StripItem =
  | number
  | ({
      readonly t: "spot";
      readonly len: number;
      readonly width?: number;
      readonly depth?: number;
    } & LoadOptions &
      PlaceOptions)
  | ({
      readonly t: "cells";
      readonly n: number;
      readonly over?: number;
    } & LoadOptions &
      PlaceOptions)
  | StripArea
  | { readonly t: "gap"; readonly len: number };

interface StripArea {
  readonly t: "aisle" | "closed";
  readonly len: number;
  readonly label?: Label | undefined;
}

interface StripOptions extends At, LoadOptions, PlaceOptions {
  readonly width?: number;
  readonly depth?: number;
  /** Put between every two lengths that follow each other. */
  readonly between?: StripArea;
  /** First number, and how it goes on. */
  readonly from?: number;
  readonly step?: number;
  /** Where along the row its sign hangs. */
  readonly sign?: number;
}

interface BoxOptions extends At {
  readonly width?: number;
  readonly depth?: number;
  readonly height?: number;
  readonly outline?: Corners;
  readonly label?: Label;
}
interface SizedBox extends BoxOptions {
  readonly width: number;
  readonly depth: number;
}
type AreaBox = SizedBox | (BoxOptions & { readonly outline: Corners });

export interface LayoutApi {
  building(
    name: string,
    o: {
      readonly width?: number;
      readonly depth?: number;
      readonly height?: number;
      readonly outline?: Corners;
    },
  ): void;
  floor(
    n: number,
    o?: {
      readonly name?: string;
      /** Height above the ground floor. Default: on top of the last floor. */
      readonly at?: number;
      readonly x?: number;
      readonly y?: number;
      readonly width?: number;
      readonly depth?: number;
      readonly height?: number;
      readonly outline?: Corners;
      readonly holes?: readonly Corners[];
    },
  ): void;
  /** A size to check on site. The layout uses what was measured, if known. */
  measure(
    id: string,
    label: Label,
    value: number,
    o?: { readonly no?: number; readonly from?: Label },
  ): number;
  /** What must fit in what, so a wrong size is explained in one line. */
  limit(label: Label, need: number, have: number): void;
  /** Places one after another down the floor. `#` in the code is the number. */
  column(
    code: string,
    o: StripOptions & { readonly width: number },
    items: readonly StripItem[],
  ): void;
  /** Places one after another across the floor. */
  row(
    code: string,
    o: StripOptions & { readonly depth: number },
    items: readonly StripItem[],
  ): void;
  grid(
    code: string,
    o: At &
      LoadOptions &
      PlaceOptions & {
        readonly width: number;
        readonly depth: number;
        readonly rows?: number;
        readonly cols?: number;
        readonly between?: StripArea;
        readonly from?: number;
        readonly step?: number;
      },
  ): void;
  rack(
    name: string,
    o: At &
      LoadOptions & {
        readonly bays?: number;
        readonly levels?: number;
        readonly slots?: number;
        readonly bay?: number;
        readonly level?: number;
        readonly depth?: number;
        readonly along?: "x" | "y";
        /** `%b` is the bay, `%l` the level, `%s` the slot, counted as bays are. */
        readonly code?: string;
        readonly from?: number;
        readonly step?: number;
      },
  ): void;
  /** One place with a code of its own. */
  place(
    code: string,
    o: At &
      LoadOptions &
      PlaceOptions & { readonly width: number; readonly depth: number },
  ): void;
  /** One entry of a row or column with its own size. */
  spot(
    len: number,
    o?: { readonly width?: number; readonly depth?: number } & LoadOptions &
      PlaceOptions,
  ): StripItem;
  /** Equal places that share what is left of the row, or a length of their own. */
  cells(
    count: number,
    o?: { readonly over?: number } & LoadOptions & PlaceOptions,
  ): StripItem;
  gap(len: number): StripItem;
  aisle(len: number, label?: Label): StripArea;
  aisle(o: AreaBox): void;
  closed(len: number, label?: Label): StripArea;
  closed(label: Label, o: AreaBox): void;
  platform(label: Label, o: AreaBox): void;
  stairs(
    o: AreaBox & {
      readonly up?: "x" | "-x" | "y" | "-y";
      readonly landing?: number;
    },
  ): void;
  lift(label: Label, o: AreaBox): void;
  shelf(label: Label, o: AreaBox): void;
  desk(o: AreaBox): void;
  water(o: AreaBox): void;
  board(o: AreaBox): void;
  door(o: AreaBox): void;
  post(o: BoxOptions): void;
}

export class LayoutError extends Error {
  override readonly name = "LayoutError";
}

/**
 * Used only where the layout says nothing: every place from before layouts
 * were code. The common pallet has to fit, or the map refuses it there.
 */
export const DEFAULT_LOAD: Load = { w: 1200, d: 1000, h: 1450, high: 0 };

/** Racks, bays, levels and slots of one layout stay under this. */
const MAX_PARTS = 200_000;

const mm = (metres: number) => Math.round(metres * 1000);
const fail = (text: string): never => {
  throw new LayoutError(text);
};
/** Array.prototype.at for a strict index. */
const share = (total: number, part: number, parts: number) =>
  Math.floor((total * part) / parts);

/** Fills in what a caller leaves undefined, without `undefined` keys. */
function defined<T extends object>(o: T): T {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as T;
}

const codeOf = (pattern: string, i: number) =>
  pattern.includes("#")
    ? pattern.replace(/#+/, (m) => String(i).padStart(m.length, "0"))
    : `${pattern}${i}`;
const groupOf = (pattern: string) => pattern.replace(/-?#+.*$/, "");

/**
 * Runs a layout file. `given` holds sizes measured on site by the name of
 * their `measure()`; they replace the value in the file.
 */
export function compileLayout(
  define: (api: LayoutApi) => void,
  given: Readonly<Record<string, number>> = {},
): CompiledLayout {
  const floors: LayoutFloor[] = [];
  const places: LayoutPlace[] = [];
  const areas: LayoutArea[] = [];
  const racks: LayoutRack[] = [];
  const signs: LayoutSign[] = [];
  const measures: LayoutMeasure[] = [];
  const limits: LayoutLimit[] = [];
  let head:
    { name: string; w: number; d: number; h: number; shape?: Ring } | undefined;
  let current: LayoutFloor | undefined;
  let parts = 0;
  // While somebody tries measured values, a row may stick out past the wall,
  // so the map can show it. The checks still report it.
  const loose = Object.keys(given).length > 0 ? -200 : 0;

  const count = () => {
    if (++parts > MAX_PARTS) fail("This layout has too many parts");
  };
  const size = (value: number | undefined, what: string, min = 0) =>
    typeof value === "number" && Number.isFinite(value) && value >= min
      ? mm(value)
      : fail(`${what} needs a number of metres`);
  const whole = (value: number, what: string) => {
    if (!Number.isInteger(value) || value < 1 || value > 20_000)
      fail(`${what} needs a whole number above 0`);
    return value;
  };
  const building = () => head ?? fail("Start with building(…)");
  const here = (): LayoutFloor => {
    if (current) return current;
    const { w, d, h, shape } = building();
    current = { n: 1, x: 0, y: 0, z: 0, w, d, h, ...(shape ? { shape } : {}) };
    floors.push(current);
    return current;
  };
  const ringOf = (corners: Corners, what: string): Ring => {
    if (corners.length < 3) fail(`${what} needs at least 3 corners`);
    const ring = corners.map(
      ([x, y]) => [size(x, what, -1e4), size(y, what, -1e4)] as const,
    );
    const area = ringArea(ring);
    if (area === 0) fail(`${what} has no area`);
    return area < 0 ? ring.reverse() : ring;
  };
  const turnOf = (o: At, x: number, y: number) =>
    o.turn ? { turn: makeTurn(o.turn, x, y) } : {};
  const loadOf = (o: LoadOptions, up: Load = DEFAULT_LOAD): Load => {
    if (!o.pallet && o.high === undefined && !o.fits) return up;
    if (o.high !== undefined) whole(o.high, "high");
    const grid = o.fits ?? (o.pallet ? undefined : up.grid);
    return {
      w: o.pallet ? size(o.pallet.width, "pallet width", 0.3) : up.w,
      d: o.pallet ? size(o.pallet.depth, "pallet depth", 0.3) : up.d,
      h: o.pallet ? size(o.pallet.height, "pallet height", 0.3) : up.h,
      high: o.high ?? up.high,
      ...(grid ? { grid } : {}),
    };
  };
  const extra = (o: PlaceOptions, up: PlaceOptions = {}) => {
    const use = o.use ?? up.use;
    const height = o.height ?? up.height;
    return {
      ...(use ? { use } : {}),
      ...(height ? { h: size(height, "height", 0.1) } : {}),
    };
  };
  const addPlace = (
    p: Outlined &
      Pick<LayoutPlace, "code" | "group" | "load"> &
      Partial<LayoutPlace>,
  ) => {
    count();
    const f = here();
    places.push({ z: 0, h: f.h, level: 0, bay: "", ...p, floor: f.n });
  };
  const addArea = (area: Omit<LayoutArea, "floor">) => {
    count();
    areas.push(defined({ ...area, floor: here().n }));
  };
  const box = (
    kind: AreaKind,
    label: Label | undefined,
    o: BoxOptions,
    more: Partial<LayoutArea> = {},
  ) => {
    const h = size(o.height ?? 0, "height");
    if (o.outline) {
      const shape = ringOf(o.outline, "outline");
      return addArea({ kind, label, ...ringBounds(shape), h, shape, ...more });
    }
    // A door may sit in the thickness of the wall.
    const low = kind === "door" ? -1 : loose;
    const x = size(o.x ?? 0, "x", low);
    const y = size(o.y ?? 0, "y", low);
    addArea({
      kind,
      label,
      x,
      y,
      w: size(o.width, "width"),
      d: size(o.depth, "depth"),
      h,
      ...turnOf(o, x, y),
      ...more,
    });
  };

  const strip = (
    axis: "x" | "y",
    pattern: string,
    o: StripOptions,
    items: readonly StripItem[],
  ) => {
    const down = axis === "y";
    const x0 = size(o.x ?? 0, "x", loose);
    const y0 = size(o.y ?? 0, "y", loose);
    const cross = size(down ? o.width : o.depth, down ? "width" : "depth");
    const own = loadOf(o);
    const way = turnOf(o, x0, y0);
    const group = groupOf(pattern);
    if (o.sign !== undefined) {
      const at = size(o.sign, "sign");
      signs.push({
        floor: here().n,
        group,
        ...(down ? { x: x0 + cross / 2, y: at } : { x: at, y: y0 + cross / 2 }),
      });
    }
    type Entry = Exclude<StripItem, number> & { auto?: boolean };
    const list: Entry[] = [];
    for (const raw of items) {
      const item: Entry =
        typeof raw === "number" ? { t: "spot", len: raw } : raw;
      if (o.between && item.t === "spot" && list[list.length - 1]?.t === "spot")
        list.push({ ...o.between, auto: true });
      list.push(item);
    }
    const shared = list.reduce(
      (a, it) => a + (it.t === "cells" && it.over === undefined ? it.n : 0),
      0,
    );
    const lengthOf = (it: Entry) =>
      it.t === "cells"
        ? it.over === undefined
          ? 0
          : size(it.over, "over")
        : size(it.len, down ? "depth" : "width");
    const left = shared
      ? size(down ? o.depth : o.width, down ? "depth" : "width") -
        list.reduce((a, it) => a + lengthOf(it), 0)
      : 0;
    if (shared && left <= 0) fail(`${pattern}: no length left for cells()`);

    let pos = 0;
    let seen = 0;
    let num = o.from ?? 1;
    const step = o.step ?? 1;
    const at = (from: number, len: number, across: number): Outlined =>
      down
        ? { x: x0, y: y0 + from, w: across, d: len }
        : { x: x0 + from, y: y0, w: len, d: across };
    const add = (
      it: LoadOptions & PlaceOptions,
      from: number,
      len: number,
      across: number,
    ) => {
      addPlace({
        code: codeOf(pattern, num),
        group,
        ...at(from, len, across),
        load: loadOf(it, own),
        ...extra(it, o),
        ...way,
      });
      num += step;
    };
    const crossOf = (it: Entry | undefined) => {
      const value = it?.t === "spot" ? (down ? it.width : it.depth) : undefined;
      return value === undefined ? cross : size(value, "width");
    };
    list.forEach((it, i) => {
      // What the shared cells before this entry already took.
      const start = pos + (shared ? share(left, seen, shared) : 0);
      if (it.t === "cells") {
        if (it.over !== undefined) {
          const all = size(it.over, "over");
          for (let c = 0; c < it.n; c++) {
            const a = share(all, c, it.n);
            add(it, start + a, share(all, c + 1, it.n) - a, cross);
          }
          pos += all;
        } else {
          for (let c = 0; c < it.n; c++, seen++) {
            const a = share(left, seen, shared);
            add(it, pos + a, share(left, seen + 1, shared) - a, cross);
          }
        }
        return;
      }
      const len = lengthOf(it);
      if (it.t === "spot") add(it, start, len, crossOf(it));
      else if (it.t !== "gap")
        addArea({
          kind: it.t,
          label: it.label,
          ...at(
            start,
            len,
            it.auto
              ? Math.max(crossOf(list[i - 1]), crossOf(list[i + 1]))
              : cross,
          ),
          h: 0,
          ...way,
        });
      pos += len;
    });
  };

  const api: LayoutApi = {
    building(name, o) {
      if (head) fail("One building per file");
      const h = size(o.height ?? 3.3, "height", 0.1);
      if (o.outline) {
        const shape = ringOf(o.outline, "outline");
        const b = ringBounds(shape);
        head = { name, w: b.x + b.w, d: b.y + b.d, h, shape };
      } else {
        head = {
          name,
          w: size(o.width, "width", 0.1),
          d: size(o.depth, "depth", 0.1),
          h,
        };
      }
    },
    floor(n, o = {}) {
      const b = building();
      if (floors.some((f) => f.n === n)) fail(`Floor ${n} is already there`);
      const last = floors[floors.length - 1];
      const shape = o.outline
        ? ringOf(o.outline, "outline")
        : o.width === undefined && o.depth === undefined
          ? b.shape
          : undefined;
      const span = shape && ringBounds(shape);
      current = {
        n,
        x: size(o.x ?? 0, "x", loose),
        y: size(o.y ?? 0, "y", loose),
        z: o.at !== undefined ? size(o.at, "at") : last ? last.z + last.h : 0,
        w: span
          ? span.x + span.w
          : o.width === undefined
            ? b.w
            : size(o.width, "width"),
        d: span
          ? span.y + span.d
          : o.depth === undefined
            ? b.d
            : size(o.depth, "depth"),
        h: o.height === undefined ? b.h : size(o.height, "height"),
        ...(shape ? { shape } : {}),
        ...(o.holes ? { holes: o.holes.map((r) => ringOf(r, "holes")) } : {}),
        ...(o.name ? { name: o.name } : {}),
      };
      floors.push(current);
    },
    measure(id, label, value, o = {}) {
      if (measures.some((m) => m.id === id)) fail(`${id} is measured twice`);
      size(value, id);
      const known = given[id];
      const used =
        known !== undefined && Number.isFinite(known) && known >= 0
          ? known
          : value;
      measures.push(
        defined({ id, label, value, used, no: o.no, from: o.from ?? "" }),
      );
      return used;
    },
    limit(label, need, have) {
      limits.push({ label, need: mm(need), have: mm(have) });
    },
    column: (code, o, items) => strip("y", code, o, items),
    row: (code, o, items) => strip("x", code, o, items),
    grid(code, o) {
      const x = size(o.x ?? 0, "x", loose);
      const y = size(o.y ?? 0, "y", loose);
      const w = size(o.width, "width");
      const d = size(o.depth, "depth");
      const rows = whole(o.rows ?? 1, "rows");
      const cols = whole(o.cols ?? 1, "cols");
      const apart = o.between ? size(o.between.len, "between") : 0;
      const net = d - apart * (rows - 1);
      const load = loadOf(o);
      const way = turnOf(o, x, y);
      const more = extra(o);
      let num = o.from ?? 1;
      for (let r = 0; r < rows; r++) {
        const yy = y + share(net, r, rows) + r * apart;
        const dd = share(net, r + 1, rows) - share(net, r, rows);
        for (let c = 0; c < cols; c++) {
          const xx = share(w, c, cols);
          addPlace({
            code: codeOf(code, num),
            group: groupOf(code),
            x: x + xx,
            y: yy,
            w: share(w, c + 1, cols) - xx,
            d: dd,
            load,
            ...more,
            ...way,
          });
          num += o.step ?? 1;
        }
        if (o.between && r < rows - 1)
          addArea({
            kind: o.between.t,
            label: o.between.label,
            x,
            y: yy + dd,
            w,
            d: apart,
            h: 0,
            ...way,
          });
      }
    },
    rack(name, o) {
      const f = here();
      const x = size(o.x ?? 0, "x", loose);
      const y = size(o.y ?? 0, "y", loose);
      const bay = size(o.bay ?? 2.7, "bay");
      const d = size(o.depth ?? 1.1, "depth");
      const lv = size(o.level ?? 1.6, "level");
      const bays = whole(o.bays ?? 1, "bays");
      const levels = whole(o.levels ?? 1, "levels");
      const slots = whole(o.slots ?? 1, "slots");
      const down = o.along === "y";
      const load = loadOf(o);
      const way = turnOf(o, x, y);
      racks.push({
        name,
        x,
        y,
        bay,
        d,
        lv,
        bays,
        levels,
        down,
        floor: f.n,
        ...way,
      });
      for (let b = 0; b < bays; b++)
        for (let s = 0; s < slots; s++)
          for (let l = 0; l < levels; l++) {
            const along = b * bay + share(bay, s, slots);
            const len = Math.floor(bay / slots);
            const step = o.step ?? 1;
            const nth = String((o.from ?? 1) + b * step);
            const slot = String(step < 0 ? slots - s : s + 1);
            const stem = o.code
              ? o.code
                  .slice(0, o.code.indexOf("%l"))
                  .replace("%b", nth)
                  .replace(/-$/, "") + (slots > 1 ? `/${slot}` : "")
              : `${name}-${String(b + 1).padStart(2, "0")}${slots > 1 ? "ABCDEFGH".charAt(s) : ""}`;
            addPlace({
              code:
                o.code
                  ?.replace("%b", nth)
                  .replace("%l", String(l + 1))
                  .replace("%s", slot) ?? `${stem}-${l + 1}`,
              group: name,
              bay: stem,
              level: l + 1,
              ...(down
                ? { x, y: y + along, w: d, d: len }
                : { x: x + along, y, w: len, d }),
              z: l * lv,
              h: lv,
              rack: true,
              load,
              ...way,
            });
          }
    },
    place(code, o) {
      const x = size(o.x ?? 0, "x", loose);
      const y = size(o.y ?? 0, "y", loose);
      addPlace({
        code,
        group: code,
        x,
        y,
        w: size(o.width, "width"),
        d: size(o.depth, "depth"),
        load: loadOf(o),
        ...extra(o),
        ...turnOf(o, x, y),
      });
    },
    spot: (len, o = {}) => ({ t: "spot", len, ...o }),
    cells: (n, o = {}) => ({ t: "cells", n: whole(n, "cells()"), ...o }),
    gap: (len) => ({ t: "gap", len }),
    aisle: ((a: number | AreaBox, label?: Label) =>
      typeof a === "number"
        ? { t: "aisle", len: a, label }
        : box("aisle", a.label, a)) as LayoutApi["aisle"],
    closed: ((a: number | Label, b?: Label | AreaBox) =>
      typeof a === "number"
        ? { t: "closed", len: a, label: b as Label | undefined }
        : box("closed", a, b as AreaBox)) as LayoutApi["closed"],
    platform: (label, o) => box("platform", label, o),
    stairs: (o) =>
      box(
        "stairs",
        o.label,
        o,
        o.up
          ? {
              up: o.up,
              ...(o.landing ? { landing: size(o.landing, "landing") } : {}),
            }
          : {},
      ),
    lift: (label, o) => box("lift", label, o),
    shelf: (label, o) => box("shelf", label, o),
    desk: (o) => box("desk", o.label, o),
    water: (o) => box("water", o.label, o),
    board: (o) => box("board", o.label, o),
    door: (o) => box("door", o.label, o),
    post: (o) =>
      box("post", o.label, { width: 0.3, depth: 0.3, height: 2.6, ...o }),
  };

  define(api);
  const { name, w, d, h, shape } = building();
  here();
  return {
    name,
    w,
    d,
    h,
    ...(shape ? { shape } : {}),
    floors,
    places,
    areas,
    racks,
    signs,
    measures,
    limits,
  };
}
