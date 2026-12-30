"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  cornersOf,
  type Outlined,
} from "../../../convex/model/storageMap/shape";
import { play } from "@/lib/browser/motion";
import { useQuery } from "@/lib/convex/react";
import {
  stockBoardRefs,
  type StorePage,
  type StoreSuggestion,
} from "@/lib/convex/stockApi";
import { wayForPallet, type MapPoint } from "@/lib/storageLayouts/walk";

type FloorMap = Omit<NonNullable<StoreSuggestion["plan"]>, "floorId">;
type Row = NonNullable<StorePage["row"]>;
type Place = Outlined & { readonly code: string };

export interface SpotOnFloor {
  readonly place: Place;
  /** The other spots of its row, and whether something stands on them. */
  readonly row: readonly { readonly place: Place; readonly full: boolean }[];
  readonly doors: readonly Outlined[];
  /** In metres, from a door. Null: the layout knows no way for a pallet. */
  readonly way: readonly MapPoint[] | null;
}

/** Where a spot is on its floor and how a pallet gets there. */
export function useSpotOnFloor({
  warehouseId,
  buildingId,
  code,
  row,
}: {
  readonly warehouseId: string;
  /** Undefined: nothing is asked, such as without a signal. */
  readonly buildingId: string | undefined;
  readonly code: string | undefined;
  readonly row: Row | null | undefined;
}): SpotOnFloor | null {
  const answer = useQuery(
    stockBoardRefs.layout,
    buildingId && code ? { warehouseId, buildingId } : "skip",
  );
  const layout = answer?.ok ? answer.value : null;
  return useMemo(() => {
    if (!layout || layout.id !== buildingId || !code) return null;
    const place = layout.places.find((one) => one.code === code);
    if (!place) return null;
    const full = new Set(
      (row?.spots ?? [])
        .filter((spot) => spot.free === 0 && spot.code !== code)
        .map((spot) => spot.code),
    );
    return {
      place,
      row: layout.places
        .filter(
          (one) =>
            one.floor === place.floor &&
            one.group === place.group &&
            one.level < 2,
        )
        .map((one) => ({ place: one, full: full.has(one.code) })),
      doors: layout.areas.filter(
        ({ floor, kind }) => floor === place.floor && kind === "door",
      ),
      way: wayForPallet(layout, code, full),
    };
  }, [layout, buildingId, code, row]);
}

/**
 * The floor from above: its rows, the spot, and the way from a door. A deep
 * hall lies on its side, so that it is as wide as the phone.
 */
