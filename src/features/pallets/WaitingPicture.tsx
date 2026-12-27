"use client";

import {
  pointsAttribute,
  projectIsometricPoint,
} from "@/lib/storageLayouts/isometricGeometry";
import { Box } from "./PalletPicture";

/** One pallet as the drawing needs it. */
export interface DrawnPallet {
  readonly id: string;
  readonly colour: number | null;
  /** Its stop on the truck. Null: the trucks are not planned. */
  readonly stop: number | null;
  /** It waits for this truck. */
  readonly ours: boolean;
}

type Corner = readonly [x: number, y: number, z: number];
const at = ([x, y, z]: Corner) => projectIsometricPoint({ x, y, z });

/** One metre. */
const M = 30;
const CELL = { w: 1.36 * M, d: 1.16 * M };
const PALLET = { w: 1.18 * M, d: 0.98 * M, wood: 0.14 * M, high: 0.95 * M };
const ACROSS = 3;
/** The truck bed, and how many pallets are drawn on it. */
const BED = { w: 2.4 * M, d: 2.1 * M, h: 0.3 * M };
const ON_BED = 4;

const paintOf = ({ colour, ours }: DrawnPallet) =>
  !ours
    ? ["var(--plan-wall)", "var(--plan-background)"]
    : colour === null
      ? ["var(--plan-wood)", "var(--plan-text)"]
      : [`var(--token-sign-${colour})`, `var(--token-sign-${colour}-contrast)`];

function OnePallet({
  pallet,
  from: [x, y, z],
}: {
  readonly pallet: DrawnPallet;
  readonly from: Corner;
}) {
  const [paint, ink] = paintOf(pallet);
  const high = z + PALLET.wood + PALLET.high;
  const word = at([x + PALLET.w / 2, y + PALLET.d / 2, high]);
  return (
    <g data-ours={pallet.ours || undefined}>
      <Box at={[x, y, z]} size={[PALLET.w, PALLET.d, PALLET.wood]} />
      <Box
        at={[x, y, z + PALLET.wood]}
        size={[PALLET.w, PALLET.d, PALLET.high]}
        paint={paint}
      />
      {pallet.stop !== null ? (
        <text
          transform={`matrix(1 0.5 -1 0.5 ${word.x} ${word.y})`}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={0.62 * M}
          fontWeight="700"
          fill={ink}
        >
          {pallet.stop}
        </text>
      ) : null}
    </g>
  );
}

function Floor({
  from: [x, y, z],
  size: [w, d],
  fill,
  opacity = 1,
}: {
  readonly from: Corner;
  readonly size: readonly [number, number];
  readonly fill: string;
  readonly opacity?: number;
}) {
  return (
    <polygon
      points={pointsAttribute(
        (
          [
            [x, y, z],
            [x + w, y, z],
            [x + w, y + d, z],
            [x, y + d, z],
          ] as const
        ).map(at),
      )}
      fill={fill}
      fillOpacity={opacity}
      stroke="var(--plan-muted)"
      strokeWidth="1"
      strokeDasharray="4 3"
    />
  );
}

/**
 * The waiting area seen from above and the side: what stands there, the next
 * free place, and the truck at the door with what went straight onto it.
 */
export function WaitingPicture({
  places,
  waiting,
  next,
  onTruck,
  label,
  truck,
}: {
  readonly places: number;
  readonly waiting: readonly DrawnPallet[];
  /** The colour of the pallet that is fetched next. */
  readonly next: DrawnPallet | null;
  readonly onTruck: readonly DrawnPallet[];
  readonly label: string;
  /** The word on the truck while nothing went straight onto it. */
  readonly truck: string;
}) {
  // What the map put there may be more than the places it is meant for.
  const cells = Math.max(places, waiting.length);
  const lines = Math.ceil(cells / ACROSS);
  const top = lines * CELL.d + 0.7 * M;
  const corners = [
    [0, 0, PALLET.high + PALLET.wood],
    [ACROSS * CELL.w, 0, PALLET.high + PALLET.wood],
    [0, top + BED.d, 0],
    [BED.w + 0.6 * M, top + BED.d, 0],
    [ACROSS * CELL.w, 0, 0],
  ] as const;
  const points = corners.map((corner) => at(corner));
  const left = Math.min(...points.map(({ x }) => x)) - 4;
  const right = Math.max(...points.map(({ x }) => x)) + 4;
  const up = Math.min(...points.map(({ y }) => y)) - 4;
  const down = Math.max(...points.map(({ y }) => y)) + 6;
  const word = at([0.6 * M + BED.w / 2, top + BED.d / 2, BED.h]);
  return (
    <svg
      viewBox={`${left} ${up} ${right - left} ${down - up}`}
      role="img"
      aria-label={label}
      className="mx-auto block max-h-56 w-full max-w-sm [@media(max-height:40rem)]:max-h-40"
    >
      {Array.from({ length: cells }, (_, i) => {
        const x = (i % ACROSS) * CELL.w;
        const y = Math.floor(i / ACROSS) * CELL.d;
        const pallet = waiting[i];
        const free = !pallet && i === waiting.length && next;
        return (
          <g key={pallet?.id ?? i}>
            <Floor
              from={[x, y, 0]}
              size={[CELL.w - 0.1 * M, CELL.d - 0.1 * M]}
              fill={free ? paintOf(next)[0]! : "var(--plan-floor)"}
              opacity={free ? 0.5 : 1}
            />
            {pallet ? (
              <OnePallet
                pallet={pallet}
                from={[x + 0.04 * M, y + 0.04 * M, 0]}
              />
            ) : null}
          </g>
        );
      })}
      <Box
        at={[0.6 * M, top, 0]}
        size={[BED.w, BED.d, BED.h]}
        paint="color-mix(in srgb, var(--plan-wall) 45%, var(--plan-floor))"
      />
      {onTruck.length ? null : (
        <text
          transform={`matrix(1 0.5 -1 0.5 ${word.x} ${word.y})`}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={0.5 * M}
          fontWeight="700"
          fill="var(--plan-text)"
        >
          {truck}
        </text>
      )}
      {onTruck.slice(0, ON_BED).map((pallet, i) => (
        <OnePallet
          key={pallet.id}
          pallet={pallet}
          from={[
            0.6 * M + 0.02 * M + (i % 2) * (PALLET.w + 0.02 * M),
            top + 0.03 * M + Math.floor(i / 2) * (PALLET.d + 0.06 * M),
            BED.h,
          ]}
        />
      ))}
    </svg>
  );
}
