"use client";

/*
 * A read-only liquid tank for floor use. Its physics are ported by hand from
 * Kokonut UI's liquid-gauge (MIT, by @dorianbaffier, https://kokonutui.com):
 * the level spring, the surface springs and the bubbles. It has no drag, no
 * keys and no text: callers print the value beside the tank, never on the
 * liquid, so the number keeps its contrast at every level.
 */

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { cn } from "@/lib/utils";
import { pctStep, zoneFillVar } from "./mapScale";
import { useNumbers } from "./parts";

// The surface is a row of columns joined by springs: each bobs around the
// fill line and pulls on its neighbours, so a push travels. In px and
// seconds, on a fixed step.
const COLUMNS = 16;
const STEP = 1 / 120;
const SPREAD = 2600;
const RESTORE = 18;
const SURFACE_DAMPING = 2.2;
// The fill line follows the value on an underdamped spring: a big change
// overshoots a little (about 10%) and settles.
const LEVEL_STIFFNESS = 90;
const LEVEL_DAMPING = 11;
// The darker edge riding on the surface, in px.
const EDGE = 2;
// Bubbles rise while the level climbs.
const BUBBLES = 6;
const BUBBLE_RATE = 0.06;
const REST = 0.02;

const SIZES = {
  // The Space used card: beside the value, no taller than value and pill.
  card: "h-12 w-8 rounded-lg",
  // A zone sheet's top row, on its own beside the value.
  sheet: "h-[84px] w-12 rounded-xl",
} as const;

interface LiquidGaugeProps {
  /** Floor used, 0 to 100. */
  readonly value: number;
  /** The zone-full setting: the fill turns amber when nearly full, red when full. */
  readonly fullPct: number;
  readonly size: keyof typeof SIZES;
  /** What the tank measures, localized: "Floor used". */
  readonly label: string;
  /** The value as screen readers hear it, localized: "78% used". */
  readonly valueText: string;
  readonly className?: string;
}

interface Bubble {
  x: number;
  y: number;
  r: number;
  speed: number;
  phase: number;
  alive: boolean;
}

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

function surfacePolygon(
  heights: Float64Array,
  levelY: number,
  width: number,
  height: number,
  lift: number,
) {
  let points = "";
  for (let i = 0; i < COLUMNS; i++) {
    const x = (i / (COLUMNS - 1)) * width;
    const y = clamp(levelY + heights[i]! - lift, -8, height + 8);
    points += `${x.toFixed(1)}px ${y.toFixed(1)}px,`;
  }
  return `polygon(${points}${width}px ${height + 8}px,0px ${height + 8}px)`;
}

/** A flat level in %, before the tank has a size (and on the server). */
function flatPolygon(level: number, lift = 0) {
  const top = 100 - clamp(level, 0, 100);
  return `polygon(0% calc(${top}% - ${lift}px),100% calc(${top}% - ${lift}px),100% 100%,0% 100%)`;
}

interface Nodes {
  readonly liquid: HTMLElement;
  readonly edge: HTMLElement;
  readonly bubbles: readonly (HTMLElement | null)[];
}

/**
 * The simulation and its loop, outside React: it writes the surface and the
 * bubbles straight to the DOM, so a frame never renders.
 */
class Tank {
  private readonly heights = new Float64Array(COLUMNS);
  private readonly speeds = new Float64Array(COLUMNS);
  private readonly bubbles = Array.from({ length: BUBBLES }, (): Bubble => ({
    x: 0,
    y: 0,
    r: 0,
    speed: 0,
    phase: 0,
    alive: false,
  }));
  private level: number;
  private levelSpeed = 0;
  private target: number;
  private width = 0;
  private height = 0;
  private spawn = 0;
  private raf = 0;
  private last = 0;
  private carry = 0;
  private time = 0;
  private visible = true;
  private reduceMotion = false;

  constructor(
    private readonly nodes: Nodes,
    level: number,
  ) {
    this.level = level;
    this.target = level;
  }

  /** A new value: the spring takes it from here, or it lands at once. */
  setTarget(value: number) {
    if (value === this.target) return;
    this.target = value;
    if (this.reduceMotion || !this.sized()) {
      this.settle();
      this.draw();
    } else this.wake();
  }

  setReduceMotion(reduce: boolean) {
    this.reduceMotion = reduce;
    if (!reduce) return;
    this.stop();
    this.settle();
    this.draw();
  }

  /** The tank's inner size; on first layout a small ripple shows it is live. */
  resize(width: number, height: number) {
    const arriving = !this.sized() && width > 0 && height > 0;
    this.width = width;
    this.height = height;
    if (arriving && !this.reduceMotion)
      for (let i = 0; i < COLUMNS; i++)
        this.speeds[i]! += Math.max(0, 1 - Math.abs(i - 4) / 3) * height * 0.6;
    this.draw();
    this.wake();
  }

