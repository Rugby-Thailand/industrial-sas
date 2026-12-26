"use client";
import { sceneColors, sceneFaces } from "@/components/storageScene/sceneColors";
import { SceneToolbar } from "@/components/storageScene/SceneToolbar";
import { StorageViewModeToggle } from "@/components/storageScene/StorageViewModeToggle";
import { SceneBox, SceneLegendMark } from "@/components/storageScene/SceneBox";

import { useEffect, useRef, useState } from "react";
import {
  CircleCheck,
  Tags,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { unitCopy, type StorageFormat } from "./storageUnitLabels";
import { pointsAttribute } from "@/lib/storageLayouts/isometricGeometry";

import {
  palletFootprint,
  palletPlacementIssue,
  projectPalletPoint,
  rotatePalletPoint,
  validDimensions,
  type OccupiedPallet,
  type PalletDimensions,
  type PalletPlacement,
} from "./palletGeometry";

export interface PalletSceneProps {
  readonly dimensions: PalletDimensions;
  /** The spot the pallet has. Without it only the pallet itself is drawn. */
  readonly area?: PalletDimensions;
  readonly placement?: PalletPlacement;
  readonly occupied?: readonly OccupiedPallet[];
  readonly locale: "th" | "en";
  readonly label?: string;
  readonly storageFormat?: StorageFormat | undefined;
  readonly status?: "RESERVED" | "STORED";
}

const copy = {
  en: {
    title: "Pallet preview",
    view: "View",
    plan: "2D plan",
    threeD: "3D view",
    rotateView: "Rotate view",
    reset: "Reset view",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    zoom: "Zoom",
    camera: "Camera controls",
    origin: "Origin",
    incoming: "This pallet",
    reservedPallet: "Reserved pallet",
    storedPallet: "Stored pallet",
    reservedPosition: "Reserved · Awaiting physical storage",
    storedPosition: "Stored at this position",
    reserved: "Reserved",
    stored: "Stored",
    dimensions: "Enter valid dimensions to preview the pallet.",
    boundary: "Pallet extends outside this location",
    height: "Pallet exceeds the available height",
    overlap: "This position overlaps a stored or reserved pallet",
    area: "Location",
    width: "Width",
    depth: "Length",
    heightLabel: "Height",
    position: "Position",
  },
  th: {
    title: "ภาพตัวอย่างพาเลท",
    view: "มุมมอง",
    plan: "ผัง 2D",
    threeD: "มุมมอง 3D",
    rotateView: "หมุนมุมมอง",
    reset: "รีเซ็ตมุมมอง",
    zoomIn: "ขยายภาพ",
    zoomOut: "ย่อภาพ",
    zoom: "การขยายภาพ",
    camera: "เครื่องมือมุมมอง",
    origin: "จุดเริ่มต้น",
    incoming: "พาเลทนี้",
    reservedPallet: "พาเลทที่จองแล้ว",
    storedPallet: "พาเลทที่จัดเก็บแล้ว",
    reservedPosition: "จองแล้ว · รอนำพาเลทเข้าจัดเก็บ",
    storedPosition: "จัดเก็บในตำแหน่งนี้แล้ว",
    reserved: "จองแล้ว",
    stored: "จัดเก็บแล้ว",
    dimensions: "กรอกขนาดที่ถูกต้องเพื่อดูภาพพาเลท",
    boundary: "พาเลทอยู่นอกขอบเขตจุดจัดเก็บ",
    height: "พาเลทสูงเกินพื้นที่ที่ใช้ได้",
    overlap: "ตำแหน่งนี้ทับซ้อนพาเลทที่จัดเก็บหรือจองแล้ว",
    area: "จุดจัดเก็บ",
    width: "กว้าง",
    depth: "ยาว",
    heightLabel: "สูง",
    position: "ตำแหน่ง",
  },
} as const;

const zeroPlacement: PalletPlacement = { xMm: 0, yMm: 0, rotation: 0 };
const metres = (value: number) => `${Number((value / 1_000).toFixed(3))} m`;

export function PalletScene({
  dimensions,
  area,
  placement = zeroPlacement,
  occupied = [],
  locale,
  label,
  storageFormat,
  status = "STORED",
}: PalletSceneProps) {
  const t = Object.fromEntries(
    Object.entries(copy[locale]).map(([key, value]) => [
      key,
      unitCopy(value, storageFormat),
    ]),
  ) as Record<keyof typeof copy.en, string>;
  const [planView, setPlanView] = useState(false);
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [annotations, setAnnotations] = useState(!area);
  const svgRef = useRef<SVGSVGElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: 480 });
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (
        entry &&
        entry.contentRect.width > 0 &&
        entry.contentRect.height > 0
      ) {
        setCanvasSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const dimensionsValid = validDimensions(dimensions);
  const areaValid = area === undefined || validDimensions(area);
  // Invalid drafts remain editable in the form, but never become SVG coordinates.
  const safeDimensions = dimensionsValid
    ? dimensions
    : { widthMm: 1_000, depthMm: 1_000, heightMm: 1_000 };
  const footprint = palletFootprint(safeDimensions, placement.rotation);
  const surface =
    area !== undefined && areaValid
      ? area
      : {
          widthMm: footprint.widthMm * 1.5,
          depthMm: footprint.depthMm * 1.5,
          heightMm: footprint.heightMm,
        };
  const drawnPlacement =
    area === undefined
      ? {
          xMm: footprint.widthMm * 0.25,
          yMm: footprint.depthMm * 0.25,
          rotation: placement.rotation,
        }
      : {
          ...placement,
          xMm: Number.isFinite(placement.xMm) ? placement.xMm : 0,
          yMm: Number.isFinite(placement.yMm) ? placement.yMm : 0,
        };
  const issue =
    !dimensionsValid || !areaValid
      ? "dimensions"
      : area && palletPlacementIssue(dimensions, area, placement, occupied);
  const elevation = Number.isFinite(placement.zMm) ? (placement.zMm ?? 0) : 0;
  const point = (x: number, y: number, z = 0) =>
    projectPalletPoint(x, y, z, quarterTurns, planView);
  const corners = (
    x: number,
    y: number,
    width: number,
    depth: number,
    z = 0,
  ) => [
    point(x, y, z),
    point(x + width, y, z),
    point(x + width, y + depth, z),
    point(x, y + depth, z),
  ];
  const validOccupied = occupied.filter(
    (pallet) =>
      validDimensions(pallet) &&
      Number.isFinite(pallet.xMm) &&
      Number.isFinite(pallet.yMm) &&
      Number.isFinite(pallet.zMm ?? 0),
  );
  const cameraHeight = elevation + footprint.heightMm;
  const extent = Math.max(
    surface.widthMm,
    surface.depthMm,
    footprint.widthMm,
    footprint.depthMm,
    cameraHeight,
  );
  const allPoints = [
    ...corners(0, 0, surface.widthMm, surface.depthMm),
    ...corners(0, 0, surface.widthMm, surface.depthMm, cameraHeight),
    ...corners(
      drawnPlacement.xMm,
      drawnPlacement.yMm,
      footprint.widthMm,
      footprint.depthMm,
    ),
    ...corners(
      drawnPlacement.xMm,
      drawnPlacement.yMm,
      footprint.widthMm,
      footprint.depthMm,
      elevation + footprint.heightMm,
    ),
    ...validOccupied.flatMap((pallet) =>
      corners(
        pallet.xMm,
        pallet.yMm,
        pallet.widthMm,
        pallet.depthMm,
        (pallet.zMm ?? 0) + pallet.heightMm,
      ),
    ),
  ];
  const padding = extent * 0.16;
  const fittedViewBox = {
    x: Math.min(...allPoints.map((p) => p.x)) - padding,
    y: Math.min(...allPoints.map((p) => p.y)) - padding,
    width:
      Math.max(...allPoints.map((p) => p.x)) -
      Math.min(...allPoints.map((p) => p.x)) +
      padding * 2,
    height:
      Math.max(...allPoints.map((p) => p.y)) -
      Math.min(...allPoints.map((p) => p.y)) +
      padding * 2,
  };
  const viewBox = {
    x: fittedViewBox.x + (fittedViewBox.width - fittedViewBox.width / zoom) / 2,
    y:
      fittedViewBox.y +
      (fittedViewBox.height - fittedViewBox.height / zoom) / 2,
    width: fittedViewBox.width / zoom,
    height: fittedViewBox.height / zoom,
  };
  const fontSize =
    12 *
    Math.max(
      viewBox.width / canvasSize.width,
      viewBox.height / canvasSize.height,
    );
  const visibleEdges = [
    {
      indices: [0, 1] as const,
      normal: rotatePalletPoint(0, -1, quarterTurns),
    },
    { indices: [1, 2] as const, normal: rotatePalletPoint(1, 0, quarterTurns) },
    { indices: [2, 3] as const, normal: rotatePalletPoint(0, 1, quarterTurns) },
    {
      indices: [3, 0] as const,
      normal: rotatePalletPoint(-1, 0, quarterTurns),
    },
  ].filter((face) => face.normal.x + face.normal.y > 0);
  const paintBox = (
    x: number,
    y: number,
    width: number,
    depth: number,
    z: number,
    height: number,
    colors: readonly [string, string, string],
    stroke: string,
    dashed = false,
  ) => {
    const bottom = corners(x, y, width, depth, z);
    const top = corners(x, y, width, depth, z + height);
    if (colors.every((color) => color === "transparent")) {
      return (
        <SceneBox
          points={[...bottom, ...top]}
          mode={planView ? "plan" : "3d"}
          kind="package"
          held={dashed}
        />
      );
    }
    return (
      <g
        stroke={stroke}
        strokeWidth={1.2}
        strokeDasharray={dashed ? "5 4" : undefined}
      >
        {!planView &&
          visibleEdges.map(({ indices }, index) => (
            <polygon
              key={index}
              vectorEffect="non-scaling-stroke"
              points={pointsAttribute([
                bottom[indices[0]!]!,
                bottom[indices[1]!]!,
                top[indices[1]!]!,
                top[indices[0]!]!,
              ])}
              fill={colors[index % 2]}
            />
          ))}
        <polygon
          vectorEffect="non-scaling-stroke"
          points={pointsAttribute(top)}
          fill={colors[2]}
        />
      </g>
    );
  };
  const bodyBase =
    storageFormat === "BOX" || storageFormat === "OTHER"
      ? 0
      : Math.min(140, footprint.heightMm * 0.12);
  const showStatus = area !== undefined;
  const reserved = showStatus && status === "RESERVED";
  const stored = showStatus && status === "STORED";
  const selectedLabel = !showStatus
    ? t.incoming
    : reserved
      ? t.reservedPallet
      : t.storedPallet;
  const incomingStroke = issue
    ? sceneColors.invalid
    : reserved
      ? sceneColors.reserved
      : showStatus
        ? sceneColors.free
        : sceneColors.selected;
  const palletColors = sceneFaces(sceneColors.boundary);
  const cartonColors = sceneFaces(
    reserved ? sceneColors.reserved : sceneColors.stored,
  );
  const center = point(
    drawnPlacement.xMm + footprint.widthMm / 2,
    drawnPlacement.yMm + footprint.depthMm / 2,
    elevation + footprint.heightMm,
  );
  const origin = point(0, 0);
  const rightBottom = corners(
    drawnPlacement.xMm,
    drawnPlacement.yMm,
    footprint.widthMm,
    footprint.depthMm,
    elevation,
  ).reduce((rightmost, candidate) =>
    candidate.x > rightmost.x ? candidate : rightmost,
  );
  const heightGuide = { x: rightBottom.x + padding * 0.35, y: rightBottom.y };
  const line = (
    start: ReturnType<typeof point>,
    end: ReturnType<typeof point>,
    key: string,
    stroke: string = sceneColors.grid,
  ) => (
    <line
      key={key}
      x1={start.x}
      y1={start.y}
      x2={end.x}
      y2={end.y}
      stroke={stroke}
      strokeWidth={0.7}
      vectorEffect="non-scaling-stroke"
    />
  );
  const dimensionLine = (
    start: ReturnType<typeof point>,
    end: ReturnType<typeof point>,
    text: string,
  ) => (
    <g>
      {line(start, end, text, sceneColors.dimension)}
      <text
        x={(start.x + end.x) / 2}
        y={(start.y + end.y) / 2 + fontSize * 1.5}
        textAnchor="middle"
        fill={sceneColors.dimension}
        fontSize={fontSize}
      >
        {text}
      </text>
    </g>
  );

  return (
    <figure className="min-w-0 overflow-hidden rounded-lg border border-border bg-background">
      <figcaption className="border-b border-border px-2">
        <SceneToolbar
          title={label ?? t.title}
          moreLabel={t.camera}
          primary={
            <>
              <StorageViewModeToggle
                value={planView ? "plan" : "3d"}
                onChange={(mode) => setPlanView(mode === "plan")}
                label={t.view}
                planLabel={t.plan}
                threeDLabel={t.threeD}
              />
              <div
                role="group"
                aria-label={t.zoom}
                className="flex items-center gap-1"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t.zoomOut}
                  title={t.zoomOut}
                  disabled={zoom === 1}
                  onClick={() => setZoom((value) => Math.max(1, value - 0.25))}
                >
                  <ZoomOut aria-hidden="true" />
                </Button>
                <output
                  aria-label={t.zoom}
                  className="min-w-10 text-center text-xs text-muted tabular-nums"
                >
                  {Math.round(zoom * 100)}%
                </output>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t.zoomIn}
                  title={t.zoomIn}
                  disabled={zoom === 2.5}
                  onClick={() =>
                    setZoom((value) => Math.min(2.5, value + 0.25))
                  }
                >
                  <ZoomIn aria-hidden="true" />
                </Button>
              </div>
            </>
          }
          secondary={
            <>
              {" "}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t.rotateView}
                title={t.rotateView}
                onClick={() => setQuarterTurns((turn) => (turn + 1) % 4)}
              >
                <RotateCw aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t.reset}
                title={t.reset}
                onClick={() => {
                  setQuarterTurns(0);
                  setPlanView(false);
                  setZoom(1);
                }}
              >
                <RotateCcw aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-pressed={annotations}
                aria-label={
                  locale === "th" ? "ป้ายและขนาด" : "Labels and dimensions"
                }
                title={
                  locale === "th" ? "ป้ายและขนาด" : "Labels and dimensions"
                }
                onClick={() => setAnnotations((value) => !value)}
              >
                <Tags aria-hidden="true" />
              </Button>
            </>
          }
        />
      </figcaption>
      <svg
        ref={svgRef}
        role="group"
        aria-label={
          dimensionsValid
            ? `${label ?? t.title} · ${t.width} ${metres(safeDimensions.widthMm)} · ${t.depth} ${metres(safeDimensions.depthMm)} · ${t.heightLabel} ${metres(safeDimensions.heightMm)}`
            : (label ?? t.title)
        }
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
        className="h-72 w-full sm:h-96"
        data-view={planView ? "2d" : "3d"}
        data-camera-rotation={quarterTurns * 90}
        data-camera-zoom={zoom}
      >
        <polygon
          points={pointsAttribute(
            corners(0, 0, surface.widthMm, surface.depthMm),
          )}
          fill={sceneColors.floor}
          stroke={sceneColors.boundary}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
        {Array.from({ length: 9 }, (_, index) => {
          const fraction = (index + 1) / 10;
          return (
            <g key={index} opacity={0.6}>
              {line(
                point(surface.widthMm * fraction, 0),
                point(surface.widthMm * fraction, surface.depthMm),
                "x",
              )}
              {line(
                point(0, surface.depthMm * fraction),
                point(surface.widthMm, surface.depthMm * fraction),
                "y",
              )}
            </g>
          );
        })}
        {dimensionsValid && annotations && area && (
          <g>
            <circle
              cx={origin.x}
              cy={origin.y}
              r={extent * 0.009}
              fill={sceneColors.label}
            />
            <text
              x={origin.x}
              y={origin.y - fontSize * 0.65}
              fontSize={fontSize}
              fill={sceneColors.secondaryLabel}
              textAnchor="middle"
            >
              {t.origin} · X 0 / Y 0
            </text>
          </g>
        )}
        {elevation > 0 &&
          paintBox(
            drawnPlacement.xMm,
            drawnPlacement.yMm,
            footprint.widthMm,
            footprint.depthMm,
            Math.max(0, elevation - extent * 0.015),
            Math.min(elevation, extent * 0.015),
            sceneFaces(sceneColors.stored),
            sceneColors.boundary,
          )}
        {validOccupied.map((pallet) => {
          const position = point(
            pallet.xMm + pallet.widthMm / 2,
            pallet.yMm + pallet.depthMm / 2,
            (pallet.zMm ?? 0) + pallet.heightMm,
          );
          const reserved = pallet.status === "RESERVED";
          return (
            <g key={pallet.id} data-occupancy={pallet.status}>
              <title>
                {pallet.label} · {reserved ? t.reserved : t.stored}
              </title>
              {paintBox(
                pallet.xMm,
                pallet.yMm,
                pallet.widthMm,
                pallet.depthMm,
                pallet.zMm ?? 0,
                pallet.heightMm,
                ["transparent", "transparent", "transparent"],
                reserved ? sceneColors.reserved : sceneColors.stored,
                reserved,
              )}
              {annotations && (
                <text
                  x={position.x}
                  y={position.y}
                  textAnchor="middle"
                  fontSize={fontSize}
                  fill={sceneColors.label}
                >
                  {pallet.label}
                </text>
              )}
            </g>
          );
        })}
        <g
          role="group"
          aria-label={selectedLabel}
          data-pallet-status={showStatus ? status : undefined}
        >
          {paintBox(
            drawnPlacement.xMm,
            drawnPlacement.yMm,
            footprint.widthMm,
            footprint.depthMm,
            elevation,
            bodyBase,
            palletColors,
            incomingStroke,
            reserved,
          )}
          {paintBox(
            drawnPlacement.xMm,
            drawnPlacement.yMm,
            footprint.widthMm,
            footprint.depthMm,
            elevation + bodyBase,
            footprint.heightMm - bodyBase,
            cartonColors,
            incomingStroke,
            reserved,
          )}
          {[1 / 3, 2 / 3].map((fraction) => (
            <g key={fraction} opacity={0.6}>
              {line(
                point(
                  drawnPlacement.xMm + footprint.widthMm * fraction,
                  drawnPlacement.yMm,
                  elevation + footprint.heightMm,
                ),
                point(
                  drawnPlacement.xMm + footprint.widthMm * fraction,
                  drawnPlacement.yMm + footprint.depthMm,
                  elevation + footprint.heightMm,
                ),
                "carton-x",
                sceneColors.boundary,
              )}
              {line(
                point(
                  drawnPlacement.xMm,
                  drawnPlacement.yMm + footprint.depthMm * fraction,
                  elevation + footprint.heightMm,
                ),
                point(
                  drawnPlacement.xMm + footprint.widthMm,
                  drawnPlacement.yMm + footprint.depthMm * fraction,
                  elevation + footprint.heightMm,
                ),
                "carton-y",
                sceneColors.boundary,
              )}
              {!planView &&
                visibleEdges.map(({ indices }, faceIndex) => {
                  const band = corners(
                    drawnPlacement.xMm,
                    drawnPlacement.yMm,
                    footprint.widthMm,
                    footprint.depthMm,
                    elevation +
                      bodyBase +
                      (footprint.heightMm - bodyBase) * fraction,
                  );
                  const bottom = corners(
                    drawnPlacement.xMm,
                    drawnPlacement.yMm,
                    footprint.widthMm,
                    footprint.depthMm,
                    elevation + bodyBase,
                  );
                  const top = corners(
                    drawnPlacement.xMm,
                    drawnPlacement.yMm,
                    footprint.widthMm,
                    footprint.depthMm,
                    elevation + footprint.heightMm,
                  );
                  const a = indices[0];
                  const b = indices[1];
                  return (
                    <g key={faceIndex}>
                      {line(band[a]!, band[b]!, "band", sceneColors.boundary)}
                      {line(
                        {
                          x:
                            bottom[a]!.x +
                            (bottom[b]!.x - bottom[a]!.x) * fraction,
                          y:
                            bottom[a]!.y +
                            (bottom[b]!.y - bottom[a]!.y) * fraction,
                        },
                        {
                          x: top[a]!.x + (top[b]!.x - top[a]!.x) * fraction,
                          y: top[a]!.y + (top[b]!.y - top[a]!.y) * fraction,
                        },
                        "seam",
                        sceneColors.boundary,
                      )}
                    </g>
                  );
                })}
            </g>
          ))}
          <text
            x={center.x}
            y={center.y - fontSize * 1.2}
            textAnchor="middle"
            fontSize={fontSize}
            fill={sceneColors.label}
            stroke={sceneColors.labelSurface}
            strokeWidth={fontSize * 0.25}
            paintOrder="stroke"
          >
            {selectedLabel}
          </text>
        </g>
        {dimensionsValid && annotations && (
          <>
            {dimensionLine(
              point(
                drawnPlacement.xMm,
                drawnPlacement.yMm + footprint.depthMm + padding * 0.4,
              ),
              point(
                drawnPlacement.xMm + footprint.widthMm,
                drawnPlacement.yMm + footprint.depthMm + padding * 0.4,
              ),
              `${t.width} ${metres(footprint.widthMm)}`,
            )}
            {dimensionLine(
              point(
                drawnPlacement.xMm + footprint.widthMm + padding * 0.4,
                drawnPlacement.yMm,
              ),
              point(
                drawnPlacement.xMm + footprint.widthMm + padding * 0.4,
                drawnPlacement.yMm + footprint.depthMm,
              ),
              `${t.depth} ${metres(footprint.depthMm)}`,
            )}
            {!planView &&
              dimensionLine(
                heightGuide,
                { x: heightGuide.x, y: heightGuide.y - footprint.heightMm },
                `${t.heightLabel} ${metres(footprint.heightMm)}`,
              )}
          </>
        )}
      </svg>
      <div className="space-y-2 border-t border-border px-4 py-3 text-sm">
        <p
          aria-live="polite"
          className={`flex items-center gap-1.5 ${issue ? "text-destructive" : reserved ? "text-warning" : "text-success"}`}
        >
          {stored && !issue && (
            <CircleCheck className="size-4 shrink-0" aria-hidden="true" />
          )}
          {issue
            ? t[issue]
            : area
              ? reserved
                ? t.reservedPosition
                : t.storedPosition
              : `${t.width} ${metres(dimensions.widthMm)} · ${t.depth} ${metres(dimensions.depthMm)} · ${t.heightLabel} ${metres(dimensions.heightMm)}`}
        </p>
        {dimensionsValid && area && (
          <p className="text-muted tabular-nums">
            {t.position}: X {metres(drawnPlacement.xMm)} · Y{" "}
            {metres(drawnPlacement.yMm)} · Z {metres(elevation)} ·{" "}
            {placement.rotation}° <span className="mx-1">/</span> {t.area}:{" "}
            {metres(surface.widthMm)} × {metres(surface.depthMm)} ×{" "}
            {metres(surface.heightMm)}
          </p>
        )}
        {validOccupied.length > 0 && (
          <div className="flex flex-wrap gap-4 text-muted">
            <span>
              <SceneLegendMark kind="package" />
              {t.stored}
            </span>
            <span>
              <SceneLegendMark kind="package" held />
              {t.reserved}
            </span>
          </div>
        )}
      </div>
    </figure>
  );
}
