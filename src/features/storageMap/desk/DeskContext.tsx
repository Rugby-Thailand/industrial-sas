"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { StockBuilding } from "@/lib/convex/stockApi";
import type { Board } from "../data/useBoard";
import type { LegendKey, MapMode } from "../engine/types";
import { createMapLayers, type MapLayer, type MapLayers } from "./mapLayers";
import type { DeskPage } from "./pages";
import type { DeskNavigation } from "./useDeskPage";
import { forgetLeftPicked, pickedBack } from "./leftPicked";

export interface DeskMessage {
  readonly text: string;
  /** The history entry that Undo takes back. */
  readonly historyId?: string | undefined;
  /** A way on from what is said, such as to a pallet that has to be counted. */
  readonly action?:
    { readonly label: string; readonly run: () => void } | undefined;
}
interface ShownMessage extends DeskMessage {
  /** The same sentence twice is two messages. */
  readonly key: number;
}

const NONE: ReadonlySet<string> = new Set();

/** An entry counts only while the map is coloured the way it belongs to. */
export interface PressedLegend {
  readonly mode: MapMode;
  readonly key: LegendKey;
}

/** What every page beside the map works with. */
export interface Desk {
  readonly warehouseId: string;
  readonly building: StockBuilding;
  readonly buildings: readonly StockBuilding[];
  readonly board: Board;
  readonly page: DeskNavigation["page"];
  readonly open: DeskNavigation["open"];
  /** Back, or after a direct link to the page above the open one. */
  readonly back: DeskNavigation["back"];
  /** Ticked pallets, by id. They go with the person from page to page. */
  readonly picked: ReadonlySet<string>;
  readonly setPicked: (picked: ReadonlySet<string>) => void;
  /** Several places chosen on the map, by id. */
  readonly chosen: ReadonlySet<string>;
  readonly setChosen: (chosen: ReadonlySet<string>) => void;
  /** Says what was done, with Undo when it can be taken back. */
  readonly tell: (message: DeskMessage) => void;
  readonly message: ShownMessage | null;
  readonly dismissMessage: () => void;
  /** Turns the map to these places, by code. */
  readonly show: (codes: readonly string[]) => void;
  /** What is typed in the search box. */
  readonly query: string;
  readonly setQuery: (query: string) => void;
  /** The floor on the map, or null for all of them. Lists follow it. */
  readonly floor: string | null;
  readonly setFloor: (floor: string | null) => void;
  /** The pressed entry of the legend. The stock list follows it. */
  readonly legend: PressedLegend | null;
  readonly setLegend: (legend: PressedLegend | null) => void;
  /** Today at the warehouse, and the time for days in stock. */
  readonly today: string;
  readonly now: number;
}

const DeskContext = createContext<Desk | null>(null);
/** The page above the open one, told by the open page. */
const ParentContext = createContext<ReturnType<typeof createParent> | null>(
  null,
);
function createParent() {
  let parent: DeskPage | undefined;
  return {
    get: () => parent,
    set: (next: DeskPage | undefined) => {
      parent = next;
    },
  };
}
/** Where every way back leads when this page was opened by a link. */
export function useParentPage(parent: DeskPage | undefined) {
  const above = useContext(ParentContext);
  const { at, id, tab } = parent ?? {};
  useLayoutEffect(() => {
    above?.set(at && { at, id, tab });
    return () => above?.set(undefined);
  }, [above, at, id, tab]);
}

export interface PanelPressed {
  readonly place: number;
  readonly text: string;
}

/** Scroll and focus positions kept for Back within one visit to the map. */
export interface PanelMemory {
  readonly scrolled: Map<string, number>;
  readonly pressed: Map<string, PanelPressed>;
  /** True once: the first page of a visit does not take the focus. */
  readonly isFirst: () => boolean;
}
const PanelMemoryContext = createContext<PanelMemory | null>(null);
function createPanelMemory(): PanelMemory {
  let arrived = false;
  return {
    scrolled: new Map(),
    pressed: new Map(),
    isFirst() {
      const first = !arrived;
      arrived = true;
      return first;
    },
  };
}
export const usePanelMemory = () => useContext(PanelMemoryContext);

const LayersContext = createContext<MapLayers | null>(null);

/** The map's camera, once the map is there. */
interface Camera {
  readonly show: (codes: readonly string[]) => void;
  readonly attach: (fly: ((codes: readonly string[]) => void) | null) => void;
}
const CameraContext = createContext<Camera | null>(null);
function createCamera(): Camera {
  let fly: ((codes: readonly string[]) => void) | null = null;
  return {
    show: (codes) => fly?.(codes),
    attach: (next) => {
      fly = next;
    },
  };
}
export function useCamera(): Camera {
  const camera = useContext(CameraContext);
  if (!camera) throw new Error("useCamera needs a DeskProvider");
  return camera;
}

