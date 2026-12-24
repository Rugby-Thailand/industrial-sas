/** Names on the floor: places, rows, racks, areas. Drawn where they fit. */
import type {
  AreaKind,
  LayoutArea,
} from "../../../../convex/model/storageMap/language";
import { project, type Lens } from "./camera";
import { clamp, turnOnMap, type Box } from "./geometry";
import { chordOf, type Chord, type Ink } from "./ink";
import type { MapModel, PlaceGroup } from "./model";
import { placeAt } from "./picking";
import type { PlaceNode } from "./placeBoxes";
import type { MapFilter, MapLabels, MapPoint, MapShow } from "./types";

export interface NameScene {
  readonly ink: Ink;
  readonly model: MapModel;
  readonly lens: Lens;
  readonly labels: MapLabels;
  readonly show: MapShow;
  readonly filter: MapFilter | null;
  /** Its own pin names it. */
  readonly pinned: number;
}

/** Below this a place is too small for a name, in pixels. */
const SMALLEST_PLACE = 13;
/** Checking what hides a name costs time for each pair of places. */
const MOST_CHECKS = 500_000;

const rowOf = (node: PlaceNode) => `${node.place.floor}|${node.place.group}`;

/** Free room of a place, or of all levels of a bay in 2D. */
function roomLeft(model: MapModel, filter: MapFilter, node: PlaceNode) {
  if (!filter.room) return 0;
  return model
    .codesOf(node)
    .reduce((sum, code) => sum + (filter.room!.get(code) ?? 0), 0);
}

interface PlaceName {
  readonly node: PlaceNode;
  readonly chord: Chord;
  readonly size: number;
  /** The whole name, the short one, and the last part only. */
  readonly forms: readonly string[];
  readonly like: string;
  readonly room: number;
}

/**
 * Names of places. All places of a row use the same form, the shortest one
 * that any of them needs. Returns the rows that need their own name.
 */
export function placeNames(scene: NameScene) {
  const { ink, model, lens, labels, show, filter, pinned } = scene;
  const flat = lens.depth < 0.5;
  const choosing = filter?.room !== undefined;
  /** Rows with a place that shows no full name. */
  const shortened = new Set<string>();
  const named = new Set<string>();
  const big: PlaceNode[] = [];
  for (const node of model.nodes) {
    if (!node.visible || node.index === pinned) continue;
    const { box, place } = node;
    if (flat && place.level > 1) continue;
    const size = Math.max(box[3] - box[0], box[4] - box[1]) * lens.pixels;
    if (size < SMALLEST_PLACE) shortened.add(rowOf(node));
    else if (flat || !place.rack) big.push(node);
  }
  const strict = !flat && big.length * model.nodes.length < MOST_CHECKS;

  const ready: PlaceName[] = [];
  /** Per row: 0 for the whole name, 1 for the short one. */
  const formOf = new Map<string, number>();
  for (const node of big) {
    const { box, place, look, turn } = node;
    const chord = chordOf(lens, box, flat ? box[2] : box[5], turn);
    if (
      chord.x < -20 ||
      chord.x > ink.width + 20 ||
      chord.y < -20 ||
      chord.y > ink.height + 20
    )
      continue;
    const name = model.shortName(
      place.floor,
      flat && place.bay ? place.bay : look.name,
    );
    // In steps: the browser prepares the letters again for every other size.
    const size =
      Math.round(
        clamp(Math.min(chord.height * 0.5, chord.width / 3.2), 10.5, 15) * 2,
      ) / 2;
    const room = filter ? roomLeft(model, filter, node) : 0;
    const forms = room
      ? [`${name}  ${labels.room(room)}`, labels.room(room)]
      : [
          ...(look.closed && !choosing ? [labels.closed(name)] : []),
          name,
          name.slice(name.lastIndexOf("-") + 1),
        ];
    const fits = (form: string, spare: number) =>
      ink.measure(form, size, true) + spare < chord.width;
    const form =
      chord.height <= size * 1.05
        ? -1
        : fits(forms[0]!, 6)
          ? 0
          : fits(forms[1]!, 4)
            ? 1
            : -1;
    if (form < 0 || (!show.names && !choosing)) {
      shortened.add(rowOf(node));
      continue;
    }
    const like = `${rowOf(node)}|${room > 0}|${look.closed}`;
    formOf.set(like, Math.max(formOf.get(like) ?? 0, form));
    ready.push({ node, chord, size, forms, like, room });
  }
  // In 3D the nearest name wins.
  if (!flat) ready.sort((a, b) => b.chord.y - a.chord.y);
  for (const { node, chord, size, forms, like, room } of ready) {
    const form = formOf.get(like)!;
    const name = forms[form]!;
    if (form) shortened.add(rowOf(node));
    const width = ink.measure(name, size, true);
    if (!flat && !ink.free(chord.x, chord.y, width + 4, size)) continue;
    if (strict) {
      const front = placeAt(model, lens, chord.x, chord.y);
      if (front >= 0 && front !== node.index) continue;
    }
    named.add(rowOf(node));
    ink.take(chord.x, chord.y, width, size);
    const { css } = ink.palette;
    ink.text(name, chord.x, chord.y, {
      size,
      bold: true,
      colour: room
        ? css.pick
        : model.lit && !model.lit[node.index]
          ? css.quiet
          : css.ink,
      halo: !flat || model.view.mode !== "stock" || choosing,
    });
    if (node.look.issue) issueMark(ink, chord.x + width / 2 + 9, chord.y);
  }
  return new Set(
    [...model.groups.keys()].filter(
      (row) => shortened.has(row) || !named.has(row),
    ),
  );
}

