"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useStockTexts } from "@/features/storageKit";
import type { StorePage } from "@/lib/convex/stockApi";
import type { useStoreSuggestion } from "./useStoreSuggestion";

type Spot = { readonly id: string; readonly code: string };
/** Away this long, the phone asks for the spot again. */
const AWAY_MS = 60_000;

/**
 * The spot on the screen of the storing page: which one it is, why it would
 * not do, and what comes instead. It is in the address, so it does not change
 * under somebody who is walking to it.
 */
export function useStoreSpot({
  page,
  stale,
  suggestion,
  spot,
  onSpot,
  onAnother,
  paused,
}: {
  readonly page: StorePage;
  /** An older answer is never acted on. */
  readonly stale: boolean;
  readonly suggestion: ReturnType<typeof useStoreSuggestion>;
  /** From the address. */
  readonly spot: string | null;
  readonly onSpot: (id: string) => void;
  /** Somebody wants another one than the last. */
  readonly onAnother: () => void;
  /** Something is asked first that decides which spot is the best. */
  readonly paused: boolean;
}) {
  const t = useTranslations("PalletsFloor.store");
  const { errorText } = useStockTexts();
  const { pallet, rules } = page;
  const waits = pallet?.state === "waits";
  const kept = pallet?.state === "kept";
  const storing = rules.store !== "off";
  /** Spots somebody passed over. */
  const [passed, setPassed] = useState<readonly string[]>([]);
  /** A spot that somebody else was faster at, or that closed. */
  const [gone, setGone] = useState<{ spot: string; say: string }>();
  /** The spot on the screen is the only one there is. */
  const [only, setOnly] = useState<string>();
  /** The spot that was asked for, when it is of another building. */
  const [elsewhere, setElsewhere] = useState<string>();

  const named = page.spot ?? null;
  // A tap on another spot of the row counts at once. What the server says about
  // it comes later.
  const tapped = stale
    ? page.row?.spots.find(({ id }) => id === spot)
    : undefined;
  const shown: Spot | null = kept
    ? (pallet.place ?? null)
    : waits && named?.id === spot
      ? named
      : // Still on the way: what was asked for, or what was on the screen.
        stale
        ? named && (tapped ?? named)
        : null;
  /** What the server says about the spot on the screen. */
  const told = waits && shown && named?.id === shown.id ? named : null;
  const refusal = told?.refused ?? null;
  const blocked = Boolean(refusal);
  const why = (at: Spot, { code, values }: NonNullable<typeof refusal>) =>
    code === "PLACE_FULL"
      ? t("fullNow", { spot: at.code })
      : errorText(code, values);

  /** Puts the best spot on the screen. Without one, the last stays. */
  const offer = (skip: readonly string[], not?: string) =>
    suggestion
      .ask({
        ...(skip.length ? { skip: [...skip] } : {}),
        ...(not === undefined ? {} : { not }),
      })
      .then((found) => {
        if (!found) return;
        if (found.spot) onSpot(found.spot.id);
        else setOnly(not);
      });
  /** Somebody chose this one: nothing said about the last one holds. */
  const choose = (id: string) => {
    setGone(undefined);
    setElsewhere(undefined);
    onAnother();
    onSpot(id);
  };
  const skipFrom = (id: string) => {
    const all = [...passed, id];
    setPassed(all);
    setGone(undefined);
    onAnother();
    void offer(all, id);
  };

  if (!stale && waits && page.elsewhere && spot && elsewhere !== spot)
    setElsewhere(spot);
  // One that filled up, or closed, is said so, once.
  const closed =
    !stale && waits && storing && !page.elsewhere && named?.id === spot
      ? (named?.refused ?? undefined)
      : undefined;
  const [seen, setSeen] = useState<string>();
  const closedSpot = closed ? named!.id : undefined;
  if (seen !== closedSpot) {
    setSeen(closedSpot);
    if (closed)
      setGone({
        spot: named!.id,
        say:
          closed.code === "PLACE_FULL"
            ? t("takenNow", { spot: named!.code })
            : why(named!, closed),
      });
  }

  // A spot is asked for when none is named, when the named one cannot take the
  // pallet, or is not in this building. The one on the screen is in the
  // address, so it does not change under somebody who is walking to it.
  const wanting = useRef<string>(undefined);
  useEffect(() => {
    if (paused) wanting.current = undefined;
    if (stale || !waits || !storing || paused) return;
    if (spot === null) {
      if (wanting.current === "") return;
      wanting.current = "";
      void offer(passed);
    } else if (page.elsewhere) {
      if (wanting.current === spot) return;
      wanting.current = spot;
      void offer(passed);
    } else if (named?.id === spot && named.refused) {
      if (wanting.current === spot || page.pallet === null) return;
      wanting.current = spot;
      // The one that was already known to come next, else asked for now.
      const ready = [suggestion.found?.spot, suggestion.found?.next].find(
        (one) => one && one.id !== spot && !passed.includes(one.id),
      );
      if (ready && spot === suggestion.found?.spot?.id) onSpot(ready.id);
      else void offer(passed, spot);
    } else wanting.current = undefined;
  });

  // Where the rows are and the way there, for a spot that nobody suggested.
  const floorId = page.row?.floorId;
  const plan = floorId === undefined ? undefined : suggestion.plans[floorId];
  const planned = useRef<string>(undefined);
  const at = (waits && page.spot) || pallet?.place;
  const known = plan && at && suggestion.ways.has(at.code);
  useEffect(() => {
    // The ranking brings the plan with it, so it is waited for.
    if (stale || !floorId || !at || known || planned.current === at.id) return;
    planned.current = at.id;
    suggestion.planFor(at.id);
  });

  // Back after a while: what was best may be taken, and a full hall emptied.
  const back = useRef<() => void>(undefined);
  useEffect(() => {
    back.current = () => {
      if (!waits || !storing) return;
      setOnly(undefined);
      if (!shown || blocked) void offer(passed, spot ?? undefined);
      else void suggestion.ask({ not: shown.id, skip: [...passed] });
    };
  });
  useEffect(() => {
    let left: number | undefined;
    const seen = () => {
      if (document.visibilityState === "hidden") left = Date.now();
      else if (left !== undefined && Date.now() - left > AWAY_MS) {
        left = undefined;
        back.current?.();
      }
    };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);

  // No spot can be offered: why, and the label of one is the way on.
  const none =
    refusal?.code === "PALLET_NOT_MEASURED"
      ? "NOT_MEASURED"
      : waits && !shown && spot === null
        ? (suggestion.found?.none ?? null)
        : null;
  const stuck = blocked && only === shown?.id;

  return {
    /** The spot to go to, or where the pallet has its place. */
    shown,
    /** Why it cannot take the pallet now, and whether that is so. */
    refusal,
    blocked,
    /** So many that leave sooner would stand behind it. */
    blocks: told?.blocks ?? 0,
    /** What is to be said about it, or about the one before. */
    notice:
      stuck && shown && refusal
        ? suggestion.found?.none === "BLOCKS"
          ? t("allBlock")
          : `${why(shown, refusal)} ${t("noOther")}`
        : blocked && shown && refusal && gone?.spot === shown.id
          ? why(shown, refusal)
          : gone && gone.spot !== shown?.id
            ? gone.say
            : only !== undefined && only === shown?.id
              ? t("noOther")
              : null,
    /** Why no spot can be offered. */
    none,
    /** It is full, and there is no other. */
    stuck,
    /** The spot that was asked for is in another building. */
    elsewhere: Boolean(elsewhere || page.elsewhere),
    /** Where the rows of its floor are. */
    plan,
    choose,
    skipFrom,
    askAgain: () => void offer(passed),
    /** The pallet is another size now: what was said about spots is over. */
    forget: () => {
      setPassed([]);
      setGone(undefined);
      setOnly(undefined);
    },
  };
}
