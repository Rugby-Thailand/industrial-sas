"use client";

import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import {
  floorKey,
  legendOf,
  MapControls,
  MapLegend,
  type LegendKey,
  type MapEvents,
  type MapFilter,
  type MapScene,
  type MapTool,
  type StorageMapHandle,
} from "../engine";
import { useCamera, useDesk, useMergedLayer, type Desk } from "./DeskContext";
import styles from "./DeskLayout.module.css";
import { changeMapChoices, useMapChoices } from "./mapChoices";
import type { MapLayer } from "./mapLayers";
import type { SearchHits } from "./search";
import { useLooks } from "./useLooks";
import { useMapTexts } from "./useMapTexts";

const NO_CODES: readonly string[] = [];

const StorageMapCanvas = dynamic(
  () => import("../engine/StorageMapCanvas").then((m) => m.StorageMapCanvas),
  { ssr: false, loading: () => <Skeleton className="size-full" /> },
);

/** The places that belong to the open page, by code. */
function selectedCodes(desk: Desk, layer: MapLayer): readonly string[] {
  if (layer.selected) return layer.selected;
  const { page, board, chosen } = desk;
  const codeOf = (id: string) => board.stock.byId.get(id)?.place.code ?? [];
  switch (page.at) {
    case "spot":
      return page.id === undefined ? NO_CODES : [codeOf(page.id)].flat();
    case "spots":
      return [...chosen].flatMap(codeOf);
    case "pallet":
      return page.id === undefined
        ? NO_CODES
        : [board.stock.pallets.get(page.id)?.at.place.code ?? []].flat();
    default:
      return NO_CODES;
  }
}

/** The map between its two rows of controls. Nothing lies on top of it. */
export function MapStage({ hits }: { readonly hits: SearchHits | null }) {
  const t = useTranslations("StockMap");
  const locale = useLocale();
  const desk = useDesk();
  const layer = useMergedLayer();
  const camera = useCamera();
  const { board, building, floor, setFloor, today, now } = desk;
  const { layout } = board;
  const choices = useMapChoices();
  const mode = layer.mode ?? choices.mode;
  const [only, setOnly] = useState<LegendKey | null>(null);
  const [tool, setTool] = useState<MapTool | null>(null);
  const [map, setMap] = useState<StorageMapHandle | null>(null);
  // Another colouring or building has other entries.
  const [legendOwner, setLegendOwner] = useState(`${building.id}|${mode}`);
  if (legendOwner !== `${building.id}|${mode}`) {
    setLegendOwner(`${building.id}|${mode}`);
    setOnly(null);
  }

  const looks = useLooks(board, {
    mode,
    today,
    now,
    hidden: layer.hidden,
    draft: layer.draft,
  });
  const texts = useMapTexts(desk, looks, layer.dragText);
  const scene = useMemo<MapScene>(
    () => ({
      key: building.id,
      layout: { ...layout, measures: [], limits: [] },
      places: looks,
      fullPercent: board.rules.fullPercent,
    }),
    [building.id, layout, looks, board.rules.fullPercent],
  );
  const entries = useMemo(
    () =>
      legendOf(
        layout.places
          .filter((place) => floor === null || String(place.floor) === floor)
          .flatMap(({ code }) => looks.get(code) ?? []),
        mode,
      ),
    [layout, looks, floor, mode],
  );
  const searched = hits?.codes;
  const filter = useMemo<MapFilter | null>(() => {
    if (layer.filter !== undefined) return layer.filter;
    if (!searched && !only) return null;
    return {
      ...(searched ? { places: searched } : {}),
      ...(only ? { legend: only } : {}),
    };
  }, [layer.filter, searched, only]);

  const found = selectedCodes(desk, layer);
  const key = found.join("\n");
  const selected = useMemo(() => (key ? key.split("\n") : NO_CODES), [key]);
  // A place chosen in a list may be out of sight. One chosen on the map is
  // not, and then the camera stays still by itself.
  useEffect(() => {
    if (map && selected.length > 0) map.flyTo(selected);
  }, [map, selected]);
  const facts = selected.map((code) => {
    const look = looks.get(code);
    if (!look) return code;
    if (look.hidden) return t("card.levelHidden", { spot: look.name });
    return t("fact", {
      spot: look.name,
      stored: look.stored,
      room: look.capacity,
    });
  });

  const onHandle = useCallback(
    (handle: StorageMapHandle | null) => {
      setMap(handle);
      camera.attach(handle && ((codes) => handle.flyTo(codes)));
    },
    [camera],
  );
  const events = mapEvents(desk, layer, tool, (state) => {
    if (state.view !== choices.view) changeMapChoices({ view: state.view });
    setFloor(state.floor);
  });

  return (
    <section aria-label={t("map")} className={styles.map}>
      <MapControls
        labels={texts.controls}
        map={map}
        view={choices.view}
        onViewChange={(view) => changeMapChoices({ view })}
        floors={layout.floors.map((one) => ({
          key: floorKey(one),
          label:
            one.name === undefined
              ? t("floorShort", { n: one.n })
              : labelIn(one.name, locale),
        }))}
        floor={floor}
        onFloorChange={setFloor}
        tool={tool}
        onToolChange={setTool}
      />
      <div className={styles.canvas}>
        <StorageMapCanvas
          {...events}
          scene={scene}
          view={choices.view}
          floor={floor}
          mode={mode}
          show={choices.show}
          labels={texts.labels}
          name={t("mapName")}
          facts={facts}
          filter={filter}
          tool={tool}
          selected={selected}
          picked={desk.picked}
          highlight={layer.highlight}
          route={layer.route}
          arrows={layer.arrows}
          ghosts={layer.ghosts}
          canDrag={layer.canDrag}
          onHandle={onHandle}
        />
      </div>
      <MapLegend
        labels={texts.legend}
        mode={mode}
        onModeChange={(next) => changeMapChoices({ mode: next })}
        entries={entries}
        only={only}
        onOnlyChange={setOnly}
        note={layer.legend}
        className={layer.legend === undefined ? styles.legend! : ""}
      />
    </section>
  );
}

