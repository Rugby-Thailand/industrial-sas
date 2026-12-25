"use client";

import type { PlaceState } from "../../../../convex/model/stock/board";
import { fitOf, positionsOf } from "../../../../convex/model/stock/fit";
import { cn } from "@/lib/utils";

/** More than these are no picture any more, only small boxes. */
const MOST = 48;

/**
 * The stacks of a spot from the side: what stands, what is on its way, and
 * what is still free. The words beside it say the same.
 */
export function SpotDrawing({
  state,
  picked,
}: {
  readonly state: PlaceState;
  readonly picked: ReadonlySet<string>;
}) {
  const fit = fitOf(state.place, state.settings);
  const stacks = positionsOf(fit);
  if (stacks === 0 || stacks * fit.up > MOST) return null;
  const at = new Map(state.seats.map((seat) => [`${seat.c}/${seat.l}`, seat]));
  return (
    <span
      aria-hidden="true"
      data-visual=""
      className="flex max-w-40 shrink-0 flex-wrap items-end gap-x-1 gap-y-1.5"
    >
      {Array.from({ length: stacks }, (_, c) => (
        <span
          key={c}
          className="flex flex-col-reverse gap-0.5 border-b-2 border-border-strong pb-0.5"
        >
          {Array.from({ length: fit.up }, (_, l) => {
            const seat = at.get(`${c}/${l}`);
            return (
              <span
                key={l}
                className={cn(
                  "block h-4 w-7 rounded-[3px] border",
                  !seat
                    ? "border-dashed border-border-strong/60"
                    : seat.state !== "stored"
                      ? "border-dashed border-link bg-selected"
                      : picked.has(seat.pallet.id)
                        ? "border-link bg-link"
                        : seat.pallet.hold !== undefined
                          ? "border-warning bg-warning-surface"
                          : "border-transparent bg-data-neutral",
                )}
              />
            );
          })}
        </span>
      ))}
    </span>
  );
}
