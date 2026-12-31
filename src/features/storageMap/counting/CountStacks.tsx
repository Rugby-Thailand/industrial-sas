"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef } from "react";
import { PalletMini } from "@/features/pallets";
import { play } from "@/lib/browser/motion";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { expectedIn } from "../../../../convex/model/stock/counting";
import { markMissing, unmark, type Marks } from "./marks";

/** Keep the real columns and levels. Missing pallets move to the top of
 * their column as outlines so the other pallets settle and every tap is reversible. */
export function CountStacks({
  state,
  marks,
  onChange,
}: {
  readonly state: PlaceState;
  readonly marks: Marks;
  readonly onChange: (marks: Marks) => void;
}) {
  const t = useTranslations("StockCounting.count");
  const host = useRef<HTMLDivElement>(null);
  const previousTops = useRef<Map<string, number> | null>(null);
  const seats = new Map(state.seats.map((seat) => [seat.pallet.id, seat]));
  const columns = new Map<number, ReturnType<typeof expectedIn>>();
  for (const pallet of expectedIn(state)) {
    const column = seats.get(pallet.id)!.c;
    const list = columns.get(column) ?? [];
    list.push(pallet);
    columns.set(column, list);
  }
  const gone = (id: string) => marks.missing.includes(id);
  const missingKey = marks.missing.join(",");

  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const nextTops = new Map<string, number>();
    const moves: (Animation | undefined)[] = [];
    const nodes = root.querySelectorAll<HTMLElement>("[data-stack-pallet]");
    // From the top of the stacks, or a scroll between two taps moves them all.
    const base = root.getBoundingClientRect().top;
    for (const node of nodes) {
      const id = node.dataset.stackPallet!;
      const top = node.getBoundingClientRect().top - base;
      nextTops.set(id, top);
      const oldTop = previousTops.current?.get(id);
      if (oldTop === undefined || node.dataset.absent === "true") continue;
      const delta = oldTop - top;
      if (Math.abs(delta) <= 2) continue;
      const falls = delta < 0;
      moves.push(
        play(
          node,
          [
            { transform: `translateY(${delta}px)` },
            ...(falls ? [{ transform: "translateY(2px)", offset: 0.75 }] : []),
            { transform: "none" },
          ],
          { duration: falls ? 270 : 220, easing: "ease-out" },
        ),
      );
    }
    previousTops.current = nextTops;
    return () => moves.forEach((move) => move?.cancel());
  }, [missingKey]);

  return (
    <div ref={host} className="flex flex-wrap items-end gap-3 py-1">
      {[...columns]
        .sort(([a], [b]) => a - b)
        .map(([c, items]) => (
          <div key={c} className="flex flex-col">
            {[...items]
              .sort((a, b) => Number(gone(b.id)) - Number(gone(a.id)))
              .map(({ id, code }) => {
                const absent = gone(id);
                return (
                  <button
                    key={id}
                    data-stack-pallet={id}
                    data-absent={absent ? "true" : "false"}
                    className="flex min-h-11 cursor-pointer items-center gap-1 rounded-sm px-1 text-xs tabular-nums focus-ring"
                    type="button"
                    aria-label={code + " · " + t("missing")}
                    aria-pressed={absent}
                    onClick={() =>
                      onChange(
                        absent ? unmark(marks, id) : markMissing(marks, id),
                      )
                    }
                  >
                    <span>
                      <PalletMini
                        pale={absent}
                        part={absent ? 0 : 1}
                        mark={
                          marks.seen.some((p) => p.id === id)
                            ? "scanned"
                            : undefined
                        }
                      />
                    </span>
                    <span
                      className={
                        absent ? "text-danger line-through" : undefined
                      }
                    >
                      {code}
                    </span>
                  </button>
                );
              })}
          </div>
        ))}
    </div>
  );
}
