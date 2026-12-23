"use client";

export {
  metres,
  millimetres,
  squareMetres,
} from "@/lib/storageLayouts/storageKit";

/** Client-only identity for a newly drafted reserved block, not a command key. */
export const localEntityId = () => crypto.randomUUID();
