"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { ZoneFillMap, type ZoneFill } from "@/features/storageLayouts";
import { SPACE_INSIGHT_RULES } from "../../../../convex/model/dashboard/spaceInsights";
import { useSpaceHistory, useZones, type Ready } from "../dashboardApi";
import { OptionButton } from "../FilterSheet";
import {
  ReadStatus,
  StatusIcon,
  WhenReady,
  WidgetCard,
  useNumbers,
  type WidgetProps,
} from "./parts";
import { NEARLY_FULL_PCT, NoPallets, floorUsedPct } from "./space";
import { ZoneSheet } from "./ZoneSheet";

type Space = Ready<"zones">;
type Zone = Space["zones"][number];
type History = Ready<"spaceHistory">;
type Mode = "now" | "often";

const OFTEN = SPACE_INSIGHT_RULES.oftenFullDays;
const nowStep = (pct: number, fullPct: number): ZoneFill["step"] =>
  pct >= fullPct ? 3 : pct >= NEARLY_FULL_PCT ? 2 : pct >= 50 ? 1 : 0;
const oftenStep = (days: number): ZoneFill["step"] =>
  days >= OFTEN ? 3 : days >= OFTEN / 2 ? 2 : days > 0 ? 1 : 0;

/**
 * The floor plan of one building and floor, each zone filled to the floor
 * its registered pallets use ("water level"), or shaded by how many of the
 * last 30 days it was full. Tapping a zone opens its detail sheet.
 */
export function SpaceMap({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.spaceMap");
  const state = useZones(ctx);
  const history = useSpaceHistory(ctx);
  const [mode, setMode] = useState<Mode>("now");
  const [place, setPlace] = useState<{
    readonly buildingId?: string;
    readonly floorId?: string;
  }>({});
  const [zone, setZone] = useState<{ id: string; code: string } | null>(null);
  const [open, setOpen] = useState(false);
  const opener = useRef<Element | null>(null);
  const select = (next: Zone) => {
    opener.current = document.activeElement;
    setZone({ id: next.id, code: next.code });
    setOpen(true);
  };
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("title")}
    >
      <WhenReady state={state}>
        {(space) =>
          space.hasPlacements ? (
            <MapBody
              space={space}
              history={history.status === "ready" ? history.value : null}
              historyState={history}
              fullPct={ctx.settings.zoneFullPct}
              mode={mode}
              onMode={setMode}
              place={place}
              onPlace={setPlace}
              selectedId={open ? (zone?.id ?? null) : null}
              onSelect={select}
            />
          ) : (
            <NoPallets />
          )
        }
      </WhenReady>
      <ZoneSheet
        ctx={ctx}
        zone={zone}
        open={open}
        onOpenChange={setOpen}
        onClosed={() => {
          const target = opener.current;
          if (target instanceof HTMLElement || target instanceof SVGElement)
            target.focus();
        }}
        onExited={() => setZone(null)}
      />
    </WidgetCard>
  );
}

