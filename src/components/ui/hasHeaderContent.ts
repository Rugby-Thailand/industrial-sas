import type { ReactNode } from "react";

/** Ignore empty slots while preserving visible counts, including zero. */
export function hasHeaderContent(value: ReactNode): boolean {
  return typeof value === "string"
    ? value.trim().length > 0
    : value !== undefined && value !== null && typeof value !== "boolean";
}
