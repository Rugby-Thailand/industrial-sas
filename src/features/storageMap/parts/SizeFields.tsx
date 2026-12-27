"use client";

import { useTranslations } from "next-intl";
import { NumberBox } from "@/features/storageKit";
import { sizeText } from "../../../../convex/model/stock/amounts";
import type {
  BoardPallet,
  PlaceState,
} from "../../../../convex/model/stock/board";
import {
  fitOf,
  levelHeight,
  roomIn,
  type Refusal,
} from "../../../../convex/model/stock/fit";
import { useWords } from "./useWords";

/** Metres, as people measure. Null while a field is empty. */
export interface SizeInput {
  readonly w: number | null;
  readonly d: number | null;
  readonly h: number | null;
}

/** What the server takes, see `sizeOk` in `stock/handlingPallets.ts`. */
const SIDE = { min: 0.3, max: 3 };
const HEIGHT = { min: 0.1, max: 3 };
const inside = (
  value: number | null,
  { min, max }: { readonly min: number; readonly max: number },
) => value !== null && value >= min && value <= max;

const toMm = (metres: number) => Math.round(metres * 1000);
export const heightMm = (metres: number | null) =>
  inside(metres, HEIGHT) ? toMm(metres!) : null;

/** For a command; null when a number is missing or cannot be right. */
export const sizeMm = ({ w, d, h }: SizeInput) =>
  inside(w, SIDE) && inside(d, SIDE) && inside(h, HEIGHT)
    ? { widthMm: toMm(w!), depthMm: toMm(d!), heightMm: toMm(h!) }
    : null;

export const metresOf = (size: {
  readonly w: number | null;
  readonly d: number | null;
  readonly h?: number | null;
}): SizeInput => {
  const metres = (mm: number | null | undefined) =>
    mm === null || mm === undefined ? null : mm / 1000;
  return { w: metres(size.w), d: metres(size.d), h: metres(size.h) };
};

/** "1.20 × 1.005 × 1.50", with "?" for a side that is not known. */
export const sizeInMetres = ({ w, d, h }: SizeInput) =>
  sizeText([w, d, h].map((side) => side && toMm(side)));

/** The height of one level on a spot, in whole mm. */
const levelOf = ({ place, settings }: PlaceState) =>
  levelHeight(place, fitOf(place, settings));

/**
 * Would a pallet of this size stand on the spot, whatever else is there? As
 * `tooBigFor` on the server: it stands there already, so only size counts.
 */
export function sizeRefusal(
  state: PlaceState,
  pallet: BoardPallet,
  size: NonNullable<ReturnType<typeof sizeMm>>,
): Refusal | null {
  return (
    roomIn(
      {
        ...state,
        seats: [],
        counting: false,
        settings: { ...state.settings, closed: undefined },
      },
      [
        {
          ...pallet,
          w: size.widthMm,
          d: size.depthMm,
          h: size.heightMm,
          shipmentId: state.place.id,
        },
      ],
      () => "",
    ).refusal ?? null
  );
}

/** Width, depth and height of a pallet with its load. */
export function SizeFields({
  value,
  onChange,
  tried,
  heightOptional = false,
  heightHint,
  spot,
  error,
}: {
  readonly value: SizeInput;
  readonly onChange: (value: SizeInput) => void;
  /** Somebody tried to save: empty fields are marked. */
  readonly tried: boolean;
  readonly heightOptional?: boolean;
  /** In the empty field, such as what follows without a height. */
  readonly heightHint?: string;
  /** Where they go or stand, to warn when they are too high for it. */
  readonly spot?: PlaceState | undefined;
  readonly error?: string | undefined;
}) {
  const t = useTranslations("StockPlacing.size");
  const words = useWords();
  const needed = (field: number | null) =>
    tried && field === null ? t("needed") : undefined;
  const level = spot && levelOf(spot);
  const tooHigh =
    level !== undefined &&
    value.h !== null &&
    inside(value.h, HEIGHT) &&
    toMm(value.h) > level + 0.5;
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="sr-only">{t("legend")}</legend>
      <div className="grid grid-cols-3 gap-2">
        <NumberBox
          label={t("width")}
          value={value.w}
          whole={false}
          {...SIDE}
          onChange={(w) => onChange({ ...value, w })}
          error={needed(value.w)}
        />
        <NumberBox
          label={t("depth")}
          value={value.d}
          whole={false}
          {...SIDE}
          onChange={(d) => onChange({ ...value, d })}
          error={needed(value.d)}
        />
        <NumberBox
          label={t("height")}
          value={value.h}
          whole={false}
          {...HEIGHT}
          {...(heightHint === undefined ? {} : { placeholder: heightHint })}
          onChange={(h) => onChange({ ...value, h })}
          error={heightOptional ? undefined : needed(value.h)}
        />
      </div>
      {tooHigh ? (
        <p role="alert" className="text-xs leading-relaxed text-danger">
          {t("tooHigh", {
            spot: spot!.place.code,
            level: words.number(Math.floor(level / 10) / 100),
          })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs leading-relaxed text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
