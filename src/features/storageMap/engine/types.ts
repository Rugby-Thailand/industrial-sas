/**
 * What the outside tells the map, and what the map tells the outside.
 * Lengths of the layout are millimetres; everything on the map is metres.
 */
import type {
  CompiledLayout,
  LayoutArea,
} from "../../../../convex/model/storageMap/language";
import type {
  PlaceSettings,
  Seat,
  SeatState,
} from "../../../../convex/model/stock/board";

export type MapView = "2d" | "3d";
export type MapMode = "stock" | "fullness" | "age" | "expiry";
/** What a drag or a click on the map does instead of moving it. */
export type MapTool = "select" | "measure";

/** The meaning of a colour. `looks.ts` gives it, `palette.ts` paints it. */
export type MapTone =
  | "none"
  | "stored"
  | "reserved"
  | "out"
  | "hold"
  | `full-${0 | 1 | 2 | 3 | 4}`
  | `age-${0 | 1 | 2 | 3}`
  /** No date, later, soon, expired. */
  | `expiry-${0 | 1 | 2 | 3}`;

export type LegendKey = "empty" | "closed" | Exclude<MapTone, "none">;

export interface MapPallet {
  readonly id: string;
  readonly seat: Seat;
  readonly state: SeatState;
  readonly sizeMm: {
    readonly w: number | null;
    readonly d: number | null;
    /** Null until somebody measures it. */
    readonly h: number | null;
  };
  readonly tone: MapTone;
  readonly dim: boolean;
}

export interface MapPlaceLook {
  /** The `locations` id, or null before the layout was applied. */
  readonly id: string | null;
  readonly name: string;
  readonly capacity: number;
  /** Pallets that stand here. */
  readonly stored: number;
  /** Positions kept free for a pallet that is not here yet. */
  readonly planned: number;
  /** Of the stored pallets, those that are booked to leave. */
  readonly waiting: number;
  readonly closed: boolean;
  readonly counting: boolean;
  /** A pallet here is on hold. */
  readonly held: boolean;
  /** Somebody reported a problem here. */
  readonly issue: boolean;
  /** Blind count: the pallets must not be seen. */
  readonly hidden?: boolean | undefined;
  /** What was set for this place. It decides how the pallets stand. */
  readonly settings?: PlaceSettings | undefined;
  readonly pallets: readonly MapPallet[];
  readonly tone: MapTone;
}

export interface MapScene {
  /** Another key is another building: the camera starts again. */
  readonly key: string;
  readonly layout: CompiledLayout;
  readonly places: ReadonlyMap<string, MapPlaceLook>;
  /** From this share a place counts as full. */
  readonly fullPercent?: number | undefined;
}

/** What stays lit. Every part that is given has to match. */
export interface MapFilter {
  readonly places?: ReadonlySet<string> | undefined;
  /** Other pallets are dimmed. */
  readonly pallets?: ReadonlySet<string> | undefined;
  readonly legend?: LegendKey | undefined;
  /** While choosing a place: for how many pallets each one has room. */
  readonly room?: ReadonlyMap<string, number> | undefined;
}

export interface MapArrow {
  readonly from: string;
  readonly to: string;
  /** Dashed when the move is under way, solid while it is being planned. */
  readonly kind: "underway" | "planning";
}

/** Glass pallets: where the chosen ones will stand. */
export interface MapGhosts {
  readonly code: string;
  /**
   * With settings, the ghosts show how pallets of that size would stand in
   * the empty place. Without, they stand on what is there now.
   */
  readonly settings?: PlaceSettings | undefined;
  readonly seats: readonly (Seat & { readonly heightMm: number | null })[];
}

export type MapPoint = readonly [x: number, y: number];

export interface WalkingRoute {
  /** Place codes in walking order. */
  readonly stops: readonly string[];
  /** Points in metres from the corner of the floor. */
  readonly legs: readonly {
    readonly floor: number;
    readonly points: readonly MapPoint[];
  }[];
  readonly metres: number;
}

export interface MapRoute extends WalkingRoute {
  /** Stops that are finished turn grey. */
  readonly done?: ReadonlySet<string> | undefined;
}

export interface MapMeasurement {
  /** Metres from the corner of the floor. */
  readonly points: readonly MapPoint[];
  readonly metres: number | null;
  readonly cursor: MapPoint | null;
}

export interface MapPick {
  /** Add it to the selection: a modifier key, or selecting several. */
  readonly additive: boolean;
  /** The pallet under the pointer, when one can be told apart. */
  readonly palletId?: string | undefined;
  /** Everything the click means. In 2D a rack bay stands for all its levels. */
  readonly codes: readonly string[];
}

