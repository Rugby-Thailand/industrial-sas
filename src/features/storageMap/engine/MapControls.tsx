"use client";

import {
  Maximize,
  Minus,
  Plus,
  RotateCw,
  Ruler,
  SquareDashed,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Segmented } from "@/components/ui/Segmented";
import { cn } from "@/lib/utils";
import type { LegendEntry } from "./looks";
import { swatchOf } from "./palette";
import type {
  LegendKey,
  MapMode,
  MapTool,
  MapView,
  StorageMapHandle,
} from "./types";

/**
 * Low rows beside the map, never on top of it. On a phone the controls are
 * drawn 36 px high and still answer a tap 5 px above and below.
 */
const LOW = "[--button-height:2.25rem]";
const ALL_FLOORS = "all";
/** Room for the touch areas of a row that scrolls sideways. */
const SCROLL_ROW =
  "-my-[5px] flex items-center overflow-x-auto py-[5px] [scrollbar-width:none]";

/** Icon buttons joined into one, 32 px wide on a phone so the row fits. */
const JOINED =
  "flex shrink-0 -space-x-px *:rounded-none *:first:rounded-l-md *:last:rounded-r-md *:focus-visible:z-10 max-sm:*:min-w-8";
/**
 * On the narrowest phones the choices move closer together, and turning is
 * left to two fingers, so the row never hides a tool.
 */
const CLOSE = "@max-[23.5rem]:[&_label]:px-2";
const TOOL =
  "aria-pressed:bg-selected aria-pressed:text-link aria-pressed:hover:bg-selected";

export interface MapFloorOption {
  readonly key: string;
  readonly label: string;
}

export interface MapControlLabels {
  readonly view: string;
  readonly flat: string;
  readonly solid: string;
  readonly floor: string;
  readonly allFloors: string;
  readonly camera: string;
  readonly zoomIn: string;
  readonly zoomOut: string;
  readonly rotate: string;
  readonly fit: string;
  readonly tools: string;
  readonly select: string;
  readonly measure: string;
}

/** 2D or 3D, the floor, the camera, and the two tools. */
export function MapControls({
  labels,
  map,
  view,
  onViewChange,
  floors,
  floor,
  onFloorChange,
  tool,
  onToolChange,
  className,
}: {
  readonly labels: MapControlLabels;
  readonly map: Pick<StorageMapHandle, "zoomBy" | "rotateBy" | "fit"> | null;
  readonly view: MapView;
  readonly onViewChange: (view: MapView) => void;
  /** From the ground up. */
  readonly floors: readonly MapFloorOption[];
  readonly floor: string | null;
  readonly onFloorChange: (floor: string | null) => void;
  readonly tool: MapTool | null;
  readonly onToolChange: (tool: MapTool | null) => void;
  readonly className?: string;
}) {
  const toggle = (next: MapTool) => () =>
    onToolChange(tool === next ? null : next);
  return (
    <div className="@container">
      <div
        className={cn(
          LOW,
          CLOSE,
          // A tool must never be out of sight, also at 200% zoom.
          "flex flex-wrap items-center gap-1.5 sm:gap-2",
          className,
        )}
      >
        <Segmented
          label={labels.view}
          value={view}
          options={[
            { value: "2d", label: labels.flat },
            { value: "3d", label: labels.solid },
          ]}
          onValueChange={onViewChange}
          className="shrink-0"
        />
        {floors.length > 1 ? (
          <Segmented
            label={labels.floor}
            value={floor ?? ALL_FLOORS}
            options={[
              ...floors.map(({ key, label }) => ({ value: key, label })),
              // A plan can only show one floor.
              ...(view === "3d"
                ? [{ value: ALL_FLOORS, label: labels.allFloors }]
                : []),
            ]}
            onValueChange={(key) =>
              onFloorChange(key === ALL_FLOORS ? null : key)
            }
            className="shrink-0"
          />
        ) : null}
        <div
          role="group"
          aria-label={labels.camera}
          className={cn(JOINED, "ml-auto")}
        >
          {/* Two fingers zoom better than a button. */}
          <IconButton
            label={labels.zoomIn}
            onClick={() => map?.zoomBy(1.5)}
            className="pointer-coarse:hidden"
          >
            <Plus aria-hidden="true" />
          </IconButton>
          <IconButton
            label={labels.zoomOut}
            onClick={() => map?.zoomBy(1 / 1.5)}
            className="pointer-coarse:hidden"
          >
            <Minus aria-hidden="true" />
          </IconButton>
          <IconButton
            label={labels.rotate}
            onClick={() => map?.rotateBy()}
            className="pointer-coarse:rounded-l-md pointer-coarse:@max-[20.5rem]:hidden"
          >
            <RotateCw aria-hidden="true" />
          </IconButton>
          <IconButton
            label={labels.fit}
            onClick={() => map?.fit()}
            className="pointer-coarse:@max-[20.5rem]:rounded-l-md"
          >
            <Maximize aria-hidden="true" />
          </IconButton>
        </div>
        <div role="group" aria-label={labels.tools} className={JOINED}>
          <IconButton
            label={labels.select}
            aria-pressed={tool === "select"}
            className={TOOL}
            onClick={toggle("select")}
          >
            <SquareDashed aria-hidden="true" />
          </IconButton>
          <IconButton
            label={labels.measure}
            aria-pressed={tool === "measure"}
            className={TOOL}
            onClick={toggle("measure")}
          >
            <Ruler aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </div>
  );
}

