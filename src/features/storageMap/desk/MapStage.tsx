"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import {
  floorKey,
  legendOf,
  MapControls,
  MapKey,
  MapLegend,
  StorageMapCanvas,
  type LegendKey,
  type MapEvents,
  type MapFilter,
  type MapMode,
  type MapScene,
  type MapTool,
  type StorageMapHandle,
} from "../engine";
import { useDragToMove } from "../placing/useDragToMove";
import {
  useCamera,
  useDesk,
  useMapLayer,
  useMergedLayer,
  type Desk,
} from "./DeskContext";
import styles from "./DeskLayout.module.css";
import { changeMapChoices, useMapChoices } from "./mapChoices";
import type { MapLayer } from "./mapLayers";
import { isTab } from "./pages";
import { createTape, MeasureNote } from "./MeasureNote";
import type { SearchHits } from "./search";
import { useLooks } from "./useLooks";
import { useMapTexts } from "./useMapTexts";

const NO_CODES: readonly string[] = [];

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
  const drag = useDragToMove();
  const { at } = desk.page;
  useMapLayer(at === "spot" || at === "pallet" ? drag : null);
  const layer = useMergedLayer();
  const camera = useCamera();
  const { board, building, floor, setFloor, today, now } = desk;
  // What somebody is typing on the page shows on the map before it is saved.
  const layout = useMemo(
    () => (layer.layout ? { ...board.layout, ...layer.layout } : board.layout),
    [board.layout, layer.layout],
  );
  const rules = useMemo(
    () => ({ ...board.rules, ...layer.rules }),
    [board.rules, layer.rules],
  );
  const choices = useMapChoices();
  const mode = layer.mode ?? choices.mode;
  // Another colouring has other entries.
  const only = desk.legend?.mode === mode ? desk.legend.key : null;
  const [tool, setTool] = useState<MapTool | null>(null);
  const [tape] = useState(createTape);
  const [map, setMap] = useState<StorageMapHandle | null>(null);
  useEscapeForTool(tool, () => setTool(null));

  const looks = useLooks(board, {
    rules,
    mode,
    today,
    now,
    hidden: layer.hidden,
    draft: layer.draft,
  });
  const texts = useMapTexts(desk, looks, layer.dragText, rules);
  // The engine compares the layout, so stock that changes must not make it new.
  const drawing = useMemo(
    () => ({ ...layout, measures: [], limits: [] }),
    [layout],
  );
  const scene = useMemo<MapScene>(
    () => ({
      key: building.id,
      layout: drawing,
      places: looks,
      fullPercent: rules.fullPercent,
    }),
    [building.id, drawing, looks, rules.fullPercent],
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
  // Its own page is about one pallet, so whatever stands before it goes pale.
  const opened = desk.page.at === "pallet" ? desk.page.id : undefined;
  const standing = opened !== undefined && board.stock.pallets.has(opened);
  const filter = useMemo<MapFilter | null>(() => {
    if (layer.filter !== undefined) return layer.filter;
    if (standing && !searched) return { pallets: new Set([opened!]) };
    if (!searched && !only) return null;
    return {
      ...(searched ? { places: searched } : {}),
      ...(only ? { legend: only } : {}),
    };
  }, [layer.filter, searched, only, standing, opened]);

  const found = selectedCodes(desk, layer);
  const key = found.join("\n");
  const selected = useMemo(() => (key ? key.split("\n") : NO_CODES), [key]);
  // A place chosen in a list may be out of sight. One chosen on the map is
  // not, and then the camera stays still by itself.
  useEffect(() => {
    if (map && selected.length > 0) map.flyTo(selected);
  }, [map, selected]);
  // A tab is about the whole building, whatever the page before it showed.
  const onTab = isTab(desk.page);
  useEffect(() => {
    if (map && onTab) map.rest();
  }, [map, onTab, at]);
  const { loading } = board.stock;
  const facts = (loading ? NO_CODES : selected).map((code) => {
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
  const note: ReactNode =
    tool === "measure" ? (
      <MeasureNote tape={tape} />
    ) : tool === "select" ? (
      t("selectHint")
    ) : (
      (layer.legend ?? (loading ? t("stockLoading") : undefined))
    );
  // A phone shows only what somebody has to do on the map. That it is lit is
  // plain to see there.
  const quiet =
    note === undefined || (tool === null && layer.onPick === undefined);
  const colours = {
    labels: texts.legend,
    mode,
    onModeChange: (next: MapMode) => {
      changeMapChoices({ mode: next });
      desk.setLegend(null);
    },
    entries,
    only,
    onOnlyChange: (key: LegendKey | null) =>
      desk.setLegend(key && { mode, key }),
  };
  const events = mapEvents(desk, layer, selected, tool, (state) => {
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
        onToolChange={(next) => {
          tape.set(null);
          setTool(next);
        }}
      >
        <MapKey {...colours} className={styles.key!} />
      </MapControls>
      <div
        className={styles.canvas}
        aria-busy={loading}
        {...(loading ? { "data-loading": "" } : {})}
      >
        <StorageMapCanvas
          {...events}
          onMeasure={tape.set}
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
          highlight={layer.highlight ?? opened}
          route={layer.route}
          arrows={layer.arrows}
          ghosts={layer.ghosts}
          canDrag={layer.canDrag}
          onHandle={onHandle}
        />
      </div>
      <MapLegend
        {...colours}
        note={note}
        className={quiet ? styles.legend! : ""}
      />
    </section>
  );
}

/** Escape puts the tool away before it closes the page. */
function useEscapeForTool(tool: MapTool | null, stop: () => void) {
  const finish = useRef(stop);
  useEffect(() => {
    finish.current = stop;
  });
  useEffect(() => {
    if (tool === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("[role=dialog], [role=menu], [role=listbox]"))
        return;
      event.preventDefault();
      event.stopPropagation();
      finish.current();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [tool]);
}

/** What a click means when the open page has no use for it itself. */
function mapEvents(
  desk: Desk,
  layer: MapLayer,
  selected: readonly string[],
  tool: MapTool | null,
  onView: NonNullable<MapEvents["onView"]>,
): MapEvents {
  const { board, page, open, back, setChosen, setPicked } = desk;
  const idOf = (code: string) => board.stock.byCode.get(code)?.place.id;
  /** On top of what is selected now, whichever page selected it. */
  const choose = (codes: readonly string[], again: "remove" | "keep") => {
    const ids = codes.flatMap((code) => idOf(code) ?? []);
    if (ids.length === 0) return;
    const next = new Set(selected.flatMap((code) => idOf(code) ?? []));
    const known = again === "remove" && ids.every((id) => next.has(id));
    for (const id of ids)
      if (known) next.delete(id);
      else next.add(id);
    const several = page.at === "spots";
    if (next.size)
      open({ at: "spots" }, { replace: several, first: () => setChosen(next) });
    else if (several) {
      setChosen(next);
      back();
    }
  };
  return {
    onView,
    onPick(code, pick) {
      if (layer.onPick?.(code, pick)) return;
      if (code === null) {
        // A tap beside the spots must not lose what was selected so far.
        if (tool === "select") return;
        if (page.at === "spot" || page.at === "spots") back();
        return;
      }
      if (tool === "select" || pick.additive)
        return choose(pick.codes, "remove");
      const id = idOf(code);
      if (id === undefined) return;
      const onSpot = page.at === "spot";
      // A second click is for the pallets: the page of the spot ticks them.
      if (onSpot && page.id === id) return;
      open(
        { at: "spot", id },
        { replace: onSpot, first: () => setPicked(new Set()) },
      );
    },
    onSelectArea(codes) {
      if (!layer.onSelectArea?.(codes)) choose(codes, "keep");
    },
    onDragPallet(palletId, from, to) {
      if (to !== null) layer.onDropPallet?.(palletId, from, to);
    },
  };
}
