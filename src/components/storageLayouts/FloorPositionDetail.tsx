"use client";
import { useTranslations } from "next-intl";
import type { KeyboardEvent } from "react";
import type { StorageZoneRow } from "@/lib/convex/storageLayoutApi";
import {
  type Area,
  adjacentZone,
  groupBounds,
  isAisleBlock,
  m,
  pdGroupCode,
  planColors,
} from "./floorMapGeometry";
import { floorPositions, positionAisles } from "./floorPositionGeometry";

/** A storage location's positions and aisles, drawn to scale on the aisle. */
export function FloorPositionDetail({
  zone,
  zones,
  blocks,
  onSelect,
}: {
  readonly zone: StorageZoneRow;
  readonly zones: readonly StorageZoneRow[];
  readonly blocks: readonly Area[];
  readonly onSelect: (id: string) => void;
}) {
  const t = useTranslations("StorageLayouts");
  const groupCode = pdGroupCode(zone.code);
  const groupZones = groupCode
    ? zones.filter((candidate) => pdGroupCode(candidate.code) === groupCode)
    : [];
  const bounds = groupCode ? groupBounds(groupZones) : zone;
  const cells = groupCode
    ? groupZones.map((candidate) => ({ ...candidate, id: candidate.zoneId }))
    : floorPositions(zone).map((position) => ({
        ...position,
        id: undefined,
        xMm: position.xMm!,
        yMm: position.yMm!,
        widthMm: position.widthMm!,
        depthMm: position.depthMm!,
      }));
  const aisles = groupCode
    ? blocks.filter(isAisleBlock).flatMap((block) => {
        const xMm = Math.max(block.xMm, bounds.xMm);
        const yMm = Math.max(block.yMm, bounds.yMm);
        const right = Math.min(
          block.xMm + block.widthMm,
          bounds.xMm + bounds.widthMm,
        );
        const bottom = Math.min(
          block.yMm + block.depthMm,
          bounds.yMm + bounds.depthMm,
        );
        return right > xMm && bottom > yMm
          ? [{ xMm, yMm, widthMm: right - xMm, depthMm: bottom - yMm }]
          : [];
      })
    : positionAisles(zone);
  const titleCode = groupCode ?? zone.code;
  return (
    <section
      className="mt-5 min-w-0 rounded-lg border border-border p-3 sm:p-4"
      aria-label={t("floorPositionDetail", { code: titleCode })}
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          {t("floorPositionDetail", { code: titleCode })}
        </h3>
        <p className="text-sm text-muted">
          {t("floorPositionCount", { count: cells.length })}
        </p>
      </div>
      <div className="overflow-x-auto">
        <svg
          role="group"
          aria-label={t("floorPositionDetail", { code: titleCode })}
          viewBox={`0 0 ${bounds.widthMm} ${bounds.depthMm}`}
          className="w-full min-w-[640px] border border-border bg-scene-aisle"
        >
          <desc>{t("mapKeyboardHint")}</desc>
          {cells.map((position) => {
            const x = position.xMm - bounds.xMm;
            const y = position.yMm - bounds.yMm;
            const pressed = position.id === zone.zoneId;
            return (
              <g
                key={position.code}
                data-detail-position-code={position.code}
                {...(position.id === undefined
                  ? {}
                  : {
                      role: "button",
                      tabIndex: pressed ? 0 : -1,
                      "aria-label": t("mapSelectLocation", {
                        name: position.code,
                      }),
                      "aria-pressed": pressed,
                      onClick: () => onSelect(position.id!),
                      onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onSelect(position.id!);
                        } else if (
                          [
                            "ArrowLeft",
                            "ArrowRight",
                            "ArrowUp",
                            "ArrowDown",
                          ].includes(event.key)
                        ) {
                          event.preventDefault();
                          const current = groupZones.find(
                            (candidate) => candidate.zoneId === position.id,
                          );
                          const next =
                            current &&
                            adjacentZone(groupZones, current, event.key);
                          if (!next) return;
                          onSelect(next.zoneId);
                          const controls = event.currentTarget
                            .closest("svg")
                            ?.querySelectorAll<SVGGElement>(
                              "[data-detail-position-code]",
                            );
                          [...(controls ?? [])]
                            .find(
                              (control) =>
                                control.getAttribute(
                                  "data-detail-position-code",
                                ) === next.code,
                            )
                            ?.focus();
                        }
                      },
                    })}
              >
                <rect
                  x={x}
                  y={y}
                  width={position.widthMm}
                  height={position.depthMm}
                  fill={planColors.rack}
                  // The selected position's edge is blue and solid.
                  stroke={
                    pressed ? planColors.rackSelected : planColors.rackEdge
                  }
                  strokeWidth="14"
                  strokeDasharray={pressed ? undefined : "40 35"}
                />
                <text
                  x={x + position.widthMm / 2}
                  y={y + position.depthMm / 2}
                  dominantBaseline="middle"
                  textAnchor="middle"
                  fill={planColors.labelInk}
                  fontSize="140"
                  fontWeight="700"
                >
                  {position.code}
                </text>
              </g>
            );
          })}
          {aisles.map((aisle, index) => {
            const width = Math.min(aisle.widthMm, aisle.depthMm);
            return (
              <g key={index} data-detail-aisle-width-mm={width}>
                <text
                  x={aisle.xMm - bounds.xMm + aisle.widthMm / 2}
                  y={aisle.yMm - bounds.yMm + aisle.depthMm / 2}
                  dominantBaseline="middle"
                  textAnchor="middle"
                  fill={planColors.labelInk}
                  fontSize={Math.min(180, width * 0.55)}
                  fontWeight="700"
                >
                  {t("floorAisleWidth", { width: m(width) })}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
