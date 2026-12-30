/**
 * Small movement that only shows what already happened. Nothing may wait for
 * it: a tap counts at once, and with less motion the result is simply there.
 */
export const mayMove = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches ===
    true;

/** Runs a little past its end and back. `linear()` would throw on old phones. */
export const SPRING = "cubic-bezier(.34,1.45,.64,1)";
export const SETTLE = "cubic-bezier(.2,.8,.2,1)";

export const play = (
  element: Element | null | undefined,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
) =>
  element?.animate && mayMove()
    ? element.animate(frames, { easing: SETTLE, ...options })
    : undefined;
