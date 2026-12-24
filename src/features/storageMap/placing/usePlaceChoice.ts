"use client";

import { useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";
import type {
  BoardPallet,
  PlaceState,
} from "../../../../convex/model/stock/board";
import { freeSeats } from "../../../../convex/model/stock/fit";
import type { Suggestion } from "../../../../convex/model/stock/suggest";
import type { Board } from "../data/useBoard";
import { useStockTexts } from "../data/useStockTexts";
import { useMapLayer } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { hitOf } from "../desk/search";
import type { ScanAnswer } from "../parts/ScanField";
import { countNoRoom, rankPlaces, refusalError } from "./plan";

const BEST = 4;
const NONE: ReadonlySet<string> = new Set();
/** A printed label says that it is one; anything else was typed. */
const PRINTED = /^ISAS:LOCATION:1:/i;

export type Scanned = "SCAN" | "MANUAL";

interface Aim {
  readonly placeId: string | null;
  /** Somebody chose it, so other pallets do not change it. */
  readonly byHand: boolean;
  /** How its label was read; null until it is. */
  readonly scanned: Scanned | null;
  /** Why the spot somebody wanted, or that was chosen before, is not it. */
  readonly problem: string | null;
  /** The pallets it was chosen for. */
  readonly pallets: string;
}

const byHandTo = (
  placeId: string,
  scanned: Scanned | null,
  pallets: string,
): Aim => ({ placeId, byHand: true, scanned, problem: null, pallets });

export interface PlaceOption {
  readonly state: PlaceState;
  readonly free: number;
  readonly why: Suggestion["why"];
  readonly suggested: boolean;
  /** The pallets need a condition and nobody set one here. */
  readonly conditionUnset: boolean;
}

export const conditionReader =
  (products: Board["products"]) => (productId: string) =>
    products.get(productId)?.condition ?? "";

/**
 * The spot for a few pallets: the best one until somebody chooses another, on
 * the map, by its label or from the list. The chosen spot stays while it has
 * room, whatever happens to the others meanwhile.
 */
export function usePlaceChoice({
  board,
  pallets,
  start,
  taken = NONE,
}: {
  readonly board: Board;
  /** In the order they are put down: the first goes to the bottom. */
  readonly pallets: readonly BoardPallet[];
  /** The spot to begin with, by id. */
  readonly start?: string | undefined;
  /** Spots that other pallets of the same task go to. */
  readonly taken?: ReadonlySet<string>;
}) {
  const t = useTranslations("StockPlacing.choice");
  const { errorText } = useStockTexts();
  const { stock, products, rules } = board;
  const conditionOf = useMemo(() => conditionReader(products), [products]);
  const { rooms, ranked } = useMemo(
    () => rankPlaces(stock.places, pallets, conditionOf, rules.suggest, taken),
    [stock.places, pallets, conditionOf, rules.suggest, taken],
  );

  const freeAt = useCallback((id: string) => rooms.get(id)?.free ?? 0, [rooms]);
  /** Why the pallets cannot go there; null when they can. */
  const whyNot = useCallback(
    (state: PlaceState) => {
      const { id, code } = state.place;
      if (taken.has(id)) return t("taken", { spot: code });
      const refusal = rooms.get(id)?.refusal;
      if (!refusal) return null;
      const kept = state.seats.some(
        (seat) =>
          seat.state !== "stored" &&
          pallets.some((pallet) => pallet.id === seat.pallet.id),
      );
      if (refusal.code === "ALREADY_HERE" && kept)
        return t("kept", { spot: code });
      const { code: error, values } = refusalError(refusal, code);
      return errorText(error, values);
    },
    [rooms, taken, pallets, t, errorText],
  );

  const key = pallets.map((pallet) => pallet.id).join();
  const best = ranked[0]?.state.place.id ?? null;
  const toBest = (problem: string | null): Aim => ({
    placeId: best,
    byHand: false,
    scanned: null,
    problem,
    pallets: key,
  });
  const [aim, setAim] = useState<Aim>(() => {
    const wanted = start === undefined ? undefined : stock.byId.get(start);
    if (!wanted) return toBest(null);
    return freeAt(wanted.place.id)
      ? byHandTo(wanted.place.id, null, key)
      : toBest(whyNot(wanted));
  });
  const before = aim.placeId === null ? undefined : stock.byId.get(aim.placeId);
  const others = aim.pallets !== key;
  if (aim.placeId === null ? best !== null : !freeAt(aim.placeId))
    setAim(
      toBest(others && !aim.byHand ? null : before ? whyNot(before) : null),
    );
  else if (others) setAim(aim.byHand ? { ...aim, pallets: key } : toBest(null));

  const state = before && freeAt(before.place.id) ? before : null;
  const optionOf = (item: Suggestion, i: number): PlaceOption => ({
    state: item.state,
    free: item.free,
    why: item.why,
    suggested: i === 0,
    conditionUnset: item.conditionUnset,
  });
  const options = ranked.slice(0, BEST).map(optionOf);
  const at = ranked.findIndex((item) => item.state === state);
  const chosen = at < 0 ? null : optionOf(ranked[at]!, at);
  const fits = Math.min(chosen?.free ?? 0, pallets.length);

  /** Takes a spot, or says why it cannot be this one. */
  const choose = useCallback(
    (wanted: PlaceState, scanned: Scanned | null = null): ScanAnswer => {
      const refused = whyNot(wanted);
      if (refused !== null) return { text: refused, refused: true };
      const { id, code } = wanted.place;
      setAim(byHandTo(id, scanned, key));
      return { text: t("read", { spot: code }) };
    },
    [whyNot, key, t],
  );
  const read = useCallback(
    (raw: string): ScanAnswer => {
      const hit = hitOf(stock, raw);
      if (hit?.kind === "place")
        return choose(hit.state, PRINTED.test(raw.trim()) ? "SCAN" : "MANUAL");
      return {
        text: hit ? t("isPallet") : t("unknown", { code: raw.trim() }),
        refused: true,
      };
    },
    [stock, choose, t],
  );
  /** Shows a refusal in the page, for a click or a scan outside the field. */
  const tellWhy = useCallback(({ text, refused }: ScanAnswer) => {
    if (refused) setAim((now) => ({ ...now, problem: text }));
  }, []);

  const open = ranked.length;
  return {
    options,
    chosen,
    /** How many of the pallets go there. */
    fits,
    /** How many spots have room. */
    open,
    noRoom: open ? [] : countNoRoom(rooms.values()),
    scanned: chosen ? aim.scanned : null,
    problem: aim.problem,
    freeAt,
    choose,
    read,
    tellWhy,
    /** Forgets the spot, for the pallets that come next. */
    reset: () => setAim(toBest(null)),
  };
}
export type PlaceChoiceState = ReturnType<typeof usePlaceChoice>;

/** Lights the spots with room and shows the pallets on the chosen one. */
export function useChoiceLayer(
  choice: PlaceChoiceState,
  board: Board,
  pallets: readonly BoardPallet[],
) {
  const t = useTranslations("StockPlacing.choice");
  const { stock } = board;
  const { chosen, fits, freeAt, choose, read, tellWhy } = choice;
  const target = chosen?.state ?? null;
  const drawn = useMemo((): MapLayer => {
    const going = pallets.slice(0, fits);
    const code = target?.place.code;
    const from = new Set(
      going.flatMap(({ id }) => {
        const placed = stock.pallets.get(id);
        return placed?.seat.state === "stored" ? [placed.at.place.code] : [];
      }),
    );
    return {
      legend: t("legend"),
      selected: code === undefined ? [] : [code],
      ghosts: target && {
        code: target.place.code,
        seats: freeSeats(target)
          .slice(0, going.length)
          .map((seat, i) => ({ ...seat, heightMm: going[i]?.h ?? null })),
      },
      arrows:
        code === undefined
          ? []
          : [...from].map((start) => ({
              from: start,
              to: code,
              kind: "planning" as const,
            })),
    };
  }, [t, stock, pallets, target, fits]);
  const filter = useMemo(() => {
    const room = new Map<string, number>();
    for (const { place } of stock.places) {
      const free = freeAt(place.id);
      if (free) room.set(place.code, free);
    }
    return { room };
  }, [stock, freeAt]);
  const layer = useMemo(
    (): MapLayer => ({
      ...drawn,
      filter,
      onPick(code, { codes }) {
        const states = (code === null ? [] : [code, ...codes]).flatMap(
          (one) => stock.byCode.get(one) ?? [],
        );
        // In 2D a click is for a whole bay: take a level that has room.
        const state =
          states.find(({ place }) => freeAt(place.id) > 0) ?? states[0];
        if (state) tellWhy(choose(state));
        return true;
      },
      onSelectArea: () => true,
      onCode(raw) {
        tellWhy(read(raw));
        return true;
      },
      canDrag: () => false,
    }),
    [drawn, filter, stock, freeAt, choose, read, tellWhy],
  );
  useMapLayer(layer);
}