  /** Offscreen or in a background tab, the loop waits. */
  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) this.wake();
    else this.stop();
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
  }

  private sized() {
    return this.width > 0 && this.height > 0;
  }

  /** Runs the loop when there is something to see move. */
  private wake() {
    if (!this.raf && this.visible && !this.reduceMotion && this.sized())
      this.raf = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number) => {
    this.raf = 0;
    const elapsed = this.last ? Math.min((now - this.last) / 1000, 0.05) : STEP;
    this.last = now;
    this.carry += elapsed;
    // -1: no step fitted in this frame (a 120 Hz+ screen), so nothing is
    // known to be at rest yet.
    let energy = -1;
    while (this.carry >= STEP) {
      energy = Math.max(energy, this.step());
      this.carry -= STEP;
    }
    const busy = this.rise(elapsed) > 0 || energy < 0 || energy > REST;
    if (!busy) this.settle();
    this.draw();
    if (busy && this.visible) this.raf = requestAnimationFrame(this.tick);
    else this.last = 0;
  };

  /** At rest on the target: flat, still, no bubbles. */
  private settle() {
    this.level = this.target;
    this.levelSpeed = 0;
    this.heights.fill(0);
    this.speeds.fill(0);
    for (const b of this.bubbles) b.alive = false;
  }

  private step() {
    const { heights, speeds } = this;
    const force =
      (this.target - this.level) * LEVEL_STIFFNESS -
      this.levelSpeed * LEVEL_DAMPING;
    this.levelSpeed += force * STEP;
    this.level += this.levelSpeed * STEP;
    // Surface springs, with walls that reflect.
    let energy =
      Math.abs(this.target - this.level) + Math.abs(this.levelSpeed) * 0.1;
    for (let i = 0; i < COLUMNS; i++) {
      const left = heights[i > 0 ? i - 1 : i]!;
      const right = heights[i < COLUMNS - 1 ? i + 1 : i]!;
      const accel =
        (left + right - 2 * heights[i]!) * SPREAD -
        heights[i]! * RESTORE -
        speeds[i]! * SURFACE_DAMPING;
      speeds[i]! += accel * STEP;
    }
    const maxWave = this.height * 0.08;
    for (let i = 0; i < COLUMNS; i++) {
      heights[i] = clamp(heights[i]! + speeds[i]! * STEP, -maxWave, maxWave);
      energy = Math.max(
        energy,
        Math.abs(heights[i]!),
        Math.abs(speeds[i]!) * 0.1,
      );
    }
    this.time += STEP;
    return energy;
  }

  /** Spawns and moves the bubbles; returns how many are still rising. */
  private rise(dt: number) {
    // Only a climbing level makes bubbles, more the faster it climbs.
    this.spawn += Math.max(0, this.levelSpeed) * BUBBLE_RATE * dt;
    while (this.spawn >= 1) {
      this.spawn -= 1;
      const free = this.bubbles.find((b) => !b.alive);
      if (!free) {
        this.spawn = 0;
        break;
      }
      free.alive = true;
      free.x = this.width * (0.15 + Math.random() * 0.7);
      free.y = this.height - 4;
      free.r = (1.2 + Math.random() * 1.8) * clamp(this.width / 88, 0.6, 1);
      free.speed = (0.5 + Math.random() * 0.5) * this.height;
      free.phase = Math.random() * Math.PI * 2;
    }
    const levelY = this.height * (1 - this.level / 100);
    let alive = 0;
    for (const b of this.bubbles) {
      if (!b.alive) continue;
      b.y -= b.speed * dt;
      const i = clamp(
        Math.round((b.x / this.width) * (COLUMNS - 1)),
        0,
        COLUMNS - 1,
      );
      // At the surface it pops and leaves a tiny dimple.
      if (b.y - b.r <= levelY + this.heights[i]!) {
        b.alive = false;
        this.speeds[i]! += b.r * 6;
      } else alive++;
    }
    return alive;
  }

  private draw() {
    const { liquid, edge, bubbles } = this.nodes;
    if (!this.sized()) {
      liquid.style.clipPath = flatPolygon(this.level);
      edge.style.clipPath = flatPolygon(this.level, EDGE);
      return;
    }
    const levelY = this.height * (1 - this.level / 100);
    const { heights, width, height } = this;
    liquid.style.clipPath = surfacePolygon(heights, levelY, width, height, 0);
    edge.style.clipPath = surfacePolygon(heights, levelY, width, height, EDGE);
    this.bubbles.forEach((b, i) => {
      const node = bubbles[i];
      if (!node) return;
      if (!b.alive) {
        node.style.opacity = "0";
        return;
      }
      const sway = Math.sin(this.time * 7 + b.phase) * 1.5;
      node.style.opacity = "1";
      node.style.transform = `translate3d(${(b.x + sway - 4).toFixed(1)}px,${(b.y - 4).toFixed(1)}px,0) scale(${(b.r / 4).toFixed(3)})`;
    });
  }
}

/**
 * The share of floor used as liquid in a tank, on the space map's scale.
 * The first render shows the value at rest; later values pour in on a
 * spring. The loop runs only while the liquid moves, and waits offscreen,
 * in a hidden tab and for reduced motion (a flat level, no animation).
 */
