/**
 * Where a zone's labels go on the fill map, in screen pixels from the zone's
 * top-left corner. Text keeps one size at any zoom; what does not fit is left
 * out (the zone's accessible name always keeps all of it).
 */

export const NAME_PX = 11;
export const VALUE_PX = 13;
export const DISC_PX = 13;
export const ICON_PX = 11;
const PAD = 3;
const GAP = 3;
/** Cap height of Geist and Noto Sans Thai, in em: rows are set by it. */
const CAP = 0.72;

/** Advance widths in em, measured from Geist at weights 600–700. */
const EM: Readonly<Record<string, number>> = {
  " ": 0.24,
  "-": 0.42,
  "–": 0.6,
  "—": 0.9,
  ".": 0.23,
  "%": 0.86,
  "0": 0.7,
  "1": 0.45,
  "7": 0.55,
  C: 0.75,
  G: 0.76,
  I: 0.3,
  M: 0.92,
  N: 0.76,
  O: 0.78,
  Q: 0.78,
  W: 1,
  f: 0.43,
  i: 0.27,
  j: 0.3,
  l: 0.27,
  m: 0.9,
  r: 0.42,
  t: 0.43,
  w: 0.88,
};
const THAI_MARKS = /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g;

/** A text's width in px, a little generous; Thai combining marks take none. */
export function textWidth(text: string, px: number) {
  let em = 0;
  for (const char of text.replace(THAI_MARKS, "")) {
    em +=
      EM[char] ??
      (char >= "0" && char <= "9"
        ? 0.67
        : char >= "A" && char <= "Z"
          ? 0.72
          : char >= "a" && char <= "z"
            ? 0.6
            : 0.62);
  }
  return em * px;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface ZoneLabels {
  /** The name's baseline start. */
  readonly name: Point | null;
  /** The value's baseline, its text centred on `x`. */
  readonly value: Point | null;
  /** The centre of the status icon's disc. */
  readonly disc: Point | null;
}

const NONE: ZoneLabels = { name: null, value: null, disc: null };

/**
 * Lays out a zone's name, value and (when `marked`) status icon. A zone tall
 * enough for two rows puts the name on top and centres the value below; the
 * icon goes in the top corner beside the name, else before the value, else
 * on the zone's corner like a badge. A short zone sets one row: name, icon
 * and value, dropping the name, then the icon, when they do not fit.
 */
export function labelLayout(
  width: number,
  depth: number,
  code: string,
  value: string,
  marked: boolean,
): ZoneLabels {
  const nameWidth = textWidth(code, NAME_PX);
  const valueWidth = textWidth(value, VALUE_PX);
  const nameCap = NAME_PX * CAP;
  const valueCap = VALUE_PX * CAP;
  const radius = DISC_PX / 2;
  const fits = (room: number, pad = PAD) => width >= room + pad * 2;
  if (depth >= PAD * 2 + nameCap + GAP + valueCap) {
    const nameY = PAD + nameCap;
    let name: Point | null = fits(nameWidth) ? { x: PAD, y: nameY } : null;
    // The centred value may come within 1.5px of the edges.
    const valueFits = fits(valueWidth, 1.5);
    const pair = DISC_PX + GAP + valueWidth;
    const nameRight = name ? PAD + nameWidth : 0;
    const cornerLeft = width - 1 - DISC_PX;
    // A badge on the zone's corner only ever sits beside a name: alone, the
    // disc goes inside the zone or not at all.
    const place = !marked
      ? null
      : nameRight + 2 <= cornerLeft
        ? "corner"
        : valueFits && fits(pair)
          ? "beforeValue"
          : name && nameRight + 1 <= width - radius
            ? "badge"
            : width >= DISC_PX + 2
              ? "corner"
              : null;
    if (place === "corner" && nameRight + 2 > cornerLeft) name = null;
    // The value is centred in the room under the top row, or in the zone.
    const top =
      place === "corner"
        ? Math.max(nameY + GAP, DISC_PX + 2)
        : name
          ? nameY + GAP
          : PAD;
    const valueY = (top + depth - PAD) / 2 + valueCap / 2;
    const valueX =
      place === "beforeValue"
        ? (width - pair) / 2 + DISC_PX + GAP + valueWidth / 2
        : width / 2;
    return {
      name,
      value: valueFits ? { x: valueX, y: valueY } : null,
      disc:
        place === "corner"
          ? { x: width - 1 - radius, y: 1 + radius }
          : place === "badge"
            ? // Centred on the zone's corner, half outside it.
              { x: width, y: 0 }
            : place === "beforeValue"
              ? { x: (width - pair) / 2 + radius, y: valueY - valueCap / 2 }
              : null,
    };
  }
  if (depth < Math.max(valueCap, DISC_PX) + 4) return NONE;
  // One row, centred: the name, then the icon and the value.
  const middle = depth / 2;
  const options = [
    { name: true, disc: marked, value: true },
    { name: false, disc: marked, value: true },
    { name: false, disc: false, value: true },
    { name: false, disc: marked, value: false },
  ];
  for (const option of options) {
    const parts = [
      option.name ? nameWidth + GAP * 2 : 0,
      option.disc ? DISC_PX + (option.value ? GAP : 0) : 0,
      option.value ? valueWidth : 0,
    ];
    const total = parts[0]! + parts[1]! + parts[2]!;
    if (total === 0 || !fits(total)) continue;
    const left = (width - total) / 2;
    const discLeft = left + parts[0]!;
    return {
      // The name shares the value's baseline.
      name: option.name ? { x: left, y: middle + valueCap / 2 } : null,
      disc: option.disc ? { x: discLeft + radius, y: middle } : null,
      value: option.value
        ? { x: discLeft + parts[1]! + valueWidth / 2, y: middle + valueCap / 2 }
        : null,
    };
  }
  return NONE;
}
