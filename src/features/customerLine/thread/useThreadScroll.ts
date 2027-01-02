"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { ChatMessage } from "../lineApi";
import { newestOf } from "./messageRows";

/** This close to the end still counts as reading the newest. */
const END_PX = 48;
/** This far from the top the older messages are asked for. */
const TOP_PX = 600;
/** A message has to be there this long before anybody can have read it. */
const READ_MS = 1_000;

interface Anchor {
  readonly id: string;
  readonly top: number;
}

/**
 * The rows to hold on to: those in view that stay, or else the next one that
 * does, or the last one before, as what the app wrote can fill a phone.
 */
function anchorsIn(box: HTMLElement): readonly Anchor[] {
  const rows = [...box.querySelectorAll<HTMLElement>("[data-row]")];
  const top = box.scrollTop;
  // The rows are in order, so the first one in view is found by halving.
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    const row = rows[middle]!;
    if (row.offsetTop + row.offsetHeight > top) high = middle;
    else low = middle + 1;
  }
  const stays = (row: HTMLElement) => row.dataset.moves === undefined;
  const held: HTMLElement[] = [];
  for (const row of rows.slice(low).filter(stays)) {
    if (held.length && row.offsetTop >= top + box.clientHeight) break;
    held.push(row);
  }
  const before = rows.slice(0, low).filter(stays).at(-1) ?? rows[low];
  if (!held.length && before) held.push(before);
  return held.map((row) => ({
    id: row.dataset.row!,
    top: row.offsetTop - top,
  }));
}

/**
 * Opens at the newest message and stays there while new ones come. Somebody
 * who reads further up stays where they are, whatever is added above or below
 * and whatever grows, such as the answer box or the phone's keyboard.
 */
export function useThreadScroll({
  rows,
  onNearTop,
}: {
  readonly rows: readonly Pick<ChatMessage, "_id" | "from">[];
  readonly onNearTop: () => void;
}) {
  const newestId = newestOf(rows)?._id;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  /**
   * The messages in view that stay where they are, and how far below the top
   * edge each of them is. The others are for when the first one is deleted.
   */
  const anchors = useRef<readonly Anchor[]>([]);
  const [away, setAway] = useState(false);
  const nearTop = useRef(onNearTop);
  useLayoutEffect(() => {
    nearTop.current = onNearTop;
  });

  const hold = useCallback(() => {
    const box = scroller.current;
    if (!box) return;
    if (atEnd.current) box.scrollTop = box.scrollHeight;
    else {
      for (const { id, top } of anchors.current) {
        const row = box.querySelector<HTMLElement>(
          `[data-row=${JSON.stringify(id)}]`,
        );
        if (!row) continue;
        box.scrollTop = row.offsetTop - top;
        break;
      }
      // What came between them, or went, moved the others.
      anchors.current = anchorsIn(box);
    }
    if (box.scrollTop < TOP_PX) nearTop.current();
  }, []);

  const onScroll = useCallback(() => {
    const box = scroller.current;
    if (!box) return;
    const end = box.scrollHeight - box.clientHeight - box.scrollTop <= END_PX;
    atEnd.current = end;
    setAway(!end);
    anchors.current = anchorsIn(box);
    if (box.scrollTop < TOP_PX) nearTop.current();
  }, []);

  // Before the change is painted; what grows later comes by the observer.
  useLayoutEffect(hold, [hold, rows]);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(hold);
    for (const element of [scroller.current, content.current])
      if (element) observer.observe(element);
    return () => observer.disconnect();
  }, [hold]);

  const toEnd = useCallback(() => {
    atEnd.current = true;
    setAway(false);
    hold();
  }, [hold]);

  /** The last message that somebody had the time to see. */
  const seen = useRef<string>(undefined);
  useEffect(() => {
    if (away || newestId === undefined) return;
    if (seen.current === undefined) {
      seen.current = newestId;
      return;
    }
    const timer = setTimeout(() => {
      seen.current = newestId;
    }, READ_MS);
    return () => clearTimeout(timer);
  }, [newestId, away]);

  /** Shows the newest one and counts it as read, such as a colleague's answer. */
  const [shown, setShown] = useState(0);
  const showNewest = useCallback(() => {
    toEnd();
    setShown((count) => count + 1);
  }, [toEnd]);
  const newest = useRef(newestId);
  useLayoutEffect(() => {
    newest.current = newestId;
  });
  useEffect(() => {
    if (shown > 0) seen.current = newest.current;
  }, [shown]);

  return { scroller, content, away, onScroll, toEnd, showNewest, seen };
}
