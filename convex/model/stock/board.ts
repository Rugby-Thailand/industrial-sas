/**
 * What the storage map knows about a building's stock, in the shape the
 * screens, the drawing and the server share. Lengths are integer millimetres.
 *
 * A place is one `locations` row: its id is printed in the label, so it never
 * changes while the layout around it does.
 */
import type { NextSign } from "./nextSigns";
import type { Load, PlaceUse } from "../storageMap/language";
import type { Outlined } from "../storageMap/shape";

/** One place, as the layout defines it. */
export interface BoardPlace extends Outlined {
  /** The `locations` id. */
  readonly id: string;
  readonly zoneId: string;
  /** The `storagePositions` id that carries goods here. */
  readonly positionId: string;
  readonly code: string;
  readonly group: string;
  readonly floor: number;
  /** Height of its floor or shelf board above the building floor. */
  readonly z: number;
  readonly h: number;
  /** Rack level from 1, or 0 on the floor. */
  readonly level: number;
  readonly bay: string;
  readonly rack?: boolean | undefined;
  readonly use?: PlaceUse | undefined;
  /** The pallet the plan expects here. */
  readonly load: Load;
  /** Upper case, or "" when nobody set it. */
  readonly condition: string;
}

/** What somebody set for one place. It wins over the plan. */
export interface PlaceSettings {
  readonly closed?: string | undefined;
  /** Pallet size with its load. */
  readonly pw?: number | undefined;
  readonly pd?: number | undefined;
  readonly ph?: number | undefined;
  /** Pallets on top of each other, or boards of a shelf. */
  readonly high?: number | undefined;
  /** Upper case; "" when goods of every condition may stand here. */
  readonly condition?: string | undefined;
  /** When it was last counted. */
  readonly countedAt?: number | undefined;
}

export interface BoardPallet {
  readonly id: string;
  readonly code: string;
  readonly productId: string;
  readonly lot: string;
  readonly pieces: number;
  /** Null until somebody measures it. */
  readonly w: number | null;
  readonly d: number | null;
  readonly h: number | null;
  /** When it came into stock. */
  readonly since: number;
  /** ISO day, when its lot has one. */
  readonly expires?: string | undefined;
  readonly hold?: string | undefined;
  /** The planned shipment it is booked for. */
  readonly shipmentId?: string | undefined;
  /** Fetched for a truck: it may stand in a waiting area. */
  readonly fetched?: true | undefined;
  /** Packed for a job: no pieces of others come to it. */
  readonly ofJob?: true | undefined;
  /** The machine it still goes to. `rules.nextSigns` says whether it counts. */
  readonly next?: NextSign | undefined;
  /** Changes with every write to the pallet. */
  readonly rev: number;
}

/** Where on a place: `c` counts the positions on the floor, `l` the levels. */
export interface Seat {
  readonly c: number;
  readonly l: number;
}

export type SeatState =
  /** Stands here. */
  | "stored"
  /** Kept free for a pallet that is not here yet. */
  | "reserved"
  /** The new place of a pallet that still stands somewhere else. */
  | "target";

export interface SeatedPallet extends Seat {
  readonly pallet: BoardPallet;
  readonly state: SeatState;
  /** A move of this pallet is planned, or somebody picked it up. */
  readonly move?: "planned" | "moving" | undefined;
}

export interface PlaceState {
  readonly place: BoardPlace;
  readonly settings: PlaceSettings;
  readonly seats: readonly SeatedPallet[];
  /** Somebody is counting it, so it must stay as it is. */
  readonly counting?: boolean | undefined;
}

/** The storage conditions of a place: what was set for it, else the plan's. */
export const conditionAt = (state: Pick<PlaceState, "place" | "settings">) =>
  state.settings.condition ?? state.place.condition;

/** What a rule needs to know about a product. */
export interface BoardProduct {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unit: string;
  /** Upper case, or "" when it may stand anywhere. */
  readonly condition: string;
  /** Pieces on a full pallet. */
  readonly perPallet?: number | undefined;
  /** Days it keeps. Absent: it has no best-before date. */
  readonly shelfLifeDays?: number | undefined;
  /** The usual pallet with its load. */
  readonly size?: readonly [w: number, d: number, h: number] | undefined;
  readonly supplier?: string | undefined;
  /** A draft, or archived: what is here can be handled, nothing new begins. */
  readonly inactive?: true | undefined;
}

/** "ANY" and a blank both mean that it does not matter. */
export function conditionKey(value: string | undefined) {
  const key = value?.trim().toUpperCase() ?? "";
  return key === "ANY" ? "" : key;
}
/**
 * Goods for an ordinary area may stand where nobody set a condition. Dry or
 * cool goods may too, but somebody has to look at the place first.
 */
export const needsCare = (condition: string) =>
  !["", "AMBIENT", "NORMAL"].includes(condition);