export interface MapLegendLabels {
  readonly mode: string;
  readonly modes: Readonly<Record<MapMode, string>>;
  readonly only: string;
  readonly entry: (key: LegendKey) => string;
  readonly count: (count: number) => string;
}

const MODES: readonly MapMode[] = ["stock", "fullness", "age", "expiry"];

/** What the colours mean. Each entry also shows only its own places. */
export function MapLegend({
  labels,
  mode,
  onModeChange,
  entries,
  only,
  onOnlyChange,
  note,
  className,
}: {
  readonly labels: MapLegendLabels;
  readonly mode: MapMode;
  readonly onModeChange: (mode: MapMode) => void;
  readonly entries: readonly LegendEntry[];
  readonly only: LegendKey | null;
  readonly onOnlyChange: (key: LegendKey | null) => void;
  /** Said instead of the legend while choosing a place or counting. */
  readonly note?: ReactNode;
  readonly className?: string;
}) {
  if (note !== undefined && note !== null)
    return (
      <p
        className={cn(
          "min-h-9 content-center text-sm text-muted dense:min-h-8",
          className,
        )}
      >
        {note}
      </p>
    );
  return (
    <div className={cn(LOW, SCROLL_ROW, "gap-1 lg:flex-wrap", className)}>
      <Segmented
        label={labels.mode}
        value={mode}
        options={MODES.map((value) => ({ value, label: labels.modes[value] }))}
        onValueChange={onModeChange}
        className="shrink-0 lg:order-last lg:ml-auto"
      />
      <div
        role="group"
        aria-label={labels.only}
        className="flex shrink-0 gap-0.5 lg:shrink lg:flex-wrap"
      >
        {entries.map(({ key, count }) => {
          const { fill, edge } = swatchOf(key);
          const pressed = only === key;
          return (
            <Button
              key={key}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={pressed}
              className={pressed ? "bg-selected font-semibold" : undefined}
              onClick={() => onOnlyChange(pressed ? null : key)}
            >
              <span
                aria-hidden="true"
                className="size-3 rounded-[3px] border"
                style={{ background: fill, borderColor: edge }}
              />
              {`${labels.entry(key)} `}
              <span
                className={cn(
                  "font-normal tabular-nums",
                  !pressed && "text-muted",
                )}
              >
                {labels.count(count)}
              </span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
