"use client";

import { useId } from "react";

/** The same high-contrast hatch in the pie, thin ring and their legends. */
export function UnavailableAreaPattern({
  id,
  rotation = 45,
}: {
  readonly id: string;
  readonly rotation?: number;
}) {
  return (
    <pattern
      id={id}
      width="6"
      height="6"
      patternUnits="userSpaceOnUse"
      patternTransform={`rotate(${rotation})`}
    >
      <rect width="6" height="6" fill="var(--color-surface)" />
      <path d="M 0 0 V 6" stroke="var(--color-text)" strokeWidth="2" />
    </pattern>
  );
}

export function UnavailableAreaSwatch() {
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      className="size-3 shrink-0 rounded-sm"
    >
      <defs>
        <UnavailableAreaPattern id={id} />
      </defs>
      <rect width="12" height="12" fill={`url(#${id})`} />
    </svg>
  );
}
