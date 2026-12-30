import type { LoadCustomer } from "@/lib/convex/stockApi";
import type { TruckDrawing } from "./TruckPicture";

/** Who stands where on a truck, the first at the cab. Null: it was taken off. */
export type Places = readonly (string | null)[];

/**
 * A pallet keeps its place while others come and go, as on the real truck.
 * The next one goes where one was taken off, or else at the end.
 */
export function placesOf(before: Places, on: readonly string[]): Places {
  const stands = new Set(on);
  const places = before.map((id) =>
    id !== null && stands.has(id) ? id : null,
  );
  const known = new Set(places);
  for (const id of on) {
    if (known.has(id)) continue;
    const gap = places.indexOf(null);
    if (gap < 0) places.push(id);
    else places[gap] = id;
  }
  while (places.at(-1) === null) places.pop();
  return places.length === before.length &&
    places.every((id, i) => id === before[i])
    ? before
    : places;
}

/** Trucks of so many pallets. It is only drawn anew when it is full. */
const SIZES = [8, 14] as const;

/** A truck without a plan: every pallet stands where it was put. */
export function drawLoose(
  places: Places,
  rows: readonly LoadCustomer[],
): TruckDrawing {
  const colours = new Map<string, number | null>(
    rows.flatMap(({ customer, pallets }) =>
      pallets.map(({ id }) => [id, customer?.colour ?? null] as const),
    ),
  );
  return {
    pallets: SIZES.find((size) => size >= places.length) ?? places.length,
    numbered: false,
    // The last stop stands at the cab.
    stops: places
      .map((id) => ({
        customer: { colour: colours.get(id ?? "") ?? null },
        pallets: 1,
        ...(id === null ? { on: 0 } : { on: 1, ids: [id] }),
      }))
      .reverse(),
  };
}
