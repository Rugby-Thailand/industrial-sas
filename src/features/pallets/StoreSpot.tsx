"use client";

import { useMemo } from "react";
import { useQuery } from "@/lib/convex/react";
import { stockBoardRefs } from "@/lib/convex/stockApi";
import { fromEntrance } from "@/lib/storageLayouts/walk";
import { Package } from "lucide-react";
import { useTranslations } from "next-intl";
import type { StorePage, StoreSuggestion } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";

type Row = NonNullable<StorePage["row"]>;
type FloorMap = NonNullable<StoreSuggestion["plan"]>;

/** The floor from above with every row on it, and the row of the spot dark. */
export function FloorRows({
  map,
  row,
  destination,
}: {
  readonly map: FloorMap;
  readonly destination?: {
    warehouseId: string;
    buildingId: string;
    code: string;
  } | null;
  readonly row: string;
}) {
  const t = useTranslations("PalletsFloor.store");
  const answer = useQuery(
    stockBoardRefs.layout,
    destination
      ? {
          warehouseId: destination.warehouseId,
          buildingId: destination.buildingId,
        }
      : "skip",
  );
  const layout = answer?.ok ? answer.value : null;
  const code = destination?.code;
  const route = useMemo(
    () =>
      layout && code && layout.id === destination?.buildingId
        ? fromEntrance(layout, code)
        : null,
    [layout, code, destination?.buildingId],
  );
  const path =
    route && route.floor.w === map.w && route.floor.d === map.d
      ? route.points
      : null;
  const unit = Math.max(map.w, map.d) / 112;
  return (
    <svg
      viewBox={`0 0 ${map.w} ${map.d}`}
      role="img"
      aria-label={path ? t("walkTo", { spot: code! }) : t("where", { row })}
      className="h-28 w-28 shrink-0 rounded-md border border-border bg-surface"
      preserveAspectRatio="xMidYMid meet"
    >
      {map.rows.map((box) => (
        <rect
          key={box.name}
          x={box.x}
          y={box.y}
          width={box.w}
          height={box.d}
          className={box.name === row ? "fill-text" : "fill-border"}
          // A thin row is still seen on a small picture.
          stroke="currentColor"
          strokeWidth={box.name === row ? Math.max(map.w, map.d) / 60 : 0}
        />
      ))}
      {path && path.length > 0 && (
        <g key={code}>
          <polyline
            className="walk-path stroke-link"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={unit * 2.4}
            pathLength={1}
            points={path
              .map(([x, y]) => [x * 1000, y * 1000].join(","))
              .join(" ")}
          />
          <circle
            cx={path[0]![0] * 1000}
            cy={path[0]![1] * 1000}
            r={unit * 2.8}
            className="fill-surface stroke-link"
            strokeWidth={unit * 1.5}
          />
          <circle
            cx={path.at(-1)![0] * 1000}
            cy={path.at(-1)![1] * 1000}
            r={unit * 4}
            className="fill-link stroke-surface"
            strokeWidth={unit * 1.4}
          />
        </g>
      )}
    </svg>
  );
}

/** "20-7" of "F1-L20-7": the row's name is said once above. */
const short = (code: string, row: string) =>
  code.startsWith(`${row}-`) ? code.slice(row.length + 1) : code;

/** The spots of one row, in their order. Another free one is one tap. */
export function RowSpots({
  row,
  current,
  bad,
  disabled,
  onChoose,
}: {
  readonly row: Row;
  readonly current: string;
  /** The current one is in the way of others. */
  readonly bad: boolean;
  readonly disabled: boolean;
  readonly onChoose: (id: string) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  return (
    <div className="grid gap-1">
      <p className="text-sm text-muted">{t("rowTitle", { row: row.name })}</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5">
        {row.spots.map((spot) => {
          const here = spot.id === current;
          const full = spot.free === 0;
          const name = short(spot.code, row.name);
          return (
            <li key={spot.id}>
              <button
                type="button"
                disabled={disabled || (full && !here)}
                aria-current={here || undefined}
                aria-label={t(full ? "spotTaken" : "spotFree", {
                  spot: spot.code,
                })}
                onClick={() => onChoose(spot.id)}
                className={cn(
                  "grid h-11 w-full cursor-pointer place-items-center content-center rounded-md border text-sm font-semibold tabular-nums focus-ring disabled:cursor-default",
                  here
                    ? cn(
                        "border-2",
                        bad
                          ? "border-danger bg-danger-surface text-danger"
                          : "border-text bg-selected",
                      )
                    : full
                      ? "border-border bg-surface text-muted"
                      : "border-dashed border-text/40",
                )}
              >
                {name}
                {spot.held ? (
                  <Package aria-hidden="true" className="size-3.5" />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
