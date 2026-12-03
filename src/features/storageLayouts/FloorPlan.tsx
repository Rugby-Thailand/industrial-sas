"use client";

import { FloorMap } from "@/components/storageLayouts/FloorMap";
import {
  ReservedAreaLegend,
  ReservedAreaShape,
  StoragePlacementLayer,
  StorageViewModeToggle,
} from "@/components/storageLayouts/StorageZoneVisualizer";
import { type StorageZoneRow } from "@/lib/convex/storageLayoutApi";
import {
  buildIsometricBuilding,
  pointsAttribute,
  projectIsometricPoint,
  unprojectIsometricDelta,
} from "@/lib/storageLayouts/isometricGeometry";
import { locationInventory } from "@/lib/storageLayouts/locationSelectors";
import {
  storagePlacementBoxes,
  storagePlacementCorners,
} from "@/lib/storageLayouts/storagePlacementGeometry";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";
import { metres } from "./storageLayoutShared";
import type { EditableBlock } from "./types";

export function FloorPlan(
  props: Parameters<typeof FloorOffsetPlan>[0] & {
    readonly floorSelector?: ReactNode;
    readonly buildingCode?: string;
    readonly locationActions?: ReactNode;
    readonly locationInspector?: ReactNode;
    readonly offsetEditing?: boolean;
    readonly onOffsetEditingChange?: (open: boolean) => void;
    readonly onEditZone?: ((zoneId: string) => void) | undefined;
    readonly selectedZoneId?: string | undefined;
    readonly onSelectionChange?:
      ((zoneId: string | undefined) => void) | undefined;
  },
) {
  // Every building uses the same live-coordinate renderer and toolbar.
  return (
    <FloorMap
      {...props}
      zones={props.zones ?? []}
      offsetEditor={
        props.onPlacementChange ? <FloorOffsetPlan {...props} /> : undefined
      }
    />
  );
}

function FloorOffsetPlan({
  widthMm,
  depthMm,
  heightMm,
  baseWidthMm,
  baseDepthMm,
  baseLabel,
  floorNumber,
  offsetXMm,
  offsetYMm,
  onPlacementChange,
  blocks,
  zones = [],
}: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly heightMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
  readonly baseLabel: string;
  readonly floorNumber: number;
  readonly offsetXMm: number;
  readonly offsetYMm: number;
  readonly onPlacementChange?:
    | ((placement: { readonly xMm: number; readonly yMm: number }) => void)
    | undefined;
  readonly blocks: readonly EditableBlock[];
  readonly zones?: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const [view, setView] = useState<"3d" | "plan">("3d");
  return (
    <figure className="rounded-lg border border-border bg-surface p-4">
      <figcaption className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-text">{t("floorSpace")}</p>
          <p className="mt-1 text-xs text-muted">
            {metres(widthMm)} × {metres(depthMm)} × {metres(heightMm)} m
          </p>
        </div>
        <StorageViewModeToggle
          value={view}
          onChange={setView}
          label={t("viewMode")}
          planLabel={t("planView")}
          threeDLabel={t("threeDView")}
        />
      </figcaption>
      <div className="relative">
        {view === "3d" ? (
          <FloorVolume
            widthMm={widthMm}
            depthMm={depthMm}
            heightMm={heightMm}
            baseWidthMm={baseWidthMm}
            baseDepthMm={baseDepthMm}
            floorNumber={floorNumber}
            offsetXMm={offsetXMm}
            offsetYMm={offsetYMm}
            onPlacementChange={onPlacementChange}
            blocks={blocks}
            zones={zones}
          />
        ) : (
          <FloorPlanDrawing
            widthMm={widthMm}
            depthMm={depthMm}
            baseWidthMm={baseWidthMm}
            baseDepthMm={baseDepthMm}
            offsetXMm={offsetXMm}
            offsetYMm={offsetYMm}
            blocks={blocks}
            zones={zones}
          />
        )}
        <span
          aria-live="polite"
          className="pointer-events-none absolute right-3 bottom-3 rounded-md border border-border/80 bg-background/90 px-3 py-2 text-xs text-muted tabular-nums shadow-sm backdrop-blur-sm"
        >
          X {metres(offsetXMm)} m · Y {metres(offsetYMm)} m
        </span>
      </div>
      {onPlacementChange && (
        <p className="mt-2 text-xs text-muted">{t("dragHint")}</p>
      )}
      <div className="mt-4 flex flex-wrap gap-4 text-xs text-muted">
        <span>
          <i className="mr-2 inline-block size-3 rounded-sm bg-success" />
          {t("available")}
        </span>
        <ReservedAreaLegend areas={blocks} />
        <span>
          <i className="mr-2 inline-block size-3 rounded-sm border border-success bg-success-surface" />
          {t("storageZones")}
        </span>
        {zones.some((zone) => zone.placements.length > 0) && (
          <>
            <span>
              <i className="mr-2 inline-block size-3 rounded-sm border border-dashed border-warning bg-warning/40" />
              {t("placementReserved")}
            </span>
            <span>
              <i className="mr-2 inline-block size-3 rounded-sm border border-success bg-success/60" />
              {t("placementStored")}
            </span>
          </>
        )}
        <span>
          <i className="mr-2 inline-block size-3 rounded-sm border border-dashed border-muted" />
          {baseLabel}
        </span>
      </div>
    </figure>
  );
}