/** Somebody reported a problem with this place. */
function issueMark(ink: Ink, x: number, y: number) {
  const { css } = ink.palette;
  ink.plate(x, y, 13, 13, 6.5, css.issue);
  ink.text("!", x, y + 0.5, { size: 10, bold: true, colour: css.halo });
}

/** Signs for people who do not read the names, on a 24 by 24 grid. */
const SIGNS: Partial<Record<AreaKind, string>> = {
  lift: "M4 3h16v18H4zM7.5 10.5 10 7l2.5 3.5zM11.5 13.5 14 17l2.5-3.5z",
  stairs: "M3 20h4.5v-4.5H12V11h4.5V6.5H21",
  desk: "M3 8h18M5 8v11M19 8v11M13 8v5h6",
  water:
    "M12 3c3.6 4.3 5.5 7.2 5.5 10.2a5.5 5.5 0 0 1-11 0C6.5 10.2 8.4 7.3 12 3z",
  board: "M4 4h16v11H4zM8 8h8M8 11h5M12 15v6",
  shelf: "M4 3v18M20 3v18M4 8h16M4 14h16M4 20h16",
};
const signPaths = new Map<string, Path2D>();

function drawSign(
  { g, palette }: Ink,
  drawing: string,
  x: number,
  y: number,
  size: number,
) {
  let path = signPaths.get(drawing);
  if (!path) signPaths.set(drawing, (path = new Path2D(drawing)));
  g.save();
  g.translate(x - size / 2, y - size / 2);
  g.scale(size / 24, size / 24);
  g.lineJoin = g.lineCap = "round";
  g.strokeStyle = palette.css.halo;
  g.lineWidth = 6;
  g.globalAlpha = 0.85;
  g.stroke(path);
  g.globalAlpha = 1;
  g.strokeStyle = palette.css.quiet;
  g.lineWidth = 2.2;
  g.stroke(path);
  g.restore();
}

const AREA_TEXT = 12;

/** A sign, a name, or both: whatever fits in the area. */
export function areaNames(scene: NameScene) {
  const { model, show } = scene;
  if (!show.areas) return;
  for (const area of model.layout.areas)
    if (model.shows(area.floor) && area.kind !== "door" && area.kind !== "post")
      areaName(scene, area);
}

