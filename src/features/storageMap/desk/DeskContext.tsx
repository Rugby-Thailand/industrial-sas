"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { StockBuilding } from "@/lib/convex/stockApi";
import type { Board } from "../data/useBoard";
import { createMapLayers, type MapLayer, type MapLayers } from "./mapLayers";
import type { DeskNavigation } from "./useDeskPage";

export interface DeskMessage {
  readonly text: string;
  /** The history entry that Undo takes back. */
  readonly historyId?: string | undefined;
}
interface ShownMessage extends DeskMessage {
  /** The same sentence twice is two messages. */
  readonly key: number;
}

const NONE: ReadonlySet<string> = new Set();

/** What every page beside the map works with. */
export interface Desk {
  readonly warehouseId: string;
  readonly building: StockBuilding;
  readonly buildings: readonly StockBuilding[];
  readonly board: Board;
  readonly page: DeskNavigation["page"];
  readonly open: DeskNavigation["open"];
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
}

const DeskContext = createContext<Desk | null>(null);
const LayersContext = createContext<MapLayers | null>(null);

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
  show,
  children,
}: Pick<Desk, "warehouseId" | "building" | "buildings" | "board" | "show"> & {
  readonly navigation: DeskNavigation;
  readonly children: ReactNode;
}) {
  const [layers] = useState(createMapLayers);
  const [picked, setPicked] = useState(NONE);
  const [chosen, setChosen] = useState(NONE);
  const [message, setMessage] = useState<ShownMessage | null>(null);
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
  }
  const here = usePresentPallets(picked, board);
  const { page, open, back } = navigation;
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
      show,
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
      show,
    ],
  );
  return (
    <LayersContext.Provider value={layers}>
      <DeskContext.Provider value={desk}>{children}</DeskContext.Provider>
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

/** For the map itself: the layers of the open pages, put together. */
export function useMergedLayer(): MapLayer {
  const layers = useContext(LayersContext);
  if (!layers) throw new Error("useMergedLayer needs a DeskProvider");
  return useSyncExternalStore(layers.subscribe, layers.get, layers.get);
}
