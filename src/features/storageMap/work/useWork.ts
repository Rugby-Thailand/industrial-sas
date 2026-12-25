"use client";

import { useMemo } from "react";
import type { Board } from "../data/useBoard";
import { useDesk } from "../desk/DeskContext";
import { useDayOf } from "../parts/useDayOf";
import { boardWork, type BoardWork } from "./waiting";

type About = Parameters<typeof boardWork>[1];
/** The number on the tab and the page below it are about the same board. */
const last = new WeakMap<Board, { about: About; work: BoardWork }>();

function workOf(board: Board, about: About) {
  const known = last.get(board);
  if (
    known?.about.today === about.today &&
    known.about.now === about.now &&
    known.about.dayOf === about.dayOf
  )
    return known.work;
  const work = boardWork(board, about);
  last.set(board, { about, work });
  return work;
}

export function useWork() {
  const { board, today, now } = useDesk();
  const dayOf = useDayOf();
  return useMemo(
    () => workOf(board, { today, now, dayOf }),
    [board, today, now, dayOf],
  );
}
