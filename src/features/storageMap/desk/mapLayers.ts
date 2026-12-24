/**
 * What the open page wants to see on the map, and what it wants to hear from
 * it. Pages set a layer while they are open; the newest one wins, part by
 * part, so a question on top of a task leaves the task's arrows alone.
 */
import type { StockLayout } from "@/lib/convex/stockApi";
import type { PlaceSettings } from "../../../../convex/model/stock/board";
import type { StockRules } from "../../../../convex/model/stock/settings";
import type {
  MapArrow,
  MapCanDrag,
  MapFilter,
  MapGhosts,
  MapLabels,
  MapMode,
  MapPick,
  MapRoute,
  MapScene,
} from "../engine/types";

/** What a layout draws, without what the building is called. */
export type DrawnLayout = Pick<
  StockLayout,
  "w" | "d" | "h" | "floors" | "areas" | "racks" | "signs"
> & { readonly places: MapScene["layout"]["places"] };

export interface MapLayer {
  readonly filter?: MapFilter | null | undefined;
  readonly arrows?: readonly MapArrow[] | undefined;
  readonly ghosts?: MapGhosts | null | undefined;
  readonly route?: MapRoute | null | undefined;
  /** Colour by this while the page is open. */
  readonly mode?: MapMode | undefined;
  /** Place codes shown as selected. */
  readonly selected?: readonly string[] | undefined;
  /** Pallets outlined by a row somebody points at. */
  readonly highlight?: string | null | undefined;
  /** One sentence in place of the legend, such as "Lit spots have room." */
  readonly legend?: string | undefined;
  /** Blind count: hide the pallets of these places. */
  readonly hidden?: ReadonlySet<string> | undefined;
  /** Draw places, by code, as if this was set, while limits are edited. */
  readonly draft?: ReadonlyMap<string, PlaceSettings> | undefined;
  /** Colour the map by these rules while the settings are edited. */
  readonly rules?: Partial<StockRules> | undefined;
  /** Draw the building like this while its sizes are typed. */
  readonly layout?: DrawnLayout | undefined;
  /** True: the page used the click. Otherwise the map opens the spot. */
  readonly onPick?:
    ((code: string | null, pick: MapPick) => boolean) | undefined;
  readonly onSelectArea?: ((codes: readonly string[]) => boolean) | undefined;
  /** May this pallet be dragged away from this place? */
  readonly canDrag?: MapCanDrag | undefined;
  /** Next to the pointer while a pallet is dragged. */
  readonly dragText?: MapLabels["drag"] | undefined;
  readonly onDropPallet?:
    ((palletId: string, fromCode: string, toCode: string) => void) | undefined;
  /** A scan or a code typed in the search box while the page is open. */
  readonly onCode?: ((code: string) => boolean) | undefined;
}

export interface MapLayers {
  readonly set: (id: string, layer: MapLayer | null) => void;
  readonly get: () => MapLayer;
  readonly subscribe: (listener: () => void) => () => void;
}

const NOTHING: MapLayer = {};

export function createMapLayers(): MapLayers {
  const layers = new Map<string, MapLayer>();
  const listeners = new Set<() => void>();
  let merged = NOTHING;
  return {
    set(id, layer) {
      if (layer) layers.set(id, layer);
      else if (!layers.delete(id)) return;
      // An undefined part does not cover the layer below it.
      merged = Object.assign(
        {},
        ...[...layers.values()].map((own) =>
          Object.fromEntries(
            Object.entries(own).filter(([, value]) => value !== undefined),
          ),
        ),
      );
      for (const listener of listeners) listener();
    },
    get: () => merged,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
