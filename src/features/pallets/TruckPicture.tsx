"use client";

import { useLayoutEffect, useRef } from "react";
import { mayMove, play } from "@/lib/browser/motion";
import {
  pointsAttribute,
  projectIsometricPoint,
} from "@/lib/storageLayouts/isometricGeometry";
import { cn } from "@/lib/utils";
import { Box } from "./PalletPicture";

/** One stop as the drawing needs it, the first stop first. */
export interface DrawnStop {
  readonly customer: { readonly colour: number | null };
  readonly pallets: number;
  readonly on: number;
  /** Those that are on, in the order in which they stand. */
  readonly ids?: readonly string[];
}

/** A truck with what is on it, as it is drawn where it is loaded. */
export interface TruckDrawing {
  /** How many the truck takes. */
  readonly pallets: number;
  readonly stops: readonly DrawnStop[];
  readonly numbered: boolean;
}

type Corner = readonly [x: number, y: number, z: number];
const at = ([x, y, z]: Corner) => projectIsometricPoint({ x, y, z });
const face = (...corners: readonly Corner[]) =>
  pointsAttribute(corners.map(at));

/** One metre. */
const M = 30;
const CAB = 1.2 * M;
const DOOR = 0.6 * M;
const HIGH = 2.2 * M;
const LOAD = { wood: 0.14 * M, high: 1.3 * M };
const GAP = 0.06 * M;
/** A longer one is drawn as long as this; the numbers beside it are right. */
const MOST_ALONG = 13;

/** Small trucks have one row of pallets, larger ones two beside each other. */
function roomOf(pallets: number) {
  const across = pallets > 4 ? 2 : 1;
  const [long, wide] = across === 1 ? [1 * M, 1.2 * M] : [1.2 * M, 1 * M];
  const along = Math.min(MOST_ALONG, Math.ceil(pallets / across));
  return {
    ...{ across, along, long, wide },
    length: along * (long + GAP) + 0.3 * M,
    width: across * (wide + GAP) + 0.12 * M,
  };
}

const signPaint = (colour: number | null) =>
  colour === null
    ? ["var(--plan-wood)", "var(--plan-text)"]
    : [`var(--token-sign-${colour})`, `var(--token-sign-${colour}-contrast)`];

/** The last stop stands at the cab and the first at the doors. */
function places(stops: readonly DrawnStop[]) {
  const load = [];
  for (
    let index = stops.length - 1;
    index >= 0 && load.length < MOST_ALONG * 2;
    index--
  ) {
    const stop = stops[index]!;
    for (let n = 0; n < stop.pallets && load.length < MOST_ALONG * 2; n++) {
      load.push({
        stop: index + 1,
        colour: stop.customer.colour,
        on: n < stop.on,
        id: stop.ids?.[n] ?? `${index} ${n}`,
      });
    }
  }
  return load;
}

/** The picture of a pallet in the list, if it is on the screen. */
function pictureOf(id: string) {
  const rect = document
    .querySelector(`[data-pallet="${CSS.escape(id)}"] svg`)
    ?.getBoundingClientRect();
  return rect && rect.width && rect.bottom > 0 && rect.top < innerHeight
    ? rect
    : undefined;
}

/**
 * A pallet that was put on flies from its picture in the list to its place, or
 * comes in at the doors if it is not on the screen. A fresh read of a truck is
 * still. `on` is what stands on it, so that nothing is measured without need.
 */
