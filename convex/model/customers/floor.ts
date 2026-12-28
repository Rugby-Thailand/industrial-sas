/**
 * What is done on the floor for one customer although the rules do not ask it
 * of everybody: read the sticker of every pallet at the truck, say what
 * arrived, and print the old paper sheet beside the sticker. A rule that is a
 * must for everybody already does it for this customer too.
 */
export const FLOOR_SWITCHES = ["scan", "arrive", "sheet"] as const;
export type FloorSwitch = (typeof FLOOR_SWITCHES)[number];
export type CustomerFloor = Readonly<
  Partial<Record<FloorSwitch, boolean | undefined>>
>;

/** Only what is on is kept. Nothing on: no field at all. */
export function floorKept(
  floor: CustomerFloor | undefined,
  change: CustomerFloor,
): Partial<Record<FloorSwitch, true>> | undefined {
  const all = { ...floor, ...change };
  const on = FLOOR_SWITCHES.filter((id) => all[id]);
  return on.length
    ? Object.fromEntries(on.map((id) => [id, true as const]))
    : undefined;
}
