"use client";

import { sceneColors } from "@/components/storageScene/sceneColors";
import { useLocale } from "next-intl";
import { useId } from "react";
import {
  UnavailableAreaPattern,
  UnavailableAreaSwatch,
} from "./UnavailableAreaPattern";

/** Physical floor footprint; stored and held footprints are disjoint unions. */
export function AreaOverview({
  grossAreaSqMm,
  usableAreaSqMm,
  storedFootprintAreaSqMm = 0,
  heldFootprintAreaSqMm = 0,
  measuredAreaPartial = false,
  unmeasuredPalletCount = 0,
}: {
  readonly measuredAreaPartial?: boolean;
  readonly unmeasuredPalletCount?: number;
  readonly grossAreaSqMm: number;
  readonly usableAreaSqMm: number;
  readonly storedFootprintAreaSqMm?: number;
  readonly heldFootprintAreaSqMm?: number;
}) {
  const locale = useLocale();
  const unavailablePatternId = useId();
  const th = locale === "th";
  const finite = (n: number) => (Number.isFinite(n) ? Math.max(0, n) : 0);
  const gross = finite(grossAreaSqMm);
  const usable = Math.min(gross, finite(usableAreaSqMm));
  const stored = Math.min(usable, finite(storedFootprintAreaSqMm));
  const held = Math.min(usable - stored, finite(heldFootprintAreaSqMm));
  const free = usable - stored - held;
  const ratio = gross === 0 ? 0 : free / gross;
  // Compare area bounds rather than rounded percentages. Tolerate arithmetic
  // noise at exact 0.01% / 99.99% boundaries, without widening tiny arcs.
  const threshold = gross / 10_000;
  const tolerance = Number.EPSILON * Math.max(gross, 1) * 4;
  const below = free > 0 && free < threshold - tolerance;
  const above = free < gross && gross - free < threshold - tolerance;
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const formattedPercent = format.format(
    below ? 0.01 : above ? 99.99 : ratio * 100,
  );
  const percent = `${below ? "<" : above ? ">" : ""}${formattedPercent}`;
  const spokenPercent = `${below ? (th ? "น้อยกว่า " : "less than ") : above ? (th ? "มากกว่า " : "greater than ") : ""}${formattedPercent}`;
  const unit = th ? "ตร.ม." : "m²";
  const label = th ? "พื้นที่ว่างคงเหลือ" : "Remaining floor space";
  const segments = [
    { value: free, color: sceneColors.free, label: th ? "ว่าง" : "Free" },
    {
      value: stored,
      color: sceneColors.stored,
      label: th ? "จัดเก็บแล้ว" : "Stored",
    },
    {
      value: held,
      color: sceneColors.reserved,
      label: th ? "จองแล้ว" : "Reserved",
    },
    {
      value: gross - usable,
      color: sceneColors.unavailable,
      label: th ? "ใช้งานไม่ได้" : "Unavailable",
      unavailable: true,
    },
  ];
  const description = segments
    .map((s) => `${s.label} ${format.format(s.value / 1_000_000)} ${unit}`)
    .join(" · ");
  if (measuredAreaPartial || unmeasuredPalletCount > 0)
    return (
      <div className="space-y-1 text-sm">
        <p className="font-medium">
          {th ? "ไม่ทราบพื้นที่ว่างคงเหลือ" : "Remaining floor space unknown"}
        </p>
        <p className="text-xs text-muted">
          {th
            ? "มีสินค้าที่บันทึกเฉพาะจุดจัดเก็บ พื้นที่ที่วัดไม่รวมสินค้ากลุ่มนี้"
            : "Some units have a location only. Measured area excludes these units."}
        </p>
      </div>
    );
  let offset = 0;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="relative size-16 shrink-0" title={description}>
        <svg
          viewBox="0 0 64 64"
          className="size-full -rotate-90"
          role="img"
          aria-label={description}
        >
          <defs>
            {/* The ring SVG rotates -90°; keep its hatch aligned with the legend. */}
            <UnavailableAreaPattern id={unavailablePatternId} rotation={135} />
          </defs>
          <circle
            cx="32"
            cy="32"
            r="27"
            fill="none"
            strokeWidth="6"
            className="stroke-border"
          />
          {segments.map((segment) => {
            const length = gross > 0 ? (segment.value / gross) * 100 : 0;
            const start = offset;
            offset += length;
            return (
              <circle
                key={segment.label}
                data-area-kind={segment.unavailable ? "unavailable" : undefined}
                cx="32"
                cy="32"
                r="27"
                fill="none"
                strokeWidth="6"
                pathLength="100"
                stroke={
                  segment.unavailable
                    ? `url(#${unavailablePatternId})`
                    : segment.color
                }
                strokeDasharray={`${length} 100`}
                strokeDashoffset={-start}
              />
            );
          })}
        </svg>
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-text tabular-nums"
        >
          {percent}%
        </span>
      </div>
      <div className="min-w-0 text-sm">
        <p className="font-medium text-text">
          {label}
          <span className="sr-only">: {spokenPercent}%</span>
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          {th ? "ว่าง" : "Free"} {format.format(free / 1_000_000)} {unit}
        </p>
        <dl className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {segments.slice(1).map((segment) => (
            <div
              key={segment.label}
              className="flex flex-wrap items-center gap-x-1"
            >
              <dt className="inline-flex items-center gap-1">
                {segment.unavailable ? (
                  <UnavailableAreaSwatch />
                ) : (
                  <span
                    aria-hidden="true"
                    className="size-3 shrink-0 rounded-sm"
                    style={{ backgroundColor: segment.color }}
                  />
                )}
                {segment.label}
              </dt>
              <dd className="tabular-nums">
                {format.format(segment.value / 1_000_000)} {unit}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
