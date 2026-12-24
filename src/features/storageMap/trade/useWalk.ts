"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef } from "react";
import type { StockLayout } from "@/lib/convex/stockApi";
import type { CompiledLayout } from "../../../../convex/model/storageMap/language";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import { useDesk } from "../desk/DeskContext";
import { planRoute } from "../engine";

interface Plan {
  /** The route keeps what it found out about a floor with this object. */
  readonly compiled: CompiledLayout;
  readonly turn: ReadonlyMap<string, number>;
}
const plans = new WeakMap<StockLayout, Plan>();
function planOf(layout: StockLayout): Plan {
  const known = plans.get(layout);
  if (known) return known;
  const plan = {
    compiled: { ...layout, measures: [], limits: [] },
    turn: new Map(layout.places.map(({ code }, i) => [code, i])),
  };
  plans.set(layout, plan);
  return plan;
}

export interface Stop<Item> {
  readonly code: string;
  /** Named only where a building has more than one floor. */
  readonly floor: string | null;
  readonly items: readonly Item[];
}

/**
 * The way past the places of these pallets, and what to fetch at each. Every
 * place is one stop. Pallets that stand nowhere come last, under "".
 */
export function useWalk<Item extends { readonly place: string }>(
  items: readonly Item[],
) {
  const t = useTranslations("StockMap");
  const locale = useLocale();
  const { layout } = useDesk().board;
  const key = [...new Set(items.map(({ place }) => place))].sort().join("\n");
  const route = useMemo(() => {
    const { compiled, turn } = planOf(layout);
    const codes = key
      .split("\n")
      .filter((code) => turn.has(code))
      .sort((a, b) => turn.get(a)! - turn.get(b)!);
    return planRoute(compiled, codes);
  }, [layout, key]);
  return useMemo(() => {
    const floors = new Map(layout.floors.map((floor) => [floor.n, floor]));
    const floorOf = new Map(
      layout.places.map(({ code, floor }) => [code, floor]),
    );
    const floorName = (code: string) => {
      const floor = floors.get(floorOf.get(code) ?? NaN);
      if (!floor || floors.size < 2) return null;
      return floor.name === undefined
        ? t("floorShort", { n: floor.n })
        : labelIn(floor.name, locale);
    };
    const known = new Set(route.stops);
    const stops: Stop<Item>[] = [...route.stops, ""].flatMap((code) => {
      const here = items.filter(({ place }) =>
        code === "" ? !known.has(place) : place === code,
      );
      return here.length ? [{ code, floor: floorName(code), items: here }] : [];
    });
    return {
      route,
      stops,
      floors: new Set(route.stops.map((code) => floorOf.get(code))).size,
    };
  }, [route, items, layout, locale, t]);
}
export type Walk<Item> = {
  readonly route: ReturnType<typeof planRoute>;
  readonly stops: readonly Stop<Item>[];
  readonly floors: number;
};

/**
 * Turns the map to these places when the page opens, and then leaves it.
 * Another `about` is another thing to look at.
 */
export function useShowOnce(codes: readonly string[], about = "") {
  const { show } = useDesk();
  const shown = useRef<string>(undefined);
  useEffect(() => {
    if (shown.current === about || codes.length === 0) return;
    shown.current = about;
    show(codes);
  }, [codes, about, show]);
}
