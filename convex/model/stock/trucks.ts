/**
 * What a business chose about its trucks: whether the app asks in the evening
 * what left, whether late jobs have a row, and whether a truck can be taken
 * back. The server and the settings page both use it.
 */
export interface TruckRules {
  /** "Did these leave today?" */
  readonly evening: boolean;
  /** From this hour, in the business's own time zone. */
  readonly hour: number;
  readonly late: boolean;
  /** A truck can be taken back until the end of the day. */
  readonly undo: boolean;
}

export const TRUCK_HOURS = { min: 12, max: 23 } as const;

/**
 * Nothing else changes by itself. The question is on: it only shows where
 * pallets of due jobs are still here, so never without pallet jobs.
 */
export const DEFAULT_TRUCK_RULES: TruckRules = {
  evening: true,
  hour: 17,
  late: false,
  undo: true,
};

export type ChosenTrucks = Readonly<Partial<TruckRules>>;

export const truckRules = (
  row: { readonly trucks?: ChosenTrucks | undefined } | null,
): TruckRules => ({ ...DEFAULT_TRUCK_RULES, ...row?.trucks });

/** `HH:mm` of the business's clock: the question is asked from its hour on. */
export const isAsked = ({ evening, hour }: TruckRules, time: string) =>
  evening && Number(time.slice(0, 2)) >= hour;

/** How the book calls a leave that was told in the evening. */
export const TRUCK_TOLD_LATER = "flows.truckToldLater";