function FloorVolume({
  widthMm,
  depthMm,
  heightMm,
  baseWidthMm,
  baseDepthMm,
  floorNumber,
  offsetXMm,
  offsetYMm,
  onPlacementChange,
  blocks,
  zones,
}: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly heightMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
  readonly floorNumber: number;
  readonly offsetXMm: number;
  readonly offsetYMm: number;
  readonly onPlacementChange?:
    | ((placement: { readonly xMm: number; readonly yMm: number }) => void)
    | undefined;
  readonly blocks: readonly EditableBlock[];
  readonly zones: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const patternId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const dragState = useRef<
    | {
        readonly pointerId: number;
        readonly startX: number;
        readonly startY: number;
        readonly offsetXMm: number;
        readonly offsetYMm: number;
      }
    | undefined
  >(undefined);
  const scale = 0.012;
  const geometry = buildIsometricBuilding(
    [
      {
        floorNumber,
        widthMm,
        depthMm,
        heightMm,
        offsetXMm,
        offsetYMm,
      },
    ],
    {
      scale,
      gap: 0,
      envelopeWidthMm: baseWidthMm,
      envelopeDepthMm: baseDepthMm,
    },
  );
  const slab = geometry.slabs[0]!;
  const topPoint = (x: number, y: number) =>
    projectIsometricPoint({
      x: (x + offsetXMm) * scale,
      y: (y + offsetYMm) * scale,
      z: heightMm * scale,
    });
  const occupancy = zones.flatMap((zone) =>
    storagePlacementBoxes(zone.placements, zone),
  );
  const palletPoint = (x: number, y: number, z: number) =>
    projectIsometricPoint({
      x: (x + offsetXMm) * scale,
      y: (y + offsetYMm) * scale,
      z: (heightMm + z) * scale,
    });
  const baseFootprint = [
    projectIsometricPoint({ x: 0, y: 0, z: 0 }),
    projectIsometricPoint({ x: baseWidthMm * scale, y: 0, z: 0 }),
    projectIsometricPoint({
      x: baseWidthMm * scale,
      y: baseDepthMm * scale,
      z: 0,
    }),
    projectIsometricPoint({ x: 0, y: baseDepthMm * scale, z: 0 }),
  ];
  const displayedGridStepMm = Math.max(
    1_000,
    Math.ceil(Math.max(baseWidthMm, baseDepthMm) / 30_000) * 1_000,
  );
  const baseGridLines = [
    ...Array.from(
      { length: Math.max(0, Math.ceil(baseWidthMm / displayedGridStepMm) - 1) },
      (_, index) => {
        const x = (index + 1) * displayedGridStepMm;
        return [
          projectIsometricPoint({ x: x * scale, y: 0, z: 0 }),
          projectIsometricPoint({
            x: x * scale,
            y: baseDepthMm * scale,
            z: 0,
          }),
        ] as const;
      },
    ),
    ...Array.from(
      { length: Math.max(0, Math.ceil(baseDepthMm / displayedGridStepMm) - 1) },
      (_, index) => {
        const y = (index + 1) * displayedGridStepMm;
        return [
          projectIsometricPoint({ x: 0, y: y * scale, z: 0 }),
          projectIsometricPoint({
            x: baseWidthMm * scale,
            y: y * scale,
            z: 0,
          }),
        ] as const;
      },
    ),
  ];
  const heightGuideX = slab.top[1]!.x + 22;
  const heightTopY = slab.top[1]!.y;
  const heightBottomY = slab.right[3]!.y;
  const visualPoints = [
    ...baseFootprint,
    ...slab.top,
    ...slab.left,
    ...slab.right,
    ...occupancy.flatMap((box) =>
      storagePlacementCorners(box).map((p) => palletPoint(p.x, p.y, p.z)),
    ),
    { x: heightGuideX + 48, y: heightBottomY },
  ];
  const visualXs = visualPoints.map((point) => point.x);
  const visualYs = visualPoints.map((point) => point.y);
  const visualPadding = 36;
  const visualViewBox = {
    x: Math.min(...visualXs) - visualPadding,
    y: Math.min(...visualYs) - visualPadding,
    width: Math.max(...visualXs) - Math.min(...visualXs) + visualPadding * 2,
    height: Math.max(...visualYs) - Math.min(...visualYs) + visualPadding * 2,
  };
  const clampPlacement = (xMm: number, yMm: number) => ({
    xMm: Math.max(0, Math.min(xMm, Math.max(0, baseWidthMm - widthMm))),
    yMm: Math.max(0, Math.min(yMm, Math.max(0, baseDepthMm - depthMm))),
  });
  const clientPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (svg === null || matrix === null || matrix === undefined)
      return undefined;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    return point.matrixTransform(matrix.inverse());
  };
  const finishDrag = (pointerId: number) => {
    if (dragState.current?.pointerId !== pointerId) return;
    svgRef.current?.releasePointerCapture(pointerId);
    dragState.current = undefined;
  };
  return (
    <svg
      ref={svgRef}
      role="img"
      aria-label={t("volumeLabel")}
      viewBox={`${visualViewBox.x} ${visualViewBox.y} ${visualViewBox.width} ${visualViewBox.height}`}
      className="h-[28rem] w-full rounded-xl border border-accent/60 bg-background"
      onPointerMove={(event) => {
        if (!onPlacementChange) return;
        const drag = dragState.current;
        if (drag === undefined || drag.pointerId !== event.pointerId) return;
        const current = clientPoint(event.clientX, event.clientY);
        if (current === undefined) return;
        const delta = unprojectIsometricDelta(
          { x: current.x - drag.startX, y: current.y - drag.startY },
          scale,
        );
        const snap = (value: number) => Math.round(value / 1_000) * 1_000;
        onPlacementChange(
          clampPlacement(
            snap(drag.offsetXMm + delta.x),
            snap(drag.offsetYMm + delta.y),
          ),
        );
      }}
      onPointerUp={(event) => finishDrag(event.pointerId)}
      onPointerCancel={(event) => finishDrag(event.pointerId)}
    >
      <defs>
        <pattern
          id={patternId}
          width="24"
          height="24"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 24 0 L 0 0 0 24"
            className="fill-none stroke-border/40"
            strokeWidth="0.75"
          />
        </pattern>
      </defs>
      <rect
        x={visualViewBox.x}
        y={visualViewBox.y}
        width={visualViewBox.width}
        height={visualViewBox.height}
        fill={`url(#${patternId})`}
        opacity="0.45"
      />
      <polygon
        points={pointsAttribute(baseFootprint)}
        className="fill-surface/40 stroke-muted"
        strokeDasharray="6 6"
      />
      {baseGridLines.map(([start, end], index) => (
        <line
          key={index}
          x1={start.x}
          y1={start.y}
          x2={end.x}
          y2={end.y}
          className="stroke-muted/35"
          strokeWidth="0.75"
        />
      ))}
      <g
        role={onPlacementChange ? "button" : undefined}
        tabIndex={onPlacementChange ? 0 : undefined}
        aria-label={t("dragFloor", { floor: floorNumber })}
        className={
          onPlacementChange
            ? "cursor-grab outline-none active:cursor-grabbing focus-visible:[&>polygon]:stroke-text"
            : undefined
        }
        style={{ touchAction: onPlacementChange ? "none" : "auto" }}
        onPointerDown={(event) => {
          if (!onPlacementChange) return;
          const start = clientPoint(event.clientX, event.clientY);
          if (start === undefined) return;
          svgRef.current?.setPointerCapture(event.pointerId);
          dragState.current = {
            pointerId: event.pointerId,
            startX: start.x,
            startY: start.y,
            offsetXMm,
            offsetYMm,
          };
        }}
        onKeyDown={(event) => {
          if (!onPlacementChange) return;
          const movement: readonly [number, number] | undefined = {
            ArrowLeft: [-1_000, 0],
            ArrowRight: [1_000, 0],
            ArrowUp: [0, -1_000],
            ArrowDown: [0, 1_000],
          }[event.key] as readonly [number, number] | undefined;
          if (movement === undefined) return;
          event.preventDefault();
          onPlacementChange(
            clampPlacement(offsetXMm + movement[0], offsetYMm + movement[1]),
          );
        }}
      >
        <polygon
          points={pointsAttribute(slab.left)}
          className="fill-surface stroke-accent/60"
        />
        <polygon
          points={pointsAttribute(slab.left)}
          className="fill-accent/20"
        />
        <polygon
          points={pointsAttribute(slab.right)}
          className="fill-surface stroke-accent/70"
        />
        <polygon
          points={pointsAttribute(slab.right)}
          className="fill-accent/30"
        />
        <polygon
          points={pointsAttribute(slab.top)}
          className="fill-success/15 stroke-accent"
          strokeWidth="2"
        />
        {blocks.map((block) => (
          <ReservedAreaShape
            key={block.id}
            points={[
              topPoint(block.xMm, block.yMm),
              topPoint(block.xMm + block.widthMm, block.yMm),
              topPoint(block.xMm + block.widthMm, block.yMm + block.depthMm),
              topPoint(block.xMm, block.yMm + block.depthMm),
            ]}
            color={block.color}
            label={block.label}
            mode="3d"
          />
        ))}
        {zones.map((zone) => {
          const shape = [
            topPoint(zone.xMm, zone.yMm),
            topPoint(zone.xMm + zone.widthMm, zone.yMm),
            topPoint(zone.xMm + zone.widthMm, zone.yMm + zone.depthMm),
            topPoint(zone.xMm, zone.yMm + zone.depthMm),
          ];
          const labelPoint = topPoint(
            zone.xMm + zone.widthMm / 2,
            zone.yMm + zone.depthMm / 2,
          );
          return (
            <g key={zone.zoneId}>
              <polygon
                points={pointsAttribute(shape)}
                className="fill-success/35 stroke-success"
                strokeWidth="2"
              />
              <text
                x={labelPoint.x}
                y={labelPoint.y + 8}
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-text text-[9px] font-bold"
              >
                {zone.code.split("-").at(-1)} · {locationInventory(zone).units}
              </text>
            </g>
          );
        })}
        <StoragePlacementLayer
          mode="3d"
          boxes={occupancy}
          point={palletPoint}
          reservedLabel={t("placementReserved")}
          storedLabel={t("placementStored")}
          moveSourceLabel={t("placementMoveSource")}
          moveInTransitLabel={t("placementMoveInTransit")}
          moveTargetLabel={t("placementMoveTarget")}
        />
      </g>
      <DimensionGuide
        start={slab.top[0]!}
        end={slab.top[1]!}
        label={`${t("widthShort")} ${metres(widthMm)} m`}
        offsetY={-10}
      />
      <DimensionGuide
        start={slab.top[0]!}
        end={slab.top[3]!}
        label={`${t("depthShort")} ${metres(depthMm)} m`}
        offsetY={-10}
      />
      <line
        x1={heightGuideX}
        y1={heightTopY}
        x2={heightGuideX}
        y2={heightBottomY}
        className="stroke-accent"
        strokeWidth="1.5"
      />
      <line
        x1={heightGuideX - 4}
        y1={heightTopY}
        x2={heightGuideX + 4}
        y2={heightTopY}
        className="stroke-accent"
      />
      <line
        x1={heightGuideX - 4}
        y1={heightBottomY}
        x2={heightGuideX + 4}
        y2={heightBottomY}
        className="stroke-accent"
      />
      <text
        x={heightGuideX + 7}
        y={(heightTopY + heightBottomY) / 2}
        dominantBaseline="central"
        className="fill-accent text-[11px] font-semibold"
      >
        {t("heightShort")} {metres(heightMm)} m
      </text>
    </svg>
  );
}