function usePutOn(loading: boolean, on: string) {
  const svg = useRef<SVGSVGElement>(null);
  const body = useRef<SVGGElement>(null);
  const before = useRef<ReadonlySet<string> | null>(null);
  useLayoutEffect(() => {
    const truck = svg.current;
    if (!truck || !loading) return;
    const boxes = [...truck.querySelectorAll<SVGGElement>("g[data-on]")];
    const last = before.current;
    before.current = new Set(boxes.map((box) => box.dataset.on!));
    const came = last ? boxes.filter((box) => !last.has(box.dataset.on!)) : [];
    if (!came.length || !mayMove()) return;
    const matrix = truck.getScreenCTM?.();
    came.forEach((box, i) => {
      const from = matrix && pictureOf(box.dataset.on!);
      let [dx, dy, scale] = [2.2 * M, 1.1 * M, 1];
      if (from) {
        const to = box.getBoundingClientRect();
        dx = (from.x + from.width / 2 - to.x - to.width / 2) / matrix.a;
        dy = (from.y + from.height / 2 - to.y - to.height / 2) / matrix.d;
        scale = from.width / to.width;
      }
      play(
        box,
        [
          {
            transform: `translate(${dx}px,${dy}px) scale(${scale})`,
            opacity: from ? 1 : 0,
          },
          {
            transform: `translate(${dx * 0.35}px,${dy * 0.35 - 0.8 * M}px)`,
            opacity: 1,
            offset: 0.55,
          },
          { transform: "none" },
        ],
        {
          duration: 340,
          delay: Math.min(4, i) * 35,
          easing: "ease-out",
          fill: "backwards",
        },
      );
    });
    play(
      body.current,
      [
        { transform: "none" },
        { transform: "translateY(2.6px)" },
        { transform: "none" },
      ],
      { duration: 160, delay: 300 },
    );
  }, [loading, on]);
  return { svg, body };
}

/**
 * The truck with its sides cut open: a pallet for every one that goes, in the
 * colour of its customer and with the number of its stop.
 */
