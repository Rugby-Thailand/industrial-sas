"use client";

import { useTranslations } from "next-intl";
import { Segmented } from "@/components/ui/Segmented";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { useDesk } from "../desk/DeskContext";

/** The other levels of the same rack bay, one press away. */
export function Levels({ state }: { readonly state: PlaceState }) {
  const t = useTranslations("StockWork.spot");
  const { board, open, setPicked } = useDesk();
  const { bay, level, id } = state.place;
  if (level === 0 || bay === "") return null;
  const levels = board.stock.places
    .filter(({ place }) => place.bay === bay && place.level > 0)
    .sort((a, b) => a.place.level - b.place.level);
  if (levels.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span aria-hidden="true" className="text-sm text-muted">
        {t("level")}
      </span>
      <Segmented
        label={t("level")}
        value={id}
        options={levels.map(({ place }) => ({
          value: place.id,
          label: place.level,
        }))}
        onValueChange={(next) => {
          open(
            { at: "spot", id: next },
            { replace: true, first: () => setPicked(new Set()) },
          );
        }}
      />
    </div>
  );
}
