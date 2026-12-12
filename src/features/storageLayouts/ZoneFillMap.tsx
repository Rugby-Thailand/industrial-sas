"use client";

import { AlertTriangle, CircleAlert } from "lucide-react";
import { useId, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { planFrame } from "./planFrame";

/** One zone as the fill map draws it; every label comes from the caller. */
export interface ZoneFill {
  readonly id: string;
  readonly code: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
  /** "Water level" 0–100 from the zone's bottom edge; null when unknown. */
  readonly level: number | null;
  /** Fill the whole zone instead of a water level (a heat view). */
  readonly flood?: boolean;
  /** 0 (lightest) to 3 (darkest): steps of one hue. */
  readonly step: 0 | 1 | 2 | 3;
  /** A status shown as an icon beside the value, never by colour alone. */
  readonly marker?: "warning" | "danger" | undefined;
  /** The short value printed in the zone ("98%", "12 d"). */
  readonly valueLabel: string;
  /** What a screen reader announces for the zone. */
  readonly ariaLabel: string;
}

const STEPS = [
  "fill-chart-2",
  "fill-chart-3",
  "fill-chart-4",
  "fill-chart-5",
] as const;

/**
 * A read-only floor plan with each zone filled to how full it is, in the
 * coordinates FloorPlan draws (zones sit at the floor's offset inside the
 * building). Zones are buttons: tap or Enter selects one.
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
  const clip = useId().replace(/[^\w-]/g, "");
  const frame = planFrame({
    widthMm: floor.widthMm,
    depthMm: floor.depthMm,
    baseWidthMm: building.widthMm,
    baseDepthMm: building.depthMm,
    offsetXMm: floor.offsetXMm,
    offsetYMm: floor.offsetYMm,
  });
  const onKey = (event: KeyboardEvent, zoneId: string) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onSelect(zoneId);
  };
  return (
    <svg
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
      {zones.map((zone) => {
        const x = floor.offsetXMm + zone.xMm;
        const y = floor.offsetYMm + zone.yMm;
        const level = Math.max(0, Math.min(100, zone.level ?? 0));
        const water = (zone.depthMm * level) / 100;
        const font = Math.min(
          frame.labelSize * 0.8,
          zone.widthMm / 3.2,
          zone.depthMm / 2.6,
        );
        const selected = zone.id === selectedId;
        const Icon = zone.marker === "danger" ? CircleAlert : AlertTriangle;
        const halo = {
          className: "fill-text stroke-surface",
          strokeWidth: font * 0.22,
          style: { paintOrder: "stroke" as const },
        };
        return (
          <g
            key={zone.id}
            role="button"
            tabIndex={0}
            aria-label={zone.ariaLabel}
            className="group cursor-pointer outline-none"
            onClick={() => onSelect(zone.id)}
            onKeyDown={(event) => onKey(event, zone.id)}
          >
            <clipPath id={`${clip}-${zone.id}`}>
              <rect x={x} y={y} width={zone.widthMm} height={zone.depthMm} />
            </clipPath>
            <rect
              x={x}
              y={y}
              width={zone.widthMm}
              height={zone.depthMm}
              className="fill-raised"
            />
            {zone.flood ? (
              <rect
                x={x}
                y={y}
                width={zone.widthMm}
                height={zone.depthMm}
                className={STEPS[zone.step]}
              />
            ) : zone.level !== null && water > 0 ? (
              <rect
                clipPath={`url(#${clip}-${zone.id})`}
                x={x}
                y={y + zone.depthMm - water}
                width={zone.widthMm}
                height={water}
                className={STEPS[zone.step]}
              />
            ) : null}
            <rect
              x={x}
              y={y}
              width={zone.widthMm}
              height={zone.depthMm}
              className={cn(
                "fill-none group-focus-visible:stroke-ring",
                selected ? "stroke-text" : "stroke-border",
              )}
              strokeWidth={selected ? 3 : 1.5}
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={x + font * 0.4}
              y={y + font * 1.1}
              fontSize={font * 0.8}
              fontWeight={700}
              {...halo}
            >
              {zone.code}
            </text>
            <text
              x={x + zone.widthMm / 2}
              y={y + zone.depthMm / 2 + font * 0.35}
              textAnchor="middle"
              fontSize={font}
              fontWeight={700}
              {...halo}
              className={cn(halo.className, "tabular-nums")}
            >
              {zone.valueLabel}
            </text>
            {zone.marker ? (
              <Icon
                aria-hidden
                x={x + zone.widthMm - font * 1.2}
                y={y + font * 0.3}
                width={font * 0.9}
                height={font * 0.9}
                className={
                  zone.marker === "danger"
                    ? "text-badge-danger"
                    : "text-badge-warning"
                }
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
