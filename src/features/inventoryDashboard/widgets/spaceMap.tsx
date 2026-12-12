"use client";

import { AlertTriangle, CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { ZoneFillMap, type ZoneFill } from "@/features/storageLayouts";
import { cn } from "@/lib/utils";
import { useSpaceHistory, useZones, type Ready } from "../dashboardApi";
import { OptionButton } from "../FilterSheet";
import {
  DAY_BANDS,
  STEP_SWATCH,
  daysStep,
  pctBands,
  pctStep,
  type Band,
} from "./mapScale";
import {
  ReadStatus,
  WhenReady,
  WidgetCard,
  useNumbers,
  type WidgetProps,
} from "./parts";
import { NoPallets, floorUsedPct } from "./space";
import { ZoneSheet } from "./ZoneSheet";

type Space = Ready<"zones">;
type Zone = Space["zones"][number];
type History = Ready<"spaceHistory">;
type Mode = "now" | "often";

/**
 * The floor plan of one building and floor, each whole zone coloured by the
 * floor its registered pallets use, or by how many of the last 30 days it was
 * full, on one calm-until-it-matters scale. Tapping a zone opens its sheet.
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
        step: known ? daysStep(full) : null,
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
        step: null,
        valueLabel: "—",
        ariaLabel: t("zoneUnknown", { zone: zone.code }),
      };
    const step = pctStep(pct, fullPct);
    return {
      ...shape,
      step,
      valueLabel: numbers.pct(pct),
      ariaLabel: t(
        step === 4 ? "zoneNowFull" : step === 3 ? "zoneNowNearly" : "zoneNow",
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
      <MapLegend mode={mode} fullPct={fullPct} />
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

/** One row of swatches in the map's own colours, then what the value means. */
function MapLegend({
  mode,
  fullPct,
}: {
  readonly mode: Mode;
  readonly fullPct: number;
}) {
  const t = useTranslations("InventoryDashboard.spaceMap");
  const numbers = useNumbers();
  const bands = mode === "now" ? pctBands(fullPct) : DAY_BANDS;
  // Notation, like the numbers themselves: "<20%", "20–49", "≥95%".
  const range = (from: number, to: number) =>
    `${numbers.number(from)}–${numbers.number(to)}`;
  const text = ({ from, to }: Band) => {
    if (mode === "often")
      return to === null
        ? `≥${numbers.number(from)}`
        : from === to
          ? t("daysShort", { days: from })
          : range(from, to);
    if (to === null) return `≥${numbers.pct(from)}`;
    if (from === 0) return `<${numbers.pct(to + 1)}`;
    return from === to ? numbers.pct(from) : range(from, to);
  };
  return (
    <div className="space-y-1">
      <ul aria-label={t("legend")} className="flex gap-1">
        {bands.map((band) => (
          <li
            key={band.step}
            className={cn(
              "flex h-7 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-md border border-border-strong px-0.5 text-xs font-semibold whitespace-nowrap tabular-nums",
              STEP_SWATCH[band.step],
            )}
          >
            {band.step >= 3 ? <MarkerDisc danger={band.step === 4} /> : null}
            {text(band)}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        {mode === "now" ? t("legendNow") : t("legendOften", { pct: fullPct })}
      </p>
    </div>
  );
}

/** The near-full or full icon in its disc, as the map draws it. */
function MarkerDisc({ danger }: { readonly danger: boolean }) {
  const Icon = danger ? CircleAlert : AlertTriangle;
  return (
    <span
      aria-hidden
      className="grid size-3.5 shrink-0 place-items-center rounded-full bg-surface"
    >
      <Icon
        className={cn("size-2.5", danger ? "text-danger" : "text-warning")}
        strokeWidth={2.6}
      />
    </span>
  );
}
