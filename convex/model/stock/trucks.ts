/**
 * What a business chose about its trucks: whether the app asks in the evening
 * what left, whether late jobs have a row, whether a truck can be taken back,
 * whether drivers use their own phone, which sizes it has, which companies
 * drive them, and whether the customer is asked. The server and the settings
 * page both use it.
 */
import type { Carrier } from "./carriers";

export interface TruckSize {
  readonly id: string;
  /** Missing for the sizes everybody has: they are named by their wheels. */
  readonly name?: string;
  /** So many pallets stand on its floor. */
  readonly pallets: number;
  /** What it may carry. Missing: nobody said, so no weight is compared. */
  readonly kg?: number;
}

export interface TruckRules {
  /** "Did these leave today?" */
  readonly evening: boolean;
  /** From this hour, in the business's own time zone. */
  readonly hour: number;
  readonly late: boolean;
  /** A truck can be taken back until the end of the day. */
  readonly undo: boolean;
  /** "Drivers use their own phone": a code at the door opens one truck. */
  readonly driver: boolean;
  /** The trucks a plan can choose from, the smallest first. */
  readonly sizes: readonly TruckSize[];
  /** The companies that drive them, see `carriers.ts`. */
  readonly carriers: readonly Carrier[];
  /** "Ask the customer in LINE" whether all of it arrived, see `question.ts`. */
  readonly ask: boolean;
  /** Since when they are asked. Nobody asks about a truck that left before. */
  readonly askSince?: number;
}

export const TRUCK_HOURS = { min: 12, max: 23 } as const;

/** The id of a size without a name is its number of wheels. */
export const DEFAULT_TRUCK_SIZES: readonly TruckSize[] = [
  { id: "4", pallets: 3, kg: 2_000 },
  { id: "6", pallets: 10, kg: 5_000 },
  { id: "10", pallets: 10, kg: 14_000 },
];
export const SIZE_LIMITS = {
  sizes: 10,
  name: 40,
  /** As many as one truck can hold in the app. */
  pallets: 50,
  kg: 100_000,
} as const;

export const sameSizes = (a: readonly TruckSize[], b: readonly TruckSize[]) => {
  const text = (sizes: readonly TruckSize[]) =>
    JSON.stringify(
      sizes.map(({ id, name = "", pallets, kg = 0 }) => [
        id,
        name,
        pallets,
        kg,
      ]),
    );
  return text(a) === text(b);
};

/** What is wrong with these sizes, as the code of a refusal. */
export function sizesProblem(sizes: readonly TruckSize[]) {
  if (!sizes.length || sizes.length > SIZE_LIMITS.sizes)
    return "TRUCK_SIZES_COUNT" as const;
  const known = new Set<string>();
  const names = new Set<string>();
  for (const { id, name, pallets, kg } of sizes) {
    if (!id || id.length > SIZE_LIMITS.name || known.has(id))
      return "TRUCK_SIZES_COUNT" as const;
    known.add(id);
    const usual = DEFAULT_TRUCK_SIZES.some((size) => size.id === id);
    if (name === undefined ? !usual : !name.trim())
      return "TRUCK_SIZE_NAME" as const;
    if (name !== undefined) {
      const key = name.trim().toLowerCase();
      if (key.length > SIZE_LIMITS.name || names.has(key))
        return "TRUCK_SIZE_NAME" as const;
      names.add(key);
    }
    if (
      !Number.isInteger(pallets) ||
      pallets < 1 ||
      pallets > SIZE_LIMITS.pallets
    )
      return "TRUCK_SIZE_PALLETS" as const;
    if (
      kg !== undefined &&
      !(Number.isInteger(kg) && kg >= 1 && kg <= SIZE_LIMITS.kg)
    )
      return "TRUCK_SIZE_WEIGHT" as const;
  }
  return null;
}

/**
 * Nothing else changes by itself, and no page opens without a login. The
 * question is on: it only shows where pallets of due jobs are still here, so
 * never without pallet jobs.
 */
export const DEFAULT_TRUCK_RULES: TruckRules = {
  evening: true,
  hour: 17,
  late: false,
  undo: true,
  driver: false,
  sizes: DEFAULT_TRUCK_SIZES,
  carriers: [],
  ask: false,
};

/** What somebody can choose. */
export type ChosenTrucks = Readonly<Partial<Omit<TruckRules, "askSince">>>;
/** What is kept of it: whether customers are asked is since when they are. */
type KeptTrucks = Readonly<Partial<Omit<TruckRules, "ask">>>;

export const truckRules = (
  row: { readonly trucks?: KeptTrucks | undefined } | null,
): TruckRules => ({
  ...DEFAULT_TRUCK_RULES,
  ...row?.trucks,
  ask: row?.trucks?.askSince !== undefined,
});

/** `HH:mm` of the business's clock: the question is asked from its hour on. */
export const isAsked = ({ evening, hour }: TruckRules, time: string) =>
  evening && Number(time.slice(0, 2)) >= hour;

/** How the book calls a truck that left from the loading page. */
export const TRUCK_LEFT = "flows.truckLeft";
/** How the book calls a leave that was told in the evening. */
export const TRUCK_TOLD_LATER = "flows.truckToldLater";
/** And one that its driver said on their own phone, and somebody here allowed. */
export const TRUCK_LEFT_BY_DRIVER = "flows.truckLeftByDriver";
/** Each of them can be taken back with "It has not left". */
export const TRUCK_LEAVES: readonly string[] = [
  TRUCK_LEFT,
  TRUCK_TOLD_LATER,
  TRUCK_LEFT_BY_DRIVER,
];
