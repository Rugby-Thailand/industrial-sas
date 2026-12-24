/**
 * Code 128, set B: the barcode on the labels that lie on the floor. It holds
 * the plain code of the spot, the same as the ones that are there now.
 */

/** Widths of bar, space, bar, space, bar, space for each value, then stop. */
const WIDTHS =
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(
    " ",
  );
const START_B = 104;
const STOP = 106;
/** White on each side, which a reader needs to find the code. */
const QUIET = 10;

export interface Barcode {
  /** The whole width in modules, with the white on both sides. */
  readonly width: number;
  /** Where each black bar starts, and how wide it is. */
  readonly bars: readonly (readonly [x: number, width: number])[];
}

/** Null when the text has letters this barcode cannot hold, such as Thai. */
export function code128(text: string): Barcode | null {
  const values = [...text].map((letter) => letter.charCodeAt(0) - 32);
  if (!values.length || values.some((value) => value < 0 || value > 94))
    return null;
  const check =
    values.reduce((sum, value, i) => sum + value * (i + 1), START_B) % 103;
  const bars: [number, number][] = [];
  let x = QUIET;
  for (const value of [START_B, ...values, check, STOP])
    [...WIDTHS[value]!].forEach((digit, i) => {
      const width = Number(digit);
      if (i % 2 === 0) bars.push([x, width]);
      x += width;
    });
  return { width: x + QUIET, bars };
}
