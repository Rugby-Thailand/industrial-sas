/** Mouse, touch, wheel and keys on the canvas, as plain actions. */
import { clamp } from "./geometry";
import type { ScreenBox } from "./marks";
import type { MapPoint } from "./types";

export interface InputActions {
  /** What a press on this point starts. Null when it only moves the map. */
  grab(point: MapPoint, mouse: boolean): "pallet" | "box" | null;
  /** A drag starts, moves on, and ends. */
  dragMap(from: MapPoint, to: MapPoint): void;
  turnMap(dx: number, dy: number): void;
  pinch(from: Pinch, to: Pinch): void;
  dragPallet(point: MapPoint): void;
  dropPallet(point: MapPoint | null): void;
  drawBox(box: ScreenBox): void;
  endBox(box: ScreenBox | null): void;
  tap(point: MapPoint, additive: boolean, double: boolean): void;
  hover(point: MapPoint | null): void;
  wheel(factor: number, point: MapPoint): void;
  /** True when the key did something. */
  key(name: string): boolean;
  /** A finger or button is down: stop what moves by itself. */
  hold(): void;
}

export interface Pinch {
  readonly middle: MapPoint;
  readonly spread: number;
  readonly angle: number;
}

/** Less than this is a tap, in pixels. A finger slips, most of all in a glove. */
const TAP_SLIP = { mouse: 5, touch: 10 } as const;
const DOUBLE_MS = 320;
const DOUBLE_TRAVEL = { mouse: 7, touch: 22 } as const;
const handOf = (event: Pick<PointerEvent, "pointerType">) =>
  event.pointerType === "mouse" ? "mouse" : "touch";

const away = (a: MapPoint, b: MapPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pinchOf = (a: MapPoint, b: MapPoint): Pinch => ({
  middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
  spread: Math.max(1, away(a, b)),
  angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
});
const boxOf = (a: MapPoint, b: MapPoint): ScreenBox => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
];

/** Pinching on a trackpad sends small wheel steps with Ctrl held. */
function wheelFactor(
  event: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">,
) {
  const pixels = clamp(event.deltaY * (event.deltaMode ? 20 : 1), -120, 120);
  const fine = event.ctrlKey && Math.abs(event.deltaY) < 50;
  return Math.exp(pixels * (fine ? 0.01 : 0.0022));
}

export function listen(canvas: HTMLCanvasElement, actions: InputActions) {
  const down = new Map<number, MapPoint>();
  let start: MapPoint = [0, 0];
  /** It went too far from where it started to be a tap. */
  let moved = false;
  let turning = false;
  let grabbed: "pallet" | "box" | null = null;
  let pinch: Pinch | null = null;
  let lastTap: { point: MapPoint; time: number } | null = null;

  const pointOf = (event: MouseEvent): MapPoint => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const stopGrab = () => {
    if (grabbed === "pallet" && moved) actions.dropPallet(null);
    if (grabbed === "box") actions.endBox(null);
    grabbed = null;
  };

  function pointerDown(event: PointerEvent) {
    canvas.setPointerCapture(event.pointerId);
    start = pointOf(event);
    actions.hold();
    pinch = null;
    if (down.size) {
      // A second finger: it was not a tap and not a box.
      stopGrab();
      moved = true;
    } else {
      moved = false;
      turning = event.button === 2 || event.shiftKey;
      grabbed = turning
        ? null
        : actions.grab(start, event.pointerType === "mouse");
    }
    down.set(event.pointerId, start);
  }

  function pointerMove(event: PointerEvent) {
    const point = pointOf(event);
    let before = down.get(event.pointerId);
    if (!before) {
      if (event.pointerType !== "touch") actions.hover(point);
      return;
    }
    down.set(event.pointerId, point);
    if (down.size > 1) {
      const [a, b] = [...down.values()] as [MapPoint, MapPoint];
      const now = pinchOf(a, b);
      if (pinch) actions.pinch(pinch, now);
      pinch = now;
      return;
    }
    if (!moved) {
      if (away(point, start) < TAP_SLIP[handOf(event)]) return;
      moved = true;
      // The map starts where the finger did, not a slip further on.
      before = start;
    }
    if (grabbed === "pallet") actions.dragPallet(point);
    else if (grabbed === "box") actions.drawBox(boxOf(start, point));
    else if (turning)
      actions.turnMap(point[0] - before[0], point[1] - before[1]);
    else actions.dragMap(before, point);
  }

  function pointerUp(event: PointerEvent) {
    if (!down.delete(event.pointerId)) return;
    const point = pointOf(event);
    const finished = event.type === "pointerup";
    pinch = null;
    if (moved && grabbed === "pallet")
      actions.dropPallet(finished ? point : null);
    else if (moved && grabbed === "box")
      actions.endBox(finished ? boxOf(start, point) : null);
    else if (finished && !moved && !turning) {
      const now = event.timeStamp;
      const double =
        lastTap !== null &&
        now - lastTap.time < DOUBLE_MS &&
        away(point, lastTap.point) < DOUBLE_TRAVEL[handOf(event)];
      lastTap = double ? null : { point, time: now };
      actions.tap(point, event.ctrlKey || event.metaKey, double);
    }
    grabbed = null;
  }

  function keyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (actions.key(event.key)) event.preventDefault();
  }
  /** Escape stops a drag, wherever the focus is, and nothing else. */
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || !grabbed || !moved) return;
    event.preventDefault();
    event.stopPropagation();
    stopGrab();
    down.clear();
  }
  function wheel(event: WheelEvent) {
    event.preventDefault();
    actions.wheel(wheelFactor(event), pointOf(event));
  }

  const signal = new AbortController();
  const options = { signal: signal.signal };
  canvas.addEventListener("pointerdown", pointerDown, options);
  canvas.addEventListener("pointermove", pointerMove, options);
  canvas.addEventListener("pointerup", pointerUp, options);
  canvas.addEventListener("pointercancel", pointerUp, options);
  canvas.addEventListener(
    "pointerleave",
    () => {
      if (!down.size) actions.hover(null);
    },
    options,
  );
  canvas.addEventListener("wheel", wheel, { ...options, passive: false });
  canvas.addEventListener("keydown", keyDown, options);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault(), options);
  window.addEventListener("keydown", escape, { ...options, capture: true });

  return {
    get active() {
      return down.size > 0;
    },
    stop: () => signal.abort(),
  };
}