function areaName({ ink, model, lens, labels }: NameScene, area: LayoutArea) {
  const sign = SIGNS[area.kind];
  if ((Math.max(area.w, area.d) / 1000) * lens.pixels < (sign ? 15 : 40))
    return;
  const name = labels.area(area);
  if (name === null && !sign) return;
  const at = model.floorAt(area.floor);
  const x = at.x + area.x / 1000;
  const y = at.y + area.y / 1000;
  // On stairs the name lies halfway up.
  const high = area.kind === "stairs" && area.up ? area.h / 2 : area.h;
  const z = at.z + high / 1000 + 0.05;
  const box: Box = [x, y, z, x + area.w / 1000, y + area.d / 1000, z];
  const chord = chordOf(lens, box, z, turnOnMap(area.turn, at));
  const free = (width: number, height: number) =>
    ink.free(chord.x, chord.y, width, height) &&
    placeAt(model, lens, chord.x, chord.y) < 0;
  const style = {
    size: AREA_TEXT,
    colour: ink.palette.css.quiet,
    halo: true,
  };
  const text = name ?? "";
  const width = ink.measure(text, AREA_TEXT);
  const signSize = sign
    ? clamp(Math.min(chord.width, chord.height) * 0.62, 11, 17)
    : 0;
  if (
    name &&
    sign &&
    chord.width > width + signSize + 20 &&
    chord.height > 15 &&
    free(width + signSize + 5, 16)
  ) {
    ink.take(chord.x, chord.y, width + signSize + 5, 16);
    drawSign(ink, sign, chord.x - width / 2 - 2.5, chord.y, signSize);
    ink.text(text, chord.x + signSize / 2 + 2.5, chord.y, style);
  } else if (
    name &&
    width + 12 < chord.width &&
    chord.height > 15 &&
    free(width, 16)
  ) {
    ink.take(chord.x, chord.y, width, 16);
    ink.text(text, chord.x, chord.y, style);
  } else if (
    sign &&
    Math.min(chord.width, chord.height) > 9 &&
    free(signSize, signSize)
  ) {
    ink.take(chord.x, chord.y, signSize, signSize);
    drawSign(ink, sign, chord.x, chord.y, signSize);
  } else if (
    name &&
    !sign &&
    lens.depth < 0.5 &&
    chord.height > width + 12 &&
    chord.width > 15 &&
    free(16, width)
  ) {
    // A narrow area: its name reads from the bottom up.
    ink.take(chord.x, chord.y, 16, width);
    ink.g.save();
    ink.g.translate(chord.x, chord.y);
    ink.g.rotate(-Math.PI / 2);
    ink.text(text, 0, 0, style);
    ink.g.restore();
  }
}

/** "L12" without its letters, for rows that lie close together. */
const numberOf = (name: string) => name.replace(/^\D+/, "") || name;

/**
 * Rows that cross an aisle carry their name there, like the paint on the
 * floor. Where stock hides the aisle, all names of the floor move to the end
 * of the rows together. Returns the floors that have them.
 */
