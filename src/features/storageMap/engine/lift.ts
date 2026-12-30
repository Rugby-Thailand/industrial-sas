import { clamp } from "./geometry";

/** A found pallet comes up when the camera is nearly there. */
const LIFT = { after: 260, takes: 340 } as const;

/** Lifts the pallet that somebody looks for out of its stack, once. */
export function createLift(calm: MediaQueryList, drawMarks: () => void) {
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const now = () =>
    calm.matches ? 1 : (performance.now() - since - LIFT.after) / LIFT.takes;
  return {
    start() {
      since = performance.now();
    },
    /** From 0 to 1 while it comes up and goes back. */
    progress: () => clamp(now(), 0, 1),
    /** Draws the marks again, but not before there is something new to see. */
    goOn() {
      const at = now();
      clearTimeout(timer);
      if (at < 0) timer = setTimeout(drawMarks, -at * LIFT.takes);
      else if (at < 1) drawMarks();
    },
  };
}