export function FloorPicture({
  map,
  row,
  spot,
  stands = false,
  arrives = false,
  paint = "var(--plan-wood)",
}: {
  readonly map: FloorMap;
  /** The name of its row, which is shown before the layout is there. */
  readonly row: string;
  readonly spot: SpotOnFloor | null;
  /** The pallet is on the spot, so nobody needs the way any more. */
  readonly stands?: boolean;
  /** It was put there just now: it is seen going there. */
  readonly arrives?: boolean;
  readonly paint?: string | undefined;
}) {
  const t = useTranslations("PalletsFloor.store");
  const pallet = useRef<SVGGElement>(null);
  const line = useRef<SVGPolylineElement>(null);
  const turned = map.d > map.w * 1.2;
  const [wide, high] = turned ? [map.d, map.w] : [map.w, map.d];
  /** About one pixel on a phone. */
  const unit = wide / 350;
  const on = ([x, y]: MapPoint): MapPoint => (turned ? [y, map.w - x] : [x, y]);
  const pointsOf = (points: readonly MapPoint[]) =>
    points.map((point) => on(point).join(",")).join(" ");
  const inMm = spot?.way?.map(([x, y]) => on([x * 1000, y * 1000])) ?? null;
  const here = spot && cornersOf(spot.place).map(on);
  const middle = here && [
    (here[0]![0] + here[2]![0]) / 2,
    (here[0]![1] + here[2]![1]) / 2,
  ];
  const size = unit * 9;

  // It stands on the spot also where the way ends before it.
  const goes =
    arrives && inMm && middle ? [...inMm, middle].join(" ") : undefined;
  useLayoutEffect(() => {
    if (!goes) return;
    const points = goes.split(" ").map((one) => one.split(",").map(Number));
    const [endX = 0, endY = 0] = points.at(-1)!;
    const steps = points.map(([x = 0, y = 0], i) => {
      const [a = 0, b = 0] = points[i - 1] ?? [x, y];
      return Math.hypot(x - a, y - b);
    });
    const all = steps.reduce((sum, step) => sum + step, 0) || 1;
    let gone = 0;
    const moves = [
      play(
        pallet.current,
        points.map(([x = 0, y = 0], i) => ({
          offset: Math.min(1, (gone += steps[i]!) / all),
          transform: `translate(${x - endX}px,${y - endY}px)`,
        })),
        { duration: 440, easing: "ease-in-out" },
      ),
      play(
        line.current,
        [
          { strokeDasharray: "1 1", strokeDashoffset: 0, opacity: 1 },
          { strokeDasharray: "1 1", strokeDashoffset: -1, opacity: 1 },
        ],
        { duration: 440, easing: "ease-in-out" },
      ),
    ];
    return () => moves.forEach((move) => move?.cancel());
  }, [goes]);

  return (
    <svg
      viewBox={`${-5 * unit} ${-5 * unit} ${wide + 10 * unit} ${high + 10 * unit}`}
      role="img"
      aria-label={
        !spot
          ? t("where", { row })
          : stands || !inMm
            ? t("spot", { spot: spot.place.code })
            : t("wayTo", { spot: spot.place.code })
      }
      className="mx-auto block max-h-52 w-full max-w-xl"
      preserveAspectRatio="xMidYMid meet"
    >
      <rect
        width={wide}
        height={high}
        fill="var(--plan-floor)"
        stroke="var(--plan-wall)"
        strokeWidth={unit * 1.5}
      />
      {spot?.doors.map((door, i) => (
        <polygon
          key={i}
          points={pointsOf(cornersOf(door))}
          fill="var(--plan-floor)"
          stroke="var(--plan-floor)"
          strokeWidth={unit * 2.5}
        />
      ))}
      {map.rows.map((box) =>
        spot && box.name === row ? null : (
          <polygon
            key={box.name}
            points={pointsOf([
              [box.x, box.y],
              [box.x + box.w, box.y],
              [box.x + box.w, box.y + box.d],
              [box.x, box.y + box.d],
            ])}
            fill={
              box.name === row
                ? "var(--plan-text)"
                : "color-mix(in srgb, var(--plan-wall) 26%, var(--plan-floor))"
            }
          />
        ),
      )}
      {spot?.row.map(({ place, full }) =>
        place.code === spot.place.code ? null : (
          <polygon
            key={place.code}
            points={pointsOf(cornersOf(place))}
            fill={full ? "var(--plan-wood)" : "var(--plan-background)"}
            stroke={full ? "var(--plan-background)" : "var(--plan-wall)"}
            strokeWidth={unit * 0.8}
          />
        ),
      )}
      {here && spot ? (
        <polygon
          key={spot.place.code}
          points={here.map((point) => point.join(",")).join(" ")}
          className={
            stands
              ? "fill-surface stroke-link"
              : "spot-aim fill-selected stroke-link"
          }
          strokeWidth={unit * 2}
          strokeLinejoin="round"
        />
      ) : null}
      {inMm && (!stands || arrives) ? (
        <g key={`way ${spot!.place.code}`}>
          <polyline
            ref={line}
            className={stands ? "stroke-link" : "walk-path stroke-link"}
            // Once the pallet stands there the way is only seen going.
            opacity={stands ? 0 : undefined}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={unit * 3}
            pathLength={1}
            points={inMm.map((point) => point.join(",")).join(" ")}
          />
          {stands ? null : (
            <>
              {/* Other pallets of its row stand between the two. */}
              <line
                x1={inMm.at(-1)![0]}
                y1={inMm.at(-1)![1]}
                x2={middle![0]}
                y2={middle![1]}
                className="stroke-link"
                strokeWidth={unit * 1.5}
                strokeDasharray={`${unit * 2} ${unit * 2}`}
              />
              <circle
                cx={inMm[0]![0]}
                cy={inMm[0]![1]}
                r={unit * 4}
                className="fill-surface stroke-link"
                strokeWidth={unit * 2}
              />
              <circle
                cx={inMm.at(-1)![0]}
                cy={inMm.at(-1)![1]}
                r={unit * 4.5}
                className="fill-link stroke-surface"
                strokeWidth={unit * 1.5}
              />
            </>
          )}
        </g>
      ) : null}
      {stands && middle ? (
        <g ref={pallet}>
          <rect
            x={middle[0]! - size / 2}
            y={middle[1]! - size / 2}
            width={size}
            height={size}
            rx={unit}
            fill={paint}
            stroke="var(--plan-text)"
            strokeWidth={unit * 1.2}
          />
        </g>
      ) : null}
    </svg>
  );
}
