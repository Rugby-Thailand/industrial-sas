"use client";

import { useMemo, useState } from "react";
import type {
  PlaceSettings,
  PlaceState,
} from "../../../../convex/model/stock/board";
import type { StockRules } from "../../../../convex/model/stock/settings";
import { lookOf, type LookRules } from "../engine";
import type { MapMode, MapPlaceLook } from "../engine/types";
import type { Board } from "../data/useBoard";

const NONE: ReadonlySet<string> = new Set();

/**
 * How every place looks on the map. A place that did not change keeps its
 * look, because the map compares looks by reference.
 */
export function useLooks(
  board: Pick<Board, "stock" | "marks">,
  view: {
    readonly rules: StockRules;
    readonly mode: MapMode;
    readonly today: string;
    readonly now: number;
    /** Blind count: places whose pallets must not be seen, by code. */
    readonly hidden?: ReadonlySet<string> | undefined;
    /** Places drawn as if this was set for them, by code. */
    readonly draft?: ReadonlyMap<string, PlaceSettings> | undefined;
  },
): ReadonlyMap<string, MapPlaceLook> {
  const { mode, today, now, hidden = NONE, draft } = view;
  const { fullPercent, oldDays, expirySoonDays } = view.rules;
  const rules = useMemo<LookRules>(
    () => ({
      mode,
      now,
      today,
      fullPercent,
      oldDays,
      soonDays: expirySoonDays,
    }),
    [mode, now, today, fullPercent, oldDays, expirySoonDays],
  );
  const problems = useMemo(
    () => new Set<string>(board.marks.problems.map((p) => p.placeId ?? "")),
    [board.marks.problems],
  );
  const [cache] = useState(
    () =>
      new WeakMap<
        PlaceState,
        {
          readonly rules: LookRules;
          readonly issue: boolean;
          readonly hidden: boolean;
          readonly look: MapPlaceLook;
        }
      >(),
  );
  return useMemo(() => {
    const looks = new Map<string, MapPlaceLook>();
    for (const state of board.stock.places) {
      const { id, code } = state.place;
      const issue = problems.has(id);
      const covered = hidden.has(code);
      const settings = draft?.get(code);
      if (settings) {
        looks.set(
          code,
          lookOf({ ...state, settings }, rules, { issue, hidden: covered }),
        );
        continue;
      }
      let known = cache.get(state);
      if (
        known?.rules !== rules ||
        known.issue !== issue ||
        known.hidden !== covered
      ) {
        known = {
          rules,
          issue,
          hidden: covered,
          look: lookOf(state, rules, { issue, hidden: covered }),
        };
        cache.set(state, known);
      }
      looks.set(code, known.look);
    }
    return looks;
  }, [board.stock.places, rules, problems, hidden, draft, cache]);
}