/** What a click means when the open page has no use for it itself. */
function mapEvents(
  desk: Desk,
  layer: MapLayer,
  tool: MapTool | null,
  onView: NonNullable<MapEvents["onView"]>,
): MapEvents {
  const { board, page, open, back, chosen, setChosen, picked, setPicked } =
    desk;
  const idOf = (code: string) => board.stock.byCode.get(code)?.place.id;
  const choose = (codes: readonly string[], add: boolean) => {
    const ids = codes.flatMap((code) => idOf(code) ?? []);
    const next = new Set(add ? chosen : []);
    const known = ids.every((id) => next.has(id));
    for (const id of ids)
      if (add && known) next.delete(id);
      else next.add(id);
    setChosen(next);
    if (next.size === 0) {
      if (page.at === "spots") back();
    } else open({ at: "spots" }, { replace: page.at === "spots" });
  };
  return {
    onView,
    onPick(code, pick) {
      if (layer.onPick?.(code, pick)) return;
      if (code === null) {
        if (page.at === "spot" || page.at === "spots") back();
        return;
      }
      if (tool === "select" || pick.additive) return choose(pick.codes, true);
      const id = idOf(code);
      if (id === undefined) return;
      if (page.at === "spot" && page.id === id) {
        // A second click ticks the pallet under the pointer.
        if (pick.palletId === undefined) return;
        const next = new Set(picked);
        if (!next.delete(pick.palletId)) next.add(pick.palletId);
        setPicked(next);
        return;
      }
      setPicked(new Set());
      open({ at: "spot", id }, { replace: page.at === "spot" });
    },
    onSelectArea(codes) {
      if (!layer.onSelectArea?.(codes)) choose(codes, false);
    },
    onDragPallet(palletId, from, to) {
      if (to !== null) layer.onDropPallet?.(palletId, from, to);
    },
  };
}
