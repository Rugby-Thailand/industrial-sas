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
  return {
    read: (warehouseId: string) =>
      preferences.read(keyOf(warehouseId), decode, decode(null)),
    write: (warehouseId: string, choice: Texts<Name>) =>
      preferences.write(keyOf(warehouseId), choice),
  };
}
export type DeviceMemory<Name extends string> = ReturnType<
  typeof deviceMemory<Name>
>;
