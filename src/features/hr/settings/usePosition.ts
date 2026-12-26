"use client";

import { useState } from "react";

export type Fix =
  | { readonly kind: "IDLE" | "FINDING" | "DENIED" | "NOT_FOUND" }
  | {
      readonly kind: "FOUND";
      readonly text: string;
      /** How far off it may be, in metres. */
      readonly accuracy: number;
    };

/** Where this device is, asked once for each press. */
export function usePosition() {
  const [fix, setFix] = useState<Fix>({ kind: "IDLE" });
  return {
    fix,
    reset: () => setFix({ kind: "IDLE" }),
    find: () => {
      if (!("geolocation" in navigator)) {
        setFix({ kind: "NOT_FOUND" });
        return;
      }
      setFix({ kind: "FINDING" });
      navigator.geolocation.getCurrentPosition(
        ({ coords }) =>
          setFix({
            kind: "FOUND",
            text: `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`,
            accuracy: Math.ceil(coords.accuracy),
          }),
        (error) =>
          setFix({
            kind:
              error.code === error.PERMISSION_DENIED ? "DENIED" : "NOT_FOUND",
          }),
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
      );
    },
  };
}
