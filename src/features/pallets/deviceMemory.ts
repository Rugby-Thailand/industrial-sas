import { preferences } from "@/lib/browser/storage";

type Texts<Name extends string> = Readonly<Record<Name, string | null>>;

/** A few choices a device keeps for one warehouse, so nobody makes them twice. */
export function deviceMemory<Name extends string>(
  part: string,
  names: readonly Name[],
) {
  const decode = (saved: unknown) => {
    const known = (saved ?? {}) as Readonly<Record<string, unknown>>;
    return Object.fromEntries(
      names.map((name) => {
        const value = known[name];
        return [name, typeof value === "string" ? value : null];
      }),
    ) as Texts<Name>;
  };
  const keyOf = (warehouseId: string) => `pallets:${part}:${warehouseId}`;
  const stampOf = (warehouseId: string) => `${keyOf(warehouseId)}:at`;
  const read = (warehouseId: string) =>
    preferences.read(keyOf(warehouseId), decode, decode(null));
  const buildingOf = (choice: Texts<Name>) =>
    (choice as Readonly<Record<string, string | null>>).buildingId ?? null;
  return {
    read,
    write: (
      warehouseId: string,
      choice: Texts<Name>,
      /** Somebody picked the building just now, maybe the same one again. */
      picked = false,
    ) => {
      // When a building was chosen, so the newest choice of a phone is known.
      const building = buildingOf(choice);
      if (building && (picked || building !== buildingOf(read(warehouseId))))
        preferences.write(stampOf(warehouseId), Date.now());
      return preferences.write(keyOf(warehouseId), choice);
    },
    /** The building chosen here and when; 0 for one from before it was kept. */
    building: (warehouseId: string) => ({
      id: buildingOf(read(warehouseId)),
      at: preferences.read(
        stampOf(warehouseId),
        (saved) => (typeof saved === "number" ? saved : 0),
        0,
      ),
    }),
  };
}
export type DeviceMemory<Name extends string> = ReturnType<
  typeof deviceMemory<Name>
>;
