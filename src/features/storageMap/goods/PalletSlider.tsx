"use client";

import { useRef, type PointerEvent } from "react";
import { PalletMini } from "@/features/pallets";
import { palletTrack, piecesAt, shareOf, shareOfSlot } from "./palletTrack";

/**
 * What came, as the pallets it is on. A finger along them is quicker than
 * typing; the keys and the number box still take every amount.
 */
export function PalletSlider({
  pieces,
  due,
  perPallet,
  whole,
  label,
  valueText,
  disabled,
  onChange,
}: {
  readonly pieces: number;
  readonly due: number;
  readonly perPallet: number;
  /** The unit is counted, not weighed or measured. */
  readonly whole: boolean;
  readonly label: string;
  readonly valueText: string;
  readonly disabled: boolean;
  readonly onChange: (pieces: number) => void;
}) {
  const drag = useRef<{
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly mode: "pending" | "slide" | "scroll";
  } | null>(null);
  const track = palletTrack(due, perPallet);
  const { slots, group, pallets } = track;
  if (slots === 0) return null;

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    if (width <= 0) return;
    const next = piecesAt(track, (event.clientX - left) / width, whole);
    if (next !== pieces) onChange(next);
  };
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    // A finger may only be scrolling: it waits until it clearly goes sideways.
    const slides = event.pointerType === "mouse";
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      mode: slides ? "slide" : "pending",
    };
    if (!slides) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    follow(event);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (disabled || active?.id !== event.pointerId || active.mode === "scroll")
      return;
    if (active.mode === "pending") {
      const dx = Math.abs(event.clientX - active.x);
      const dy = Math.abs(event.clientY - active.y);
      if (dy >= 8 && dy > dx) {
        drag.current = { ...active, mode: "scroll" };
        return;
      }
      if (dx < 12 || dx <= dy * 1.5) return;
      drag.current = { ...active, mode: "slide" };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    follow(event);
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };

  return (
    <div
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      className="relative flex min-h-11 cursor-ew-resize touch-pan-y items-end justify-between rounded-md pb-4 select-none focus-within:ring-2 focus-within:ring-link"
    >
      {Array.from({ length: slots }, (_, slot) => (
        <span
          aria-hidden="true"
          key={slot}
          className="grid min-w-0 flex-1 justify-items-center text-xs text-muted tabular-nums"
        >
          <PalletMini
            size={slots > 6 ? "tiny" : "small"}
            part={shareOfSlot(track, slot, pieces)}
          />
          {group > 1 ? `×${Math.min(group, pallets - slot * group)}` : null}
        </span>
      ))}
      <span
        aria-hidden="true"
        className="absolute inset-x-1 bottom-1 h-1 rounded-full bg-data-track"
      >
        <span
          className="relative block h-full rounded-full bg-link"
          style={{ width: `${100 * shareOf(track, pieces)}%` }}
        >
          <span className="absolute top-1/2 right-0 size-3 translate-x-1/2 -translate-y-1/2 rounded-full bg-link" />
        </span>
      </span>
      <input
        type="range"
        min={0}
        max={due}
        step={whole ? 1 : 0.001}
        value={pieces}
        aria-label={label}
        aria-valuetext={valueText}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        className="pointer-events-none absolute inset-0 size-full opacity-0"
      />
    </div>
  );
}