export function aisleSigns({ ink, model, lens, show }: NameScene) {
  const signed = new Set<number>();
  if (!show.names) return signed;
  // With all floors on the map only the top one can be read.
  const floors = model.shownFloors.slice(-1);
  for (const { n } of floors) {
    const { z } = model.floorAt(n);
    const rows = [...model.groups.values()].filter(
      (group) => group.sign && group.floor === n,
    );
    if (!rows.length) continue;
    const spots: ((group: PlaceGroup) => number)[] = [
      (group) => group.sign![0],
      (group) => group.box[0] - 0.75,
      (group) => group.box[3] + 0.75,
    ];
    let best:
      | {
          marks: {
            group: PlaceGroup;
            at: MapPoint;
            gap: number;
            clear: boolean;
          }[];
          clear: number;
          inView: number;
        }
      | undefined;
    for (const across of spots) {
      let inView = 0;
      const marks = rows.map((group) => {
        const x = across(group);
        const at = project(lens, x, group.box[1], z + 0.02);
        const end = project(lens, x, group.box[4], z + 0.02);
        const dx = Math.abs(end[0] - at[0]);
        const dy = Math.abs(end[1] - at[1]);
        const seen =
          at[0] > 14 &&
          at[1] > 8 &&
          at[0] < ink.width - 14 &&
          at[1] < ink.height - 8;
        if (seen) inView++;
        return {
          group,
          at,
          // Rows far enough apart downwards have all the room they want.
          gap: dy > 13 ? 1000 : Math.max(dx, dy * 2.2),
          clear: seen && placeAt(model, lens, at[0], at[1]) < 0,
        };
      });
      const clear = marks.filter((mark) => mark.clear).length;
      if (!best || clear > best.clear * 1.3) best = { marks, clear, inView };
      if (best.clear > rows.length * 0.85) break;
    }
    const { marks, clear, inView } = best!;
    const widest = (form: (name: string) => string) =>
      Math.max(...rows.map(({ name }) => ink.measure(form(name), 1, true)));
    const gap = Math.min(
      ...marks.filter((mark) => mark.clear).map((mark) => mark.gap),
    );
    const whole = (gap - 3) / widest((name) => name) >= 9.5;
    const size = clamp(
      (gap - 3) / widest(whole ? (name) => name : numberOf),
      0,
      13,
    );
    if (size < 8.5 || clear < inView * 0.6) continue;
    signed.add(n);
    for (const { group, at, clear: visible } of marks) {
      const text = whole ? group.name : numberOf(group.name);
      const width = ink.measure(text, size, true);
      if (!visible || !ink.free(at[0], at[1], width, size)) continue;
      ink.take(at[0], at[1], width, size);
      ink.text(text, at[0], at[1], {
        size,
        colour: ink.palette.css.ink,
        bold: true,
        halo: true,
      });
    }
  }
  return signed;
}

/** Names of rows and racks, where the names of their places had to go. */
export function rowNames(
  { ink, model, lens, show }: NameScene,
  needed: ReadonlySet<string>,
  signed: ReadonlySet<number>,
) {
  if (!show.names) return;
  const flat = lens.depth < 0.5;
  const { phone, palette } = ink;
  const size = phone ? 11 : 13;
  const height = phone ? 16 : 20;
  for (const [key, group] of model.groups) {
    if (!needed.has(key) || group.members.length < 2) continue;
    if (group.sign && signed.has(group.floor)) continue;
    const [x0, y0, z0, x1, y1, z1] = group.box;
    const x = (x0 + x1) / 2;
    const y = (y0 + y1) / 2;
    const width = ink.measure(group.name, size, true) + (phone ? 8 : 12);
    const spots: [number, number, number][] = group.rack
      ? [[x0 - 0.9, y, flat ? z0 : z1]]
      : [
          // On the aisle that the row crosses: there the floor is free.
          ...(group.sign
            ? [[group.sign[0], y, z0] as [number, number, number]]
            : []),
          [x, y, z0],
          [x, y0 - 0.7, z0],
          [x, y1 + 0.7, z0],
          [x0 + 0.3, y0 - 0.7, z0],
          ...(flat ? [] : [[x, y0, z1 + 1.1] as [number, number, number]]),
        ];
    for (const spot of spots) {
      const [px, py] = project(lens, ...spot);
      if (
        px < width / 2 ||
        px > ink.width - width / 2 ||
        py < 12 ||
        py > ink.height - 12
      )
        continue;
      const spare = phone ? 18 : 0;
      if (!ink.free(px, py, width + spare, height + (phone ? 2 : 0))) continue;
      const hides =
        !group.rack && spot[2] <= z1 && placeAt(model, lens, px, py) >= 0;
      if (hides) continue;
      ink.take(px, py, width, height);
      ink.plate(px, py, width, height, 5, palette.css.ink);
      ink.text(group.name, px, py + 0.5, {
        size,
        colour: palette.css.halo,
        bold: true,
      });
      break;
    }
  }
}
