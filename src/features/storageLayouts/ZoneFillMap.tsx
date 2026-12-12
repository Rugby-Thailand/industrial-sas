"use client";

import { AlertTriangle, CircleAlert } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { planFrame } from "./planFrame";
import { DISC_PX, ICON_PX, NAME_PX, VALUE_PX, labelLayout } from "./zoneLabels";

/**
 * A step of the occupancy scale: 0 under-used (dashed edge), 1–2 calm greys,
 * 3 nearly full (amber, warning icon), 4 full (danger red, danger icon).
 */
export type OccupancyStep = 0 | 1 | 2 | 3 | 4;

/** One zone as the fill map draws it; every label comes from the caller. */
export interface ZoneFill {
  readonly id: string;
  readonly code: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
  /** The step that colours the whole zone; null when the value is unknown. */
  readonly step: OccupancyStep | null;
  /** The short value printed in the zone ("98%", "12 d"). */
  readonly valueLabel: string;
  /** What a screen reader announces for the zone. */
  readonly ariaLabel: string;
}

const FILL = [
  "fill-occupancy-0",
  "fill-occupancy-1",
  "fill-occupancy-2",
  "fill-occupancy-3",
  "fill-occupancy-4",
] as const;
const INK = [
  "fill-occupancy-0-contrast",
  "fill-occupancy-1-contrast",
  "fill-occupancy-2-contrast",
  "fill-occupancy-3-contrast",
  "fill-occupancy-4-contrast",
] as const;

/** The width assumed before the map has measured itself: a phone card. */
const FALLBACK_WIDTH_PX = 342;

