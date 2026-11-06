"use client";

import { useTranslations } from "next-intl";
import {
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { Move, MoveDiagonal2 } from "lucide-react";
import type { BarcodeCrop } from "./barcodeDecoder";

type CropAction = "move" | "resize";
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Direct manipulation uses the same normalized crop and bounds as the sliders. */
export function BarcodeCropOverlay({
  crop,
  onChange,
  disabled,
  frame,
}: {
  crop: BarcodeCrop;
  onChange: (crop: BarcodeCrop) => void;
  disabled: boolean;
  frame: RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations("JobScan");
  const drag = useRef<{
    pointer: number;
    action: CropAction;
    x: number;
    y: number;
    width: number;
    height: number;
    crop: BarcodeCrop;
  } | null>(null);
  function adjust(
    action: CropAction,
    initial: BarcodeCrop,
    dx: number,
    dy: number,
  ) {
    onChange(
      action === "move"
        ? {
            ...initial,
            x: clamp(initial.x + dx, 0, 1 - initial.width),
            y: clamp(initial.y + dy, 0, 1 - initial.height),
          }
        : {
            ...initial,
            width: clamp(initial.width + dx, 0.05, 1 - initial.x),
            height: clamp(initial.height + dy, 0.05, 1 - initial.y),
          },
    );
  }
  function start(event: PointerEvent<HTMLButtonElement>, action: CropAction) {
    const box = frame.current?.getBoundingClientRect();
    if (disabled || event.button !== 0 || !box?.width || !box.height) return;
    event.preventDefault();
    event.currentTarget.focus();
    drag.current = {
      pointer: event.pointerId,
      action,
      x: event.clientX,
      y: event.clientY,
      width: box.width,
      height: box.height,
      crop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (disabled || !active || active.pointer !== event.pointerId) return;
    adjust(
      active.action,
      active.crop,
      (event.clientX - active.x) / active.width,
      (event.clientY - active.y) / active.height,
    );
  }
  function keyboard(
    event: KeyboardEvent<HTMLButtonElement>,
    action: CropAction,
  ) {
    if (
      disabled ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
    )
      return;
    event.preventDefault();
    adjust(
      action,
      crop,
      event.key === "ArrowLeft" ? -0.01 : event.key === "ArrowRight" ? 0.01 : 0,
      event.key === "ArrowUp" ? -0.01 : event.key === "ArrowDown" ? 0.01 : 0,
    );
  }
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute border-2 border-white"
        style={{
          boxShadow: "0 0 0 1px #000, 0 0 0 999px rgb(0 0 0 / 0.4)",
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.width * 100}%`,
          height: `${crop.height * 100}%`,
        }}
      />
      {(["move", "resize"] as const).map((action) => {
        const Icon = action === "move" ? Move : MoveDiagonal2;
        const x = action === "move" ? crop.x : crop.x + crop.width;
        const y = action === "move" ? crop.y : crop.y + crop.height;
        return (
          <button
            key={action}
            type="button"
            disabled={disabled}
            aria-label={t(
              action === "move" ? "moveBarcodeCrop" : "resizeBarcodeCrop",
            )}
            className="absolute z-10 flex size-11 touch-none items-center justify-center rounded-md text-text focus-ring disabled:opacity-50"
            style={{
              left: `clamp(0px, calc(${x * 100}% - 22px), calc(100% - 44px))`,
              top: `clamp(0px, calc(${y * 100}% - 22px), calc(100% - 44px))`,
              cursor: action === "move" ? "move" : "nwse-resize",
            }}
            onPointerDown={(event) => start(event, action)}
            onPointerMove={move}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
            onKeyDown={(event) => keyboard(event, action)}
          >
            <Icon
              aria-hidden="true"
              className="size-7 rounded border border-text bg-surface p-1"
            />
          </button>
        );
      })}
    </>
  );
}

export function BarcodeCropControls({
  crop,
  onChange,
  disabled,
}: {
  crop: BarcodeCrop;
  onChange: (crop: BarcodeCrop) => void;
  disabled: boolean;
}) {
  const t = useTranslations("JobScan");
  return (
    <fieldset disabled={disabled} className="grid grid-cols-2 gap-3">
      <legend className="col-span-2 mb-2 text-sm">
        {t("barcodeCropHint")}
      </legend>
      {(["x", "y", "width", "height"] as const).map((field) => (
        <label key={field} className="min-w-0 text-sm">
          {t(`barcodeCrop.${field}`)} {Math.round(crop[field] * 100)}%
          <input
            type="range"
            min={field === "x" || field === "y" ? 0 : 5}
            max={
              field === "x" || field === "y"
                ? 95
                : field === "width"
                  ? Math.round((1 - crop.x) * 100)
                  : Math.round((1 - crop.y) * 100)
            }
            value={Math.round(crop[field] * 100)}
            className="block min-h-11 w-full md:min-h-11"
            onChange={(event) => {
              const value = Number(event.target.value) / 100;
              onChange({
                ...crop,
                [field]: value,
                ...(field === "x"
                  ? { width: Math.min(crop.width, 1 - value) }
                  : {}),
                ...(field === "y"
                  ? { height: Math.min(crop.height, 1 - value) }
                  : {}),
              });
            }}
          />
        </label>
      ))}
    </fieldset>
  );
}
