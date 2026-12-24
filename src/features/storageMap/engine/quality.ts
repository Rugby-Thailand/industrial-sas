/**
 * On slow graphics the picture gets coarser while it moves, and sharp again
 * when it stops. Only frames in which the camera moved count.
 */
import { mix } from "./geometry";

/** Milliseconds between frames that still feel smooth. */
const SMOOTH = 27;
const VERY_SLOW = 60;
/** Fast enough to try a sharper picture, after this many frames in a row. */
const QUICK = 12;
const QUICK_FRAMES = 40;
const COARSEST = 0.35;
/** How long the picture has to stand still. */
const REST_MS = 160;
/** The first frames after a rest say nothing about the speed. */
const WARM_UP = 7;
const COARSER = 0.7;

export interface Quality {
  /** Share of the full number of pixels, for this frame. */
  readonly level: number;
  /** Moving, and so coarse that details should be left out. */
  readonly rough: boolean;
  /** Call for each frame. `moved`: the camera is somewhere else. */
  frame(moved: boolean, sinceLast: number, now: number): void;
  reset(): void;
  dispose(): void;
}

/** `busy` keeps the coarse picture, `sharpen` is called at the end. */
export function createQuality(options: {
  readonly busy: () => boolean;
  readonly sharpen: () => void;
}): Quality {
  let level = 1;
  /** The level that was fast enough the last time. */
  let good = 1;
  let moving = false;
  let steps = 0;
  let pace = 0;
  let quick = 0;
  let before: { pace: number; level: number } | null = null;
  let notBefore = 0;
  let wait = 15_000;
  /** Set by a slow start, or by other work: it may be tried again. */
  let sharperFrom = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function rest() {
    if (options.busy()) {
      timer = setTimeout(rest, REST_MS);
      return;
    }
    moving = false;
    steps = pace = 0;
    if (level === 1) return;
    level = 1;
    options.sharpen();
  }

  return {
    get level() {
      return level;
    },
    get rough() {
      return moving && level < 0.5;
    },
    frame(moved, sinceLast, now) {
      if (!moved) return;
      clearTimeout(timer);
      timer = setTimeout(rest, REST_MS);
      moving = true;
      steps++;
      if (steps === 1) {
        level = good;
        return;
      }
      pace = pace && steps > 3 ? mix(pace, sinceLast, 0.3) : sinceLast;
      quick = pace < QUICK ? quick + 1 : 0;
      if (good < 1 && quick >= QUICK_FRAMES && now >= sharperFrom) {
        level = good = Math.min(1, good / COARSER);
        sharperFrom = now + wait;
        quick = 0;
        steps = 1;
        return;
      }
      if (steps < WARM_UP || now < notBefore) return;
      if (before && pace > before.pace * 0.94) {
        // Coarser did not help: go back, and wait longer each time.
        level = good = before.level;
        before = null;
        notBefore = now + wait;
        wait *= 2;
      } else if (pace > SMOOTH && good > COARSEST) {
        before = { pace, level };
        const step = pace > VERY_SLOW ? 0.5 : COARSER;
        level = good = Math.max(COARSEST, level * step);
        steps = 1;
      } else before = null;
    },
    reset() {
      level = 1;
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}