/** The rendered size of an element, kept current by a ResizeObserver. */
function useRenderedSize(ref: RefObject<Element | null>) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const read = () => {
      const { width, height } = node.getBoundingClientRect();
      setSize((current) =>
        width <= 0
          ? null
          : current?.width === width && current.height === height
            ? current
            : { width, height },
      );
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * A read-only floor plan with each zone coloured by its step of the occupancy
 * scale, in the coordinates FloorPlan draws (zones sit at the floor's offset
 * inside the building). Labels keep a fixed screen size and drop out when a
 * zone is too small to hold them; the zone's name for screen readers always
 * stays. Zones are buttons: tap or Enter selects one.
 */
export function ZoneFillMap({
  label,
  building,
  floor,
  zones,
  selectedId,
  onSelect,
}: {
  readonly label: string;
  readonly building: { readonly widthMm: number; readonly depthMm: number };
  readonly floor: {
    readonly widthMm: number;
    readonly depthMm: number;
    readonly offsetXMm: number;
    readonly offsetYMm: number;
  };
  readonly zones: readonly ZoneFill[];
  readonly selectedId?: string | null | undefined;
  readonly onSelect: (zoneId: string) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const size = useRenderedSize(svg);
  const frame = planFrame({
    widthMm: floor.widthMm,
    depthMm: floor.depthMm,
    baseWidthMm: building.widthMm,
    baseDepthMm: building.depthMm,
    offsetXMm: floor.offsetXMm,
    offsetYMm: floor.offsetYMm,
  });
  const viewWidth = frame.drawingWidth + frame.padding * 2;
  const viewDepth = frame.drawingDepth + frame.padding * 2;
  // The drawing keeps its aspect ratio, so the tighter side sets the scale.
  const pxPerMm = size
    ? Math.min(size.width / viewWidth, size.height / viewDepth)
    : FALLBACK_WIDTH_PX / viewWidth;
  const mm = (px: number) => px / pxPerMm;
  const drawn = zones.map((zone) => {
    const step = zone.step;
    const marker = step === 4 ? "danger" : step === 3 ? "warning" : null;
    return {
      zone,
      step,
      marker,
      x: floor.offsetXMm + zone.xMm,
      y: floor.offsetYMm + zone.yMm,
      labels: labelLayout(
        zone.widthMm * pxPerMm,
        zone.depthMm * pxPerMm,
        zone.code,
        zone.valueLabel,
        marker !== null,
      ),
    } as const;
  });
  const onKey = (event: KeyboardEvent, zoneId: string) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onSelect(zoneId);
  };
  return (
    <svg
      ref={svg}
      role="group"
      aria-label={label}
      viewBox={frame.viewBox}
      className="h-auto max-h-[28rem] w-full rounded-xl border border-border bg-background"
    >
      <rect
        width={building.widthMm}
        height={building.depthMm}
        className="fill-none stroke-muted"
        strokeDasharray="6 4"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <rect
        x={floor.offsetXMm}
        y={floor.offsetYMm}
        width={floor.widthMm}
        height={floor.depthMm}
        className="fill-none stroke-border"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
      {drawn.map(({ zone, x, y, step, labels }) => {
        const ink = step === null ? "fill-text" : INK[step];
        const selected = zone.id === selectedId;
        // Focus rings sit inside the zone, so a neighbour never covers them.
        const inset = Math.min(mm(2.5), zone.widthMm / 2, zone.depthMm / 2);
        const ring = {
          x: x + inset,
          y: y + inset,
          width: zone.widthMm - inset * 2,
          height: zone.depthMm - inset * 2,
          vectorEffect: "non-scaling-stroke",
        } as const;
        return (
          <g
            key={zone.id}
            role="button"
            tabIndex={0}
            aria-label={zone.ariaLabel}
            data-step={step ?? undefined}
            className="group cursor-pointer outline-none"
            onClick={() => onSelect(zone.id)}
            onKeyDown={(event) => onKey(event, zone.id)}
          >
            <rect
              x={x}
              y={y}
              width={zone.widthMm}
              height={zone.depthMm}
              className={step === null ? "fill-raised" : FILL[step]}
            />
            <rect
              data-edge
              x={x}
              y={y}
              width={zone.widthMm}
              height={zone.depthMm}
              className={cn(
                "fill-none",
                selected ? "stroke-text" : "stroke-border-strong",
              )}
              strokeWidth={selected ? 3 : step === 0 ? 1.5 : 1}
              strokeDasharray={step === 0 && !selected ? "4 3" : undefined}
              vectorEffect="non-scaling-stroke"
            />
            {/* Focus: a 3px ring on a halo of the surface colour, which keeps
                3:1 against the ring on every step in both themes. */}
            <rect
              data-focus-halo
              {...ring}
              className="fill-none stroke-none group-focus-visible:stroke-surface"
              strokeWidth={5}
            />
            <rect
              data-focus-ring
              {...ring}
              className="fill-none stroke-none group-focus-visible:stroke-ring"
              strokeWidth={3}
            />
            {labels.name ? (
              <text
                x={x + mm(labels.name.x)}
                y={y + mm(labels.name.y)}
                fontSize={mm(NAME_PX)}
                fontWeight={600}
                className={ink}
              >
                {zone.code}
              </text>
            ) : null}
            {labels.value ? (
              <text
                x={x + mm(labels.value.x)}
                y={y + mm(labels.value.y)}
                textAnchor="middle"
                fontSize={mm(VALUE_PX)}
                fontWeight={700}
                className={ink}
              >
                {zone.valueLabel}
              </text>
            ) : null}
          </g>
        );
      })}
      {/* Status discs above every zone, so a neighbour drawn later never
          covers a corner badge; taps pass through to the zone underneath. The
          zone's accessible name already says nearly full or full. */}
      <g aria-hidden className="pointer-events-none">
        {drawn.map(({ zone, x, y, marker, labels }) => {
          if (!marker || !labels.disc) return null;
          const Icon = marker === "danger" ? CircleAlert : AlertTriangle;
          return (
            <g key={zone.id} data-marker={marker} data-zone={zone.id}>
              <circle
                cx={x + mm(labels.disc.x)}
                cy={y + mm(labels.disc.y)}
                r={mm(DISC_PX / 2)}
                className="fill-surface"
              />
              <Icon
                x={x + mm(labels.disc.x - ICON_PX / 2)}
                y={y + mm(labels.disc.y - ICON_PX / 2)}
                width={mm(ICON_PX)}
                height={mm(ICON_PX)}
                strokeWidth={2.4}
                className={marker === "danger" ? "text-danger" : "text-warning"}
              />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
