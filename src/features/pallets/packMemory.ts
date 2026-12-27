import { deviceMemory } from "./deviceMemory";

/** What this device packs: chosen once, and kept for the next pallet. */
export const packMemory = deviceMemory("pack", ["jobId", "buildingId"]);
export type PackChoice = ReturnType<typeof packMemory.read>;