export function TruckPicture({
  pallets,
  stops,
  label,
  loading = false,
  leaves = false,
  numbered = true,
}: {
  /** How many the truck takes. */
  readonly pallets: number;
  readonly stops: readonly DrawnStop[];
  /** Left out: the page says it already. */
  readonly label?: string | undefined;
  /** At the truck: what is not on yet is only a mark on its floor. */
  readonly loading?: boolean;
  /** It drives off with what is on it. */
  readonly leaves?: boolean;
  readonly numbered?: boolean;
}) {
  const room = roomOf(pallets);
  const { length: L, width: W, across, along, long, wide } = room;
  const load = places(stops).slice(0, Math.min(pallets, along * across));
  const next = loading ? load.findIndex(({ on }) => !on) : -1;
  const { svg, body } = usePutOn(
    loading,
    load.flatMap(({ on, id }) => (on ? [id] : [])).join(),
  );
  const left = at([-CAB, W, 0]).x - 4;
  const top = at([-CAB, 0, HIGH]).y - 4;
  const right = at([L + DOOR, 0, 0]).x + 4;
  const bottom = at([L + DOOR, W, 0]).y + 0.5 * M;
  const line = {
    fill: "none",
    stroke: "var(--plan-muted)",
    strokeWidth: 1.4,
    strokeLinejoin: "round",
  } as const;
  const glass = {
    fill: "color-mix(in srgb, var(--plan-wall) 12%, transparent)",
    stroke: "var(--plan-wall)",
    strokeOpacity: 0.5,
    strokeWidth: 0.8,
  } as const;
  const wheels = [-CAB * 0.6, L * 0.74, ...(L > 7 * M ? [L * 0.9] : [])];
  return (
    <svg
      ref={svg}
      viewBox={`${left} ${top} ${right - left} ${bottom - top}`}
      {...(label ? { role: "img", "aria-label": label } : {})}
      aria-hidden={label ? undefined : true}
      className={cn(
        // Above the list, from where the pallets come.
        "pointer-events-none relative z-10 mx-auto block max-h-56 w-full max-w-sm overflow-visible",
        // On a small phone the list has to begin on the screen too.
        loading && !numbered
          ? "[@media(max-height:40rem)]:max-h-28"
          : "[@media(max-height:40rem)]:max-h-40",
        leaves && "departing-truck",
      )}
    >
      <g ref={body} className="truck-body">
        <Box
          at={[-CAB, 0.05 * M, -0.3 * M]}
          size={[CAB - 0.12 * M, W - 0.1 * M, HIGH * 0.8]}
          paint="var(--plan-wall)"
        />
        <polygon
          points={face(
            [-CAB + 0.18 * M, W - 0.05 * M, 0.62 * M],
            [-0.34 * M, W - 0.05 * M, 0.62 * M],
            [-0.34 * M, W - 0.05 * M, 1.12 * M],
            [-CAB + 0.32 * M, W - 0.05 * M, 1.12 * M],
          )}
          fill="var(--plan-background)"
          fillOpacity="0.75"
        />
        {/* Not of wood: a pallet of cardboard has to be seen on it. */}
        <Box
          at={[0, 0, -0.26 * M]}
          size={[L, W, 0.26 * M]}
          paint="color-mix(in srgb, var(--plan-wall) 45%, var(--plan-floor))"
        />
        <polygon
          points={face([0, 0, 0], [L, 0, 0], [L, 0, HIGH], [0, 0, HIGH])}
          {...glass}
        />
        <polygon
          points={face([0, 0, 0], [0, W, 0], [0, W, HIGH], [0, 0, HIGH])}
          {...glass}
        />
        {load.map(({ stop, colour, on, id }, i) => {
          if (leaves && !on) return null;
          const x = 0.15 * M + Math.floor(i / across) * (long + GAP);
          const y = 0.08 * M + (i % across) * (wide + GAP);
          const [paint, ink] = signPaint(colour);
          const stands = !loading || on;
          const high = stands ? LOAD.wood + LOAD.high : 0;
          const word = at([x + long / 2, y + wide / 2, high]);
          return (
            <g
              key={i}
              data-on={stands ? id : undefined}
              className="origin-center [transform-box:fill-box]"
            >
              {stands ? (
                <>
                  <Box at={[x, y, 0]} size={[long, wide, LOAD.wood]} />
                  <Box
                    at={[x, y, LOAD.wood]}
                    size={[long, wide, LOAD.high]}
                    paint={paint}
                  />
                </>
              ) : (
                <polygon
                  points={face(
                    [x, y, 0],
                    [x + long, y, 0],
                    [x + long, y + wide, 0],
                    [x, y + wide, 0],
                  )}
                  fill={paint}
                  fillOpacity={i === next ? 1 : 0.35}
                  stroke={paint}
                  strokeWidth="1.4"
                />
              )}
              <text
                transform={`matrix(1 0.5 -1 0.5 ${word.x} ${word.y})`}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={0.58 * M}
                fontWeight="700"
                fill={stands || i === next ? ink : "var(--plan-text)"}
              >
                {numbered ? stop : null}
              </text>
            </g>
          );
        })}
        <polyline
          points={face([0, W, 0], [0, W, HIGH], [L, W, HIGH], [L, 0, HIGH])}
          {...line}
        />
        <polyline points={face([L, W, 0], [L, W, HIGH])} {...line} />
        <polyline points={face([L, 0, 0], [L, 0, HIGH])} {...line} />
        {[
          [0, -0.1 * M],
          [W, W + 0.1 * M],
        ].map(([y = 0, out = 0]) => (
          <polygon
            key={y}
            className="truck-door"
            points={face(
              [L, y, 0],
              [L + DOOR, out, 0],
              [L + DOOR, out, HIGH],
              [L, y, HIGH],
            )}
            {...glass}
          />
        ))}
        <polygon
          className="shut-door"
          display="none"
          points={face([L, 0, 0], [L, W, 0], [L, W, HIGH], [L, 0, HIGH])}
          {...line}
          fill="var(--plan-panel)"
        />
      </g>
      {wheels.map((x) => {
        const { x: cx, y: cy } = at([x, W, -0.28 * M]);
        return (
          <g key={x} transform={`matrix(1 0.5 0 1 ${cx} ${cy})`}>
            <g className="truck-wheel">
              <circle r={0.36 * M} fill="var(--plan-text)" />
              <path
                d={`M${-0.28 * M} 0H${0.28 * M}M0 ${-0.28 * M}V${0.28 * M}`}
                stroke="var(--plan-muted)"
                strokeWidth={0.05 * M}
              />
              <circle r={0.14 * M} fill="var(--plan-background)" />
            </g>
          </g>
        );
      })}
    </svg>
  );
}
