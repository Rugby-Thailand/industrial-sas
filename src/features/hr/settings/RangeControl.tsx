"use client";

import { useId } from "react";

/**
 * One number set by hand: its name, a slider over the values it may take and
 * the value in words. A saved value between two steps keeps its own step, so
 * opening a page never changes it.
 */
export function RangeControl<Value extends number | null>({
  label,
  steps,
  value,
  format,
  disabled = false,
  onChange,
}: {
  readonly label: string;
  /** Allowed values in order; null, "never" or "off", stands at one end. */
  readonly steps: readonly Value[];
  readonly value: Value;
  readonly format: (value: Value) => string;
  readonly disabled?: boolean;
  readonly onChange: (value: Value) => void;
}) {
  const id = useId();
  const never = steps[0] === null ? -1 : Number.MAX_VALUE;
  const values = steps.includes(value)
    ? steps
    : [...steps, value].sort((a, b) => (a ?? never) - (b ?? never));
  // On one line where its own space allows: a dialog is narrower than a page.
  return (
    <div className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 @xl:grid-cols-[11rem_minmax(0,1fr)_6rem]">
        <label htmlFor={id} className="text-sm leading-6 text-text">
          {label}
        </label>
        <output
          htmlFor={id}
          className="text-right text-sm leading-6 font-semibold whitespace-nowrap text-text tabular-nums @xl:order-last"
        >
          {format(value)}
        </output>
        <input
          id={id}
          type="range"
          min={0}
          max={values.length - 1}
          step={1}
          value={values.indexOf(value)}
          aria-valuetext={format(value)}
          disabled={disabled}
          onChange={(event) => onChange(values[Number(event.target.value)]!)}
          className="col-span-2 h-9 w-full min-w-0 cursor-pointer touch-pan-y accent-primary focus-ring disabled:cursor-not-allowed disabled:opacity-60 @xl:col-span-1"
        />
      </div>
    </div>
  );
}