function MapBody({
  space,
  history,
  historyState,
  fullPct,
  mode,
  onMode,
  place,
  onPlace,
  selectedId,
  onSelect,
}: {
  readonly space: Space;
  readonly history: History | null;
  readonly historyState: ReturnType<typeof useSpaceHistory>;
  readonly fullPct: number;
  readonly mode: Mode;
  readonly onMode: (mode: Mode) => void;
  readonly place: { readonly buildingId?: string; readonly floorId?: string };
  readonly onPlace: (place: { buildingId?: string; floorId?: string }) => void;
  readonly selectedId: string | null;
  readonly onSelect: (zone: Zone) => void;
}) {
  const t = useTranslations("InventoryDashboard.spaceMap");
  const insights = useTranslations("InventoryDashboard.spaceInsights");
  const spaceText = useTranslations("InventoryDashboard.space");
  const numbers = useNumbers();
  const buildings = space.buildings.filter((building) =>
    space.zones.some((zone) => zone.buildingId === building.id),
  );
  const building =
    buildings.find(({ id }) => id === place.buildingId) ?? buildings[0];
  if (!building)
    return <p className="text-sm text-muted">{t("noZonesOnFloor")}</p>;
  const own = space.zones.filter((zone) => zone.buildingId === building.id);
  const floors = space.floors
    .filter(
      (floor) =>
        floor.buildingId === building.id &&
        own.some((zone) => zone.floorId === floor.id),
    )
    .sort((a, b) => a.floorNumber - b.floorNumber);
  const floor = floors.find(({ id }) => id === place.floorId) ?? floors[0];
  const here = floor ? own.filter((zone) => zone.floorId === floor.id) : own;
  const days = new Map(history?.zones.map((row) => [row.id, row]) ?? []);
  const fills = here.map((zone): ZoneFill => {
    const shape = {
      id: zone.id,
      code: zone.code,
      xMm: zone.xMm,
      yMm: zone.yMm,
      widthMm: zone.widthMm,
      depthMm: zone.depthMm,
    };
    if (mode === "often") {
      const row = days.get(zone.id);
      const full = row?.fullDays ?? 0;
      const known = (row?.recordedDays ?? 0) > 0;
      return {
        ...shape,
        level: null,
        flood: true,
        step: oftenStep(full),
        marker: full >= OFTEN ? "danger" : undefined,
        valueLabel: known ? t("daysShort", { days: full }) : "–",
        ariaLabel: known
          ? t("zoneOften", { zone: zone.code, days: full })
          : t("zoneOftenNoHistory", { zone: zone.code }),
      };
    }
    const pct = space.occupancyReady ? zone.pct : null;
    if (pct === null)
      return {
        ...shape,
        level: null,
        step: 0,
        valueLabel: "—",
        ariaLabel: t("zoneUnknown", { zone: zone.code }),
      };
    const marker =
      pct >= fullPct
        ? "danger"
        : pct >= NEARLY_FULL_PCT
          ? "warning"
          : undefined;
    return {
      ...shape,
      level: pct,
      step: nowStep(pct, fullPct),
      marker,
      valueLabel: numbers.pct(pct),
      ariaLabel: t(
        marker === "danger"
          ? "zoneNowFull"
          : marker === "warning"
            ? "zoneNowNearly"
            : "zoneNow",
        { zone: zone.code, pct },
      ),
    };
  });
  return (
    <div className="space-y-3">
      <div role="group" aria-label={t("view")} className="flex gap-1.5">
        {(["now", "often"] as const).map((option) => (
          <OptionButton
            key={option}
            pressed={mode === option}
            onClick={() => onMode(option)}
          >
            {t(option)}
          </OptionButton>
        ))}
      </div>
      {buildings.length > 1 ? (
        <div
          role="group"
          aria-label={t("buildings")}
          className="flex gap-1.5 overflow-x-auto pb-1"
        >
          {buildings.map((option) => {
            const pct = space.occupancyReady
              ? floorUsedPct(
                  space.zones.filter((zone) => zone.buildingId === option.id),
                )
              : null;
            return (
              <OptionButton
                key={option.id}
                pressed={option.id === building.id}
                onClick={() => onPlace({ buildingId: option.id })}
              >
                <span className="whitespace-nowrap">
                  {t("buildingChip", {
                    name: option.name,
                    pct: pct === null ? "—" : numbers.pct(pct),
                  })}
                </span>
              </OptionButton>
            );
          })}
        </div>
      ) : null}
      {floors.length > 1 ? (
        <div role="group" aria-label={t("floors")} className="flex gap-1.5">
          {floors.map((option) => (
            <OptionButton
              key={option.id}
              pressed={option.id === floor?.id}
              onClick={() =>
                onPlace({ buildingId: building.id, floorId: option.id })
              }
            >
              {t("floorChip", { number: option.floorNumber })}
            </OptionButton>
          ))}
        </div>
      ) : null}
      <ZoneFillMap
        label={t("mapLabel", { building: building.name })}
        building={building}
        floor={{
          widthMm: floor?.widthMm ?? building.widthMm,
          depthMm: floor?.depthMm ?? building.depthMm,
          offsetXMm: floor?.offsetXMm ?? 0,
          offsetYMm: floor?.offsetYMm ?? 0,
        }}
        zones={fills}
        selectedId={selectedId}
        onSelect={(id) => {
          const zone = here.find((entry) => entry.id === id);
          if (zone) onSelect(zone);
        }}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {mode === "now" ? (
          <>
            <span className="flex items-center gap-1">
              <StatusIcon tone="warning" small />
              {t("nearly", { pct: NEARLY_FULL_PCT })}
            </span>
            <span className="flex items-center gap-1">
              <StatusIcon tone="danger" small />
              {t("full", { pct: fullPct })}
            </span>
            <span>{t("legendNow")}</span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1">
              <StatusIcon tone="danger" small />
              {t("oftenMarker", { days: OFTEN })}
            </span>
            <span>{t("legendOften", { pct: fullPct })}</span>
          </>
        )}
      </div>
      {mode === "often" && historyState.status !== "ready" ? (
        <ReadStatus state={historyState} />
      ) : null}
      {mode === "often" && history?.historyStartedOn === null ? (
        <p className="text-xs text-muted">{insights("historyNotStarted")}</p>
      ) : null}
      {!space.occupancyReady ? (
        <p className="text-xs text-muted">{spaceText("rebuilding")}</p>
      ) : null}
      <p className="text-xs text-muted">{t("tapHint")}</p>
    </div>
  );
}
