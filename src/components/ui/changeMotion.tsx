"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const ROLL_FRAMES: Keyframe[] = [
  { opacity: 0.25, transform: "translateY(0.42em)" },
  { opacity: 1, transform: "none" },
];
const ROLL_OPTIONS: KeyframeAnimationOptions = {
  duration: 220,
  easing: "cubic-bezier(.2,.8,.2,1)",
};

/** True when the browser permits motion (never during SSR or reduced motion). */
export function allowsMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Runs a Web Animation on the returned ref only when `value` changes after
 * mount — never on first render and never under reduced motion.
 */
export function useChangeMotion<Element extends HTMLElement | SVGElement>(
  value: unknown,
  frames: readonly Keyframe[],
  options: KeyframeAnimationOptions,
  enabled = true,
) {
  const ref = useRef<Element>(null);
  const previous = useRef(value);
  const spec = useRef({ frames, options });
  useLayoutEffect(() => {
    spec.current = { frames, options };
  });

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = value;
    if (!enabled || Object.is(before, value) || !allowsMotion()) return;
    const animation = ref.current?.animate?.(
      [...spec.current.frames],
      spec.current.options,
    );
    return () => animation?.cancel();
  }, [value, enabled]);

  return ref;
}

/** Inline text that stays still on mount and rolls in when `value` changes. */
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
  const ref = useChangeMotion<HTMLElement>(value, ROLL_FRAMES, ROLL_OPTIONS);
  const Tag = as;
  return (
    <Tag
      ref={ref}
      aria-hidden={ariaHidden}
      className={cn("inline-block", className)}
    >
      {children}
    </Tag>
  );
}
