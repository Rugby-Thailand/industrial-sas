"use client";

import { Boxes } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Disclosure } from "@/components/ui/Disclosure";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { fitOf, hasBoards, loadOf } from "../../../../convex/model/stock/fit";
import { useDesk } from "../desk/DeskContext";
import { Chip } from "../parts/Chips";
import { useWords } from "../parts/useWords";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { groupBy } from "../parts/groupBy";

/**
 * Every place has its own pallet size and stacking. An area opens the
 * settings of all its spots.
 */
export function AreaLimits() {
  const t = useTranslations("StockOffice.settings.areas");
  const { board } = useDesk();
  const go = useGo();
  const words = useWords();
  const rights = useRights();
  const { places } = board.stock;
  const areas = useMemo(
    () => [...groupBy(places, ({ place }) => `${place.floor}|${place.group}`)],
    [places],
  );
  /** Areas of the same name on several floors say which one they are. */
  const names = groupBy(areas, ([, states]) => states[0]!.place.group);
  const factsOf = (states: readonly PlaceState[]) => {
    const [first] = states;
    if (!first) return "";
    const sizes = new Map(
      states.map(({ place, settings }) => {
        const { w, d } = loadOf(place, settings);
        return [`${w}×${d}`, words.size(w, d)];
      }),
    );
    const heights = new Set(
      states.map(({ place, settings }) => fitOf(place, settings).up),
    );
    const [high = 1] = heights;
    const [size = ""] = sizes.values();
    return words.line(
      words.spots(states.length),
      states.every(({ place }) => place.rack)
        ? t("level")
        : heights.size > 1
          ? t("heights")
          : t(hasBoards(first.place) ? "boards" : "high", { count: high }),
      sizes.size === 1 ? size : t("sizes", { count: sizes.size }),
    );
  };
  return (
    <Disclosure
      level={3}
      icon={Boxes}
      label={t("title")}
      badge={words.number(areas.length)}
    >
      <ul className="flex flex-wrap gap-2">
        {areas.map(([key, states]) => {
          const { group = "", floor = 1 } = states[0]?.place ?? {};
          const name = group || t("other");
          return (
            <Chip
              key={key}
              name={
                (names.get(group)?.length ?? 0) > 1
                  ? t("onFloor", { name, floor })
                  : name
              }
              figure={states.length}
              said={factsOf(states)}
              {...(rights.places && {
                onOpen: () =>
                  go.withSpots(
                    { at: "limits" },
                    states.map(({ place }) => place.id),
                  ),
              })}
            />
          );
        })}
      </ul>
    </Disclosure>
  );
}