function DimensionGuide({
  start,
  end,
  label,
  offsetY,
}: {
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly offsetY: number;
}) {
  return (
    <g>
      <line
        x1={start.x}
        y1={start.y + offsetY}
        x2={end.x}
        y2={end.y + offsetY}
        className="stroke-accent"
        strokeDasharray="4 4"
      />
      <text
        x={(start.x + end.x) / 2}
        y={(start.y + end.y) / 2 + offsetY - 5}
        textAnchor="middle"
        className="fill-accent text-[11px] font-semibold"
      >
        {label}
      </text>
    </g>
  );
}

function FloorPlanDrawing({
  widthMm,
  depthMm,
  baseWidthMm,
  baseDepthMm,
  offsetXMm,
  offsetYMm,
  blocks,
  zones,
}: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
  readonly offsetXMm: number;
  readonly offsetYMm: number;
  readonly blocks: readonly EditableBlock[];
  readonly zones: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const drawingWidth = Math.max(widthMm + offsetXMm, baseWidthMm, 1);
  const drawingDepth = Math.max(depthMm + offsetYMm, baseDepthMm, 1);
  const padding = Math.max(drawingWidth, drawingDepth) * 0.09;
  const labelSize = Math.max(drawingWidth, drawingDepth) / 38;
  const gridStep = 1_000;
  return (
    <svg
      role="img"
      aria-label={t("planLabel")}
      viewBox={`${-padding} ${-padding} ${drawingWidth + padding * 2} ${drawingDepth + padding * 2}`}
      className="h-[28rem] w-full rounded-xl border border-accent/60 bg-background"
    >
      <defs>
        <pattern
          id="storage-floor-grid"
          width={gridStep}
          height={gridStep}
          patternUnits="userSpaceOnUse"
        >
          <path
            d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
            className="fill-none stroke-border/50"
            strokeWidth={Math.max(20, drawingWidth / 1_500)}
          />
        </pattern>
        <pattern
          id="storage-reserved-hatch"
          width="500"
          height="500"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="500"
            className="stroke-warning"
            strokeWidth="90"
          />
        </pattern>
      </defs>
      <rect
        x={-padding}
        y={-padding}
        width={drawingWidth + padding * 2}
        height={drawingDepth + padding * 2}
        fill="url(#storage-floor-grid)"
      />
      <rect
        width={baseWidthMm}
        height={baseDepthMm}
        className="fill-none stroke-muted"
        strokeDasharray="6 4"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <rect
        x={offsetXMm}
        y={offsetYMm}
        width={widthMm}
        height={depthMm}
        className="fill-accent/15 stroke-accent"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
      <text
        x={offsetXMm + widthMm / 2}
        y={-padding * 0.35}
        textAnchor="middle"
        className="fill-accent font-semibold"
        style={{ fontSize: labelSize }}
      >
        {metres(widthMm)} m
      </text>
      <text
        x={offsetXMm + widthMm + padding * 0.32}
        y={offsetYMm + depthMm / 2}
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-accent font-semibold"
        style={{ fontSize: labelSize }}
      >
        {metres(depthMm)} m
      </text>
      {blocks.map((block) => (
        <ReservedAreaShape
          key={block.id}
          points={[
            { x: offsetXMm + block.xMm, y: offsetYMm + block.yMm },
            {
              x: offsetXMm + block.xMm + block.widthMm,
              y: offsetYMm + block.yMm,
            },
            {
              x: offsetXMm + block.xMm + block.widthMm,
              y: offsetYMm + block.yMm + block.depthMm,
            },
            {
              x: offsetXMm + block.xMm,
              y: offsetYMm + block.yMm + block.depthMm,
            },
          ]}
          color={block.color}
          label={block.label}
          mode="plan"
          fontSize={labelSize}
        />
      ))}
      {zones.map((zone) => (
        <g key={zone.zoneId}>
          <rect
            x={offsetXMm + zone.xMm}
            y={offsetYMm + zone.yMm}
            width={zone.widthMm}
            height={zone.depthMm}
            className="fill-success/30 stroke-success"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
          <text
            x={offsetXMm + zone.xMm + zone.widthMm / 2}
            y={offsetYMm + zone.yMm + zone.depthMm / 2}
            textAnchor="middle"
            dominantBaseline="central"
            className="fill-text font-bold"
            style={{ fontSize: labelSize * 0.78 }}
          >
            {zone.code.split("-").at(-1)} · {locationInventory(zone).units}
          </text>
        </g>
      ))}
      <StoragePlacementLayer
        mode="plan"
        boxes={zones.flatMap((zone) =>
          storagePlacementBoxes(zone.placements, {
            xMm: zone.xMm + offsetXMm,
            yMm: zone.yMm + offsetYMm,
          }),
        )}
        reservedLabel={t("placementReserved")}
        storedLabel={t("placementStored")}
        moveSourceLabel={t("placementMoveSource")}
        moveInTransitLabel={t("placementMoveInTransit")}
        moveTargetLabel={t("placementMoveTarget")}
      />
    </svg>
  );
}
