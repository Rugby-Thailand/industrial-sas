import type { Bay } from "../../../convex/model/stock/prints";
import { deviceMemory } from "./deviceMemory";

/**
 * Which packing bay this device is at, and where its stickers print: "here" on
 * the device itself, or at another bay's station. Nothing chosen for the
 * second: at its own bay's station.
 */
export const bayMemory = deviceMemory("bay", ["bayId", "printAt"]);
export type BayChoice = ReturnType<typeof bayMemory.read>;

export const PRINT_HERE = "here";

/**
 * The bay whose station prints this device's stickers, or null: it prints them
 * itself. A computer that was set to print at once after Full is one that
 * prints itself, until somebody says otherwise.
 */
export function stationOf<Named extends Bay>(
  bays: readonly Named[],
  { bayId, printAt }: BayChoice,
  printsAtOnce: boolean,
): Named | null {
  const bay = (id: string | null) => bays.find((one) => one.id === id) ?? null;
  if (printAt === PRINT_HERE) return null;
  if (printAt) return bay(printAt);
  return printsAtOnce ? null : bay(bayId);
}