export function useDesk(): Desk {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error("useDesk needs a DeskProvider");
  return desk;
}

export function DeskProvider({
  warehouseId,
  building,
  buildings,
  board,
  navigation,
  today,
  now,
  children,
}: Pick<
  Desk,
  "warehouseId" | "building" | "buildings" | "board" | "today" | "now"
> & {
  readonly navigation: DeskNavigation;
  readonly children: ReactNode;
}) {
  const [layers] = useState(createMapLayers);
  const [picked, setPicked] = useState(pickedBack);
  useEffect(forgetLeftPicked, []);
  const [chosen, setChosen] = useState(NONE);
  const [query, setQuery] = useState("");
  const [floor, setFloor] = useState<string | null>(null);
  const [legend, setLegend] = useState<PressedLegend | null>(null);
  const [message, setMessage] = useState<ShownMessage | null>(null);
  const [camera] = useState(createCamera);
  const tell = useCallback(
    (next: DeskMessage) =>
      setMessage((before) => ({ ...next, key: (before?.key ?? 0) + 1 })),
    [],
  );
  const dismissMessage = useCallback(() => setMessage(null), []);
  // Another building: what was ticked there does not count here.
  const [owner, setOwner] = useState(building.id);
  if (owner !== building.id) {
    setOwner(building.id);
    setPicked(NONE);
    setChosen(NONE);
    setQuery("");
    setFloor(null);
    setLegend(null);
  }
  const here = usePresentPallets(picked, board);
  const { page, open, back: leave } = navigation;
  const [above] = useState(createParent);
  const [panelMemory] = useState(createPanelMemory);
  const back = useCallback<Desk["back"]>(
    (parent) => leave(parent ?? above.get()),
    [leave, above],
  );
  const desk = useMemo<Desk>(
    () => ({
      warehouseId,
      building,
      buildings,
      board,
      page,
      open,
      back,
      picked: here,
      setPicked,
      chosen,
      setChosen,
      tell,
      message,
      dismissMessage,
      show: camera.show,
      query,
      setQuery,
      floor,
      setFloor,
      legend,
      setLegend,
      today,
      now,
    }),
    [
      warehouseId,
      building,
      buildings,
      board,
      page,
      open,
      back,
      here,
      chosen,
      tell,
      message,
      dismissMessage,
      camera,
      query,
      floor,
      legend,
      today,
      now,
    ],
  );
  return (
    <LayersContext.Provider value={layers}>
      <CameraContext.Provider value={camera}>
        <ParentContext.Provider value={above}>
          <PanelMemoryContext.Provider value={panelMemory}>
            <DeskContext.Provider value={desk}>{children}</DeskContext.Provider>
          </PanelMemoryContext.Provider>
        </ParentContext.Provider>
      </CameraContext.Provider>
    </LayersContext.Provider>
  );
}

/** Ticked pallets that still stand here; somebody else may have moved one. */
function usePresentPallets(picked: ReadonlySet<string>, board: Board) {
  return useMemo(() => {
    const { pallets } = board.stock;
    const waiting = new Set<string>(
      board.unplaced.waiting.map((pallet) => pallet.id),
    );
    const here = [...picked].filter((id) => pallets.has(id) || waiting.has(id));
    return here.length === picked.size ? picked : new Set(here);
  }, [picked, board]);
}

/**
 * What this page wants on the map while it is open. Give it a memoized layer:
 * a new object draws the map again.
 */
export function useMapLayer(layer: MapLayer | null) {
  const layers = useContext(LayersContext);
  const id = useId();
  useEffect(() => {
    layers?.set(id, layer);
  }, [layers, id, layer]);
  useEffect(() => () => layers?.set(id, null), [layers, id]);
}

/**
 * Outlines a pallet on the map while somebody points at its row. Give the
 * answer to the row, and call it with null when the pointer leaves.
 */
export function usePoint(): (palletId: string | null) => void {
  const layers = useContext(LayersContext);
  const id = useId();
  useEffect(() => () => layers?.set(id, null), [layers, id]);
  return useCallback(
    (palletId) => layers?.set(id, palletId ? { highlight: palletId } : null),
    [layers, id],
  );
}

/** For the map itself: the layers of the open pages, put together. */
export function useMergedLayer(): MapLayer {
  const layers = useContext(LayersContext);
  if (!layers) throw new Error("useMergedLayer needs a DeskProvider");
  return useSyncExternalStore(layers.subscribe, layers.get, layers.get);
}