export function LiquidGauge({
  value: raw,
  fullPct,
  size,
  label,
  valueText,
  className,
}: LiquidGaugeProps) {
  const value = Number.isFinite(raw) ? clamp(raw, 0, 100) : 0;
  // The surface is written by the simulation; React renders it once.
  const [initial] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const liquidRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const bubbleRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const tankRef = useRef<Tank | null>(null);
  // The latest value, for a tank created after it changed.
  const valueRef = useRef(value);

  useEffect(() => {
    valueRef.current = value;
    tankRef.current?.setTarget(value);
  }, [value]);

  useEffect(() => {
    const root = rootRef.current;
    const liquid = liquidRef.current;
    const edge = edgeRef.current;
    if (!root || !liquid || !edge) return;
    const tank = new Tank(
      { liquid, edge, bubbles: bubbleRefs.current },
      initial,
    );
    tankRef.current = tank;

    const motion =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    tank.setReduceMotion(motion?.matches ?? false);
    const onMotion = () => tank.setReduceMotion(motion?.matches ?? false);
    motion?.addEventListener?.("change", onMotion);
    tank.setTarget(valueRef.current);

    let resize: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      resize = new ResizeObserver(([entry]) => {
        if (entry)
          tank.resize(entry.contentRect.width, entry.contentRect.height);
      });
      resize.observe(root);
    } else tank.resize(root.clientWidth, root.clientHeight);

    let onScreen = true;
    const update = () => tank.setVisible(onScreen && !document.hidden);
    let intersection: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === "function") {
      intersection = new IntersectionObserver(([entry]) => {
        if (!entry) return;
        onScreen = entry.isIntersecting;
        update();
      });
      intersection.observe(root);
    }
    document.addEventListener("visibilitychange", update);

    return () => {
      motion?.removeEventListener?.("change", onMotion);
      resize?.disconnect();
      intersection?.disconnect();
      document.removeEventListener("visibilitychange", update);
      tank.stop();
      tankRef.current = null;
    };
  }, [initial]);

  const fill = zoneFillVar(pctStep(value, fullPct));
  // A darker shade of the fill in light mode, a lighter one in dark.
  const edge = `color-mix(in oklab, ${fill} 60%, var(--token-text))`;
  const ink = "transition-colors duration-300 motion-reduce:transition-none";
  return (
    <div
      ref={rootRef}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      aria-valuetext={valueText}
      className={cn(
        "relative shrink-0 overflow-hidden border border-border bg-raised",
        SIZES[size],
        className,
      )}
    >
      <div
        ref={edgeRef}
        aria-hidden
        data-part="edge"
        className={cn("pointer-events-none absolute inset-0", ink)}
        style={{ backgroundColor: edge, clipPath: flatPolygon(initial, EDGE) }}
      />
      <div
        ref={liquidRef}
        aria-hidden
        data-part="liquid"
        className={cn("pointer-events-none absolute inset-0", ink)}
        style={{ backgroundColor: fill, clipPath: flatPolygon(initial) }}
      >
        {Array.from({ length: BUBBLES }, (_, i) => (
          <span
            key={i}
            ref={(node) => {
              bubbleRefs.current[i] = node;
            }}
            className="absolute top-0 left-0 size-2 rounded-full border opacity-0"
            style={{
              borderColor: edge,
              backgroundColor: `color-mix(in oklab, ${edge} 25%, transparent)`,
            }}
          />
        ))}
      </div>
      {/* 25, 50 and 75%: short ticks on the right wall. */}
      {[25, 50, 75].map((tick) => (
        <span
          key={tick}
          aria-hidden
          className={cn(
            "pointer-events-none absolute right-0 h-px bg-border-strong opacity-60",
            size === "sheet" ? (tick === 50 ? "w-3" : "w-2") : "w-1.5",
          )}
          style={{ top: `${100 - tick}%` }}
        />
      ))}
    </div>
  );
}

/**
 * The tank's state in words beside it, on the same scale: "22% free", then
 * "Nearly full" and "Full" with the status glyph, so status is never colour
 * alone.
 */
export function FloorStatusPill({
  pct,
  fullPct,
}: {
  readonly pct: number;
  readonly fullPct: number;
}) {
  const t = useTranslations("InventoryDashboard.gauge");
  const numbers = useNumbers();
  const step = pctStep(pct, fullPct);
  if (step === 4)
    return <StatusBadge compact tone="danger" label={t("full")} />;
  if (step === 3)
    return <StatusBadge compact tone="warning" label={t("nearlyFull")} />;
  const free = Math.round(Math.max(0, 100 - pct) * 10) / 10;
  return (
    <StatusBadge
      compact
      tone="neutral"
      label={t("free", { pct: numbers.pct(free) })}
    />
  );
}

/** What screen readers hear for a tank: "78% used, nearly full". */
export function useGaugeValueText() {
  const t = useTranslations("InventoryDashboard.gauge");
  return (pct: number, fullPct: number) => {
    const step = pctStep(pct, fullPct);
    return t("value", {
      pct,
      state: step === 4 ? "full" : step === 3 ? "nearly" : "other",
    });
  };
}