export interface MapViewState {
  readonly view: MapView;
  /** The key of the floor, or null for all of them. */
  readonly floor: string | null;
}

export interface MapEvents {
  onPick?(code: string | null, pick: MapPick): void;
  /** A box was drawn around these places. */
  onSelectArea?(codes: readonly string[]): void;
  onHover?(code: string | null): void;
  /** A pallet of the selected place was picked up with the mouse. */
  onDragStart?(palletId: string, fromCode: string): void;
  onDragOver?(palletId: string, fromCode: string, toCode: string | null): void;
  /** Let go. Null: over no place, or stopped with Escape. */
  onDragPallet?(
    palletId: string,
    fromCode: string,
    toCode: string | null,
  ): void;
  /** The map itself changed its view or floor. */
  onView?(state: MapViewState): void;
  onMeasure?(measurement: MapMeasurement): void;
  /** The first picture is there, also after the graphics came back. */
  onReady?(): void;
  /** The graphics context was lost. */
  onLost?(): void;
}

export interface MapCardLine {
  readonly text: string;
  readonly strong?: boolean | undefined;
  readonly quiet?: boolean | undefined;
}

/** Every word on the map. The engine has no texts of its own. */
export interface MapLabels {
  /** Null: the area has no name worth drawing, such as a plain aisle. */
  area(area: LayoutArea): string | null;
  metres(value: number, digits: number): string;
  closed(name: string): string;
  /** How many more pallets fit, such as "+3". */
  room(count: number): string;
  /** The card next to the pointer. Several codes: the levels of one bay. */
  card(codes: readonly string[]): readonly MapCardLine[];
  /** Next to the pointer while a pallet is dragged. */
  drag(
    palletId: string,
    toCode: string | null,
  ): { readonly text: string; readonly refused: boolean };
}

/** What a person chose to see. */
export interface MapShow {
  readonly names: boolean;
  readonly sizes: boolean;
  readonly areas: boolean;
}

export type MapCanDrag = (palletId: string, code: string) => boolean;

export interface StorageMapOptions {
  /** A second canvas exactly on top of the first one, for the names. */
  readonly ink: HTMLCanvasElement;
  readonly labels: MapLabels;
  readonly events?: MapEvents | undefined;
  readonly view?: MapView | undefined;
  readonly floor?: string | null | undefined;
  readonly mode?: MapMode | undefined;
  readonly show?: MapShow | undefined;
  /** May this pallet be dragged to another place? Default: no pallet may. */
  readonly canDrag?: MapCanDrag | undefined;
  /** Paint without the graphics card. It is also used when there is none. */
  readonly software?: boolean | undefined;
}

export interface StorageMapHandle {
  setScene(scene: MapScene): void;
  /** Only what changed. The building itself stays as it is. */
  setLooks(changed: ReadonlyMap<string, MapPlaceLook>): void;
  setView(view: MapView): void;
  setFloor(floor: string | null): void;
  setMode(mode: MapMode): void;
  setFilter(filter: MapFilter | null): void;
  setLabels(labels: MapLabels): void;
  setShow(show: MapShow): void;
  setTool(tool: MapTool | null): void;
  /** One place gets a pin and a glass box; several stay lit. */
  select(codes: readonly string[]): void;
  /** Stays still when the place is already easy to see. */
  flyTo(codes: readonly string[]): void;
  /** Undoes `flyTo`, unless somebody moved the map by hand since. */
  rest(): void;
  fit(): void;
  zoomBy(factor: number): void;
  /** Without an angle: the next step, 45° in 3D and 90° in 2D. */
  rotateBy(degrees?: number): void;
  setRoute(route: MapRoute | null): void;
  setArrows(arrows: readonly MapArrow[]): void;
  setGhosts(ghosts: MapGhosts | null): void;
  /** Ticked pallets. */
  setPicked(palletIds: ReadonlySet<string>): void;
  /** Outlines one pallet, while a list points at it. */
  setHighlight(palletId: string | null): void;
  /** Turns the tape measure on or off. */
  setMeasure(on: boolean): void;
  resize(width: number, height: number): void;
  /** For tests and the bench page. */
  inspect(): MapInspection;
  dispose(): void;
}

export interface MapInspection {
  readonly software: boolean;
  readonly boxes: number;
  /** Milliseconds of script in one frame, as a moving average. */
  readonly frameMs: number;
  readonly quality: number;
  readonly view: MapViewState;
  /** Where the middle of a place is on the canvas. */
  at(code: string): MapPoint | null;
}
