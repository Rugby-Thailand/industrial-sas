"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { play } from "@/lib/browser/motion";
import { cn } from "@/lib/utils";

/** Inline text that is still at first, and rolls in when `value` changes. */
export function RollingText({
  value,
  as = "span",
  className,
  ariaHidden,
  children,
}: {
  readonly value: unknown;
  readonly as?: "span" | "b";
  readonly className?: string;
  readonly ariaHidden?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const text = useRef<HTMLElement>(null);
  const shown = useRef(value);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = value;
    if (Object.is(before, value)) return;
    const roll = play(
      text.current,
      [
        { opacity: 0.25, transform: "translateY(0.42em)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 220 },
    );
    return () => roll?.cancel();
  }, [value]);
  const Tag = as;
  return (
    <Tag
      ref={text}
      aria-hidden={ariaHidden}
      className={cn("inline-block", className)}
    >
      {children}
    </Tag>
  );
}
