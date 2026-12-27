import { deviceMemory } from "./deviceMemory";

/** The truck this device fills, and the building it stands at. */
export const loadMemory = deviceMemory("load", ["truckId", "buildingId"]);
export type LoadChoice = ReturnType<typeof loadMemory.read>;
