"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { StickerPallet } from "@/lib/convex/stockApi";
import { sharedCount } from "./SharedPallet";

/** What a count watches of a pallet. */
type Counted = Pick<StickerPallet, "rev" | "pieces" | "shares">;

/** All that somebody can count on it. Its `rev` also changes without that. */
const numbersOf = ({ pieces, shares }: Counted) =>
  [pieces, ...shares.map((share) => `${share.id}:${share.pieces}`)].join();

/**
 * Somebody counts a pallet that another phone can change meanwhile. While its
 * numbers stay the same, the newest `rev` is sent. When they change, the new
 * ones are shown, and whoever had typed something is told: see `news`.
 */
export function useRecount(
  live: Counted,
  {
    hold = false,
    onRestart,
  }: {
    /** The count is being saved: the change that comes is its own. */
    readonly hold?: boolean;
    /** A refusal that was shown no longer speaks of these numbers. */
    readonly onRestart?: () => void;
  } = {},
) {
  const [was, setWas] = useState(live);
  const [all, setAll] = useState<number | null>(live.pieces);
  const [parts, setParts] = useState<
    readonly { id: string; number: string; pieces: number | null }[]
  >(live.shares);
  const [news, setNews] = useState<number | null>(null);
  const [turn, setTurn] = useState(0);
  const [saved, setSaved] = useState(false);

  const same = numbersOf(live) === numbersOf(was);
  // How far each job can go is always the newest.
  const count = sharedCount(same ? live.shares : was.shares, parts, setParts);
  const changed = count.shared ? count.changed : all !== was.pieces;
  const take = () => {
    setWas(live);
    setAll(live.pieces);
    setParts(live.shares);
  };
  if (!same && !hold && !saved) {
    setNews(changed ? live.pieces : null);
    setTurn(turn + 1);
    take();
  }

  const told = useRef(turn);
  useEffect(() => {
    if (told.current === turn) return;
    told.current = turn;
    onRestart?.();
  });

  return {
    ...count,
    /** The count of a pallet of one job. */
    all,
    setAll,
    pieces: count.shared ? count.total : all,
    changed,
    /** What it had when the count started. */
    was: was.pieces,
    rev: same ? live.rev : was.rev,
    /** What somebody else counted, over what was typed here. */
    news,
    /** Back to what the pallet says. */
    reset: () => {
      take();
      setNews(null);
    },
    /** It is saved: what comes now is what was said here. */
    settle: () => setSaved(true),
  };
}

/**
 * A number somebody confirmed, to be sent along later. It counts only while the
 * pallet's numbers are those it was said about; after that it is `outdated`.
 */
export function useConfirmedCount(live: Counted | null) {
  const [said, setSaid] = useState<{ pieces: number; numbers?: string }>();
  // A saved count comes with its numbers once the pallet shows it.
  if (said && said.numbers === undefined && live?.pieces === said.pieces)
    setSaid({ pieces: said.pieces, numbers: numbersOf(live) });
  const holds =
    said !== undefined &&
    live !== null &&
    (said.numbers === undefined
      ? live.pieces === said.pieces
      : numbersOf(live) === said.numbers);
  return {
    counted: holds ? said.pieces : undefined,
    outdated: said !== undefined && !holds,
    confirm: (pieces: number) => setSaid({ pieces }),
  };
}

export function CountedElsewhere({
  pieces,
}: {
  readonly pieces: number | null;
}) {
  const t = useTranslations("PalletsFloor.shared");
  return (
    <p
      role="status"
      className="text-center text-sm font-medium text-warning empty:hidden"
    >
      {pieces === null ? null : t("recounted", { pieces })}
    </p>
  );
}
