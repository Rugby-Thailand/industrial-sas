/**
 * How a warehouse works with its stock. A warehouse without saved settings
 * uses the defaults. "Full" and "old" are the inventory dashboard's
 * (`model/dashboard/settings.ts`): both screens warn about the same things.
 * There is no pallet size or stacking here: each place has its own.
 */
import type { FloorLanguage } from "./languages";
import type { Flow } from "./flow";
import type { ChosenSigns, NextSign } from "./nextSigns";

export interface StockSettingsValues {
  /** Which place to suggest first: with the same product, part full, empty. */
  readonly suggest: "SAME" | "FILL" | "EMPTY";
  /**
   * The old switch "Scan to finish". Only `flowRules` still reads it: it
   * speaks for the steps that nobody has chosen on the Steps page.
   */
  readonly scanLabels: boolean;
  /** A place is due for a count this many days after the last one. */
  readonly countEveryDays: number;
  readonly expirySoonDays: number;
  /** A shipment with less stock than asked: keep what is short, or refuse. */
  readonly shortShipments: "KEEP" | "BLOCK";
  /** Whoever counted cannot approve the count. */
  readonly secondApprover: boolean;
  /** Counters do not see the number in the system. */
  readonly blindCounts: boolean;
  /** This much more than ordered may be taken in. */
  readonly overReceivePercent: number;
}

export const DEFAULT_STOCK_SETTINGS: StockSettingsValues = {
  suggest: "SAME",
  scanLabels: false,
  countEveryDays: 30,
  expirySoonDays: 30,
  shortShipments: "KEEP",
  secondApprover: true,
  blindCounts: true,
  overReceivePercent: 0,
};

export const STOCK_SETTING_FIELDS = Object.keys(
  DEFAULT_STOCK_SETTINGS,
) as (keyof StockSettingsValues)[];

export const STOCK_SETTING_LIMITS = {
  countEveryDays: { min: 1, max: 365 },
  expirySoonDays: { min: 1, max: 365 },
  overReceivePercent: { min: 0, max: 100 },
} as const;

/** What every rule of the map needs: the stock's settings and the shared two. */
export interface StockRules extends StockSettingsValues {
  /** The steps of the floor, with the defaults filled in. */
  readonly flow: Flow;
  readonly signs: ChosenSigns;
  /** The machine signs in use; none while the rule `next` is off. */
  readonly nextSigns: readonly NextSign[];
  /** Languages of the floor pages beside Thai and English. */
  readonly floorLanguages: readonly FloorLanguage[];
  /** New paper sheets can be scanned. */
  readonly sheets: boolean;
  /** So many pallets the waiting area takes, where fetching is on. */
  readonly waitPlaces: number;
  readonly fullPercent: number;
  readonly oldDays: number;
}
