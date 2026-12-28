/**
 * Rows of the hall that belong to somebody: to one customer, to one height on
 * the painted pole, or to both. Only where a pallet is sent first follows from
 * that. Any spot with room still takes any pallet.
 */
import { DEFAULT_LOAD } from "../storageMap/language";

export const POLE_HEIGHTS = ["low", "middle", "high"] as const;
export type PoleHeight = (typeof POLE_HEIGHTS)[number];
/** Up to where each colour of the pole goes, in mm. */
export type PoleLimits = Readonly<Record<PoleHeight, number>>;

/** Middle is the pallet that the layouts are planned for (`DEFAULT_LOAD`). */
export const DEFAULT_POLE: PoleLimits = {
  low: 900,
  middle: DEFAULT_LOAD.h,
  high: 2200,
};
/** The lowest and the highest line that can be painted. */
export const POLE_LIMITS = { min: 300, max: 3000 } as const;

export const isPoleHeight = (value: unknown): value is PoleHeight =>
  (POLE_HEIGHTS as readonly unknown[]).includes(value);

/** Each colour starts where the one below it ends. */
export const poleOk = (pole: PoleLimits) =>
  POLE_HEIGHTS.every((height, i) => {
    const below = POLE_HEIGHTS[i - 1];
    return (
      Number.isInteger(pole[height]) &&
      pole[height] >= POLE_LIMITS.min &&
      pole[height] <= POLE_LIMITS.max &&
      (below === undefined || pole[height] > pole[below])
    );
  });

/** The colour a pallet of this height reaches. Null: above the pole. */
export const poleHeightOf = (mm: number, pole: PoleLimits) =>
  POLE_HEIGHTS.find((height) => mm <= pole[height]) ?? null;

/** Whose a row is. A field that is missing is nobody's. */
export interface AreaOf<Customer extends string = string> {
  readonly customerId?: Customer | undefined;
  readonly height?: PoleHeight | undefined;
}

const side = (of: string | undefined, mine: string | null | undefined) =>
  of === undefined ? 1 : of === mine ? 0 : 2;

/**
 * The turn of a row for a pallet, the lowest first: its own row, then those of
 * nobody, then those of somebody else. The customer goes before the height.
 */
export const turnOf = (
  area: AreaOf | undefined,
  pallet: {
    readonly customerId?: string | undefined;
    readonly height?: PoleHeight | null | undefined;
  },
) =>
  side(area?.customerId, pallet.customerId) * 3 +
  side(area?.height, pallet.height);
