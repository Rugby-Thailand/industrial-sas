"use client";

import { useMemo } from "react";
import { useMapLayer } from "../desk/DeskContext";

/** Marks one spot on the map while the page is open. */
export function useMarked(code: string | undefined) {
  useMapLayer(
    useMemo(() => (code === undefined ? null : { selected: [code] }), [code]),
  );
}
