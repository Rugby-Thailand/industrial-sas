"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import type { PalletGroup } from "./waiting";

/** Which list is lit on the map now, by its name. One at a time. */
export interface Lit {
  readonly key: string | null;
  readonly set: (key: string | null) => void;
}
export function useLit(): Lit {
  const [key, set] = useState<string | null>(null);
  return { key, set };
}

/**
 * Lights the spots of a list, and says in the legend what is lit. Give it the
 * same arrays while nothing changed: a new one draws the map again.
 */
export function ShowOnMap({
  name,
  lit,
  legend,
  groups,
  placeIds,
}: {
  readonly name: string;
  readonly lit: Lit;
  readonly legend: string;
  /** Only these pallets keep their colour. */
  readonly groups?: readonly PalletGroup[];
  readonly placeIds?: readonly string[];
}) {
  const t = useTranslations("StockWork");
  const { board, show } = useDesk();
  const { pallets, byId } = board.stock;
  const on = lit.key === name;
  const { places, ids } = useMemo(() => {
    const ids = new Set(
      groups?.flatMap((group) => group.pallets.map((p) => p.id)),
    );
    const places = new Set<string>();
    for (const id of ids) {
      const code = pallets.get(id)?.at.place.code;
      if (code !== undefined) places.add(code);
    }
    for (const id of placeIds ?? []) {
      const code = byId.get(id)?.place.code;
      if (code !== undefined) places.add(code);
    }
    return { places, ids };
  }, [groups, placeIds, pallets, byId]);
  useMapLayer(
    useMemo(
      () =>
        on
          ? {
              filter: { places, ...(ids.size ? { pallets: ids } : {}) },
              legend,
            }
          : null,
      [on, places, ids, legend],
    ),
  );
  if (places.size === 0) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-pressed={on}
      onClick={() => {
        lit.set(on ? null : name);
        if (!on) show([...places]);
      }}
    >
      {on ? t("showAll") : t("showOnMap")}
    </Button>
  );
}
