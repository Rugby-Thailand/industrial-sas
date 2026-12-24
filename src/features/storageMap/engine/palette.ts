/**
 * The only place where the map gets its colours: the tokens of the app, by
 * job (docs/design/colors.md). They are read once and again when the theme
 * changes, because a canvas cannot use CSS variables itself.
 */
import type { LegendKey, MapTone } from "./types";

export type Rgb = readonly [red: number, green: number, blue: number];

const token = (name: string) => `var(--${name})`;
const mixed = (colour: string, percent: number, other: string) =>
  `color-mix(in srgb, ${colour} ${percent}%, ${token(other)})`;
const blend = (name: string, percent: number, other: string) =>
  mixed(token(name), percent, other);

/** Goods: the green of an occupied place, fresh enough for a shaded box. */
const GOODS = blend("token-data-2", 50, "token-success");
const STORED = mixed(GOODS, 58, "plan-occupied");

/** Surfaces, lines and words. */
const SURFACES = {
  background: token("plan-background"),
  floor: token("plan-floor"),
  grid: blend("plan-grid", 55, "plan-floor"),
  wall: token("plan-border"),
  aisle: blend("scene-shade", 5, "plan-floor"),
  closed: blend("plan-border", 55, "plan-floor"),
  hatch: blend("plan-wall", 35, "plan-border"),
  pad: token("plan-empty"),
  /** Goods that wait to be shipped stand here. */
  waitingPad: token("plan-occupied"),
  shelfPad: blend("plan-grid", 75, "plan-empty"),
  steel: blend("plan-wall", 75, "plan-border"),
  // The app has no token for wood; this is a quiet mix of the nearest ones.
  wood: blend("scene-aisle", 45, "plan-wall"),
  desk: blend("scene-aisle", 25, "plan-border"),
  platform: blend("plan-border", 85, "plan-floor"),
  door: blend("token-data-2", 55, "plan-border"),
  lift: blend("token-data-2", 18, "plan-border"),
  ink: token("plan-text"),
  quiet: token("plan-muted"),
  halo: token("plan-panel"),
  /** Selected, ticked, being planned. */
  pick: token("plan-link"),
  hold: token("token-warning"),
  issue: token("token-danger"),
  /** A move under way. */
  move: token("token-pending"),
  cardQuiet: blend("plan-panel", 72, "plan-text"),
} as const;

const TONES: Readonly<Record<Exclude<MapTone, "none">, string>> = {
  stored: STORED,
  reserved: blend("token-pending", 20, "token-pending-surface"),
  out: blend("token-data-2", 50, "plan-occupied-border"),
  // Stored goods with warning stripes over them.
  hold: STORED,
  "full-0": token("token-occupancy-0"),
  "full-1": token("token-occupancy-1"),
  "full-2": token("token-occupancy-2"),
  "full-3": token("token-occupancy-3"),
  "full-4": token("token-occupancy-4"),
  "age-0": token("token-ramp-1"),
  "age-1": token("token-ramp-2"),
  "age-2": token("token-ramp-3"),
  "age-3": token("token-ramp-4"),
  "expiry-0": token("token-data-neutral"),
  "expiry-1": token("token-ramp-1"),
  "expiry-2": token("token-warning"),
  "expiry-3": token("token-danger"),
};

type Surface = keyof typeof SURFACES;

export interface Palette {
  readonly dark: boolean;
  readonly surface: Readonly<Record<Surface, Rgb>>;
  readonly tone: Readonly<Record<Exclude<MapTone, "none">, Rgb>>;
  /** The same surfaces for a 2D canvas. */
  readonly css: Readonly<Record<Surface, string>>;
}

const hexByte = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, "0");
export const cssOf = (colour: Rgb, alpha = 1) =>
  `#${colour.map(hexByte).join("")}${alpha < 1 ? hexByte(alpha * 255) : ""}`;
export const blendRgb = (a: Rgb, b: Rgb, share: number): Rgb => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share,
  a[2] + (b[2] - a[2]) * share,
];

/** Every expression as a colour, in one pass over the page. */
function resolveColours(host: HTMLElement, expressions: readonly string[]) {
  const probes = host.ownerDocument.createElement("div");
  probes.hidden = true;
  for (const expression of expressions) {
    const probe = host.ownerDocument.createElement("i");
    probe.style.color = expression;
    probes.append(probe);
  }
  host.append(probes);
  const pixels = host.ownerDocument.createElement("canvas");
  pixels.width = expressions.length;
  pixels.height = 1;
  // Painting is the only way to read any notation, such as oklch().
  const context = pixels.getContext("2d", { willReadFrequently: true })!;
  [...probes.children].forEach((probe, i) => {
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(i, 0, 1, 1);
  });
  probes.remove();
  const { data } = context.getImageData(0, 0, expressions.length, 1);
  return expressions.map((_, i): Rgb => [
    data[i * 4]!,
    data[i * 4 + 1]!,
    data[i * 4 + 2]!,
  ]);
}

export function readPalette(host: HTMLElement): Palette {
  const surfaces = Object.keys(SURFACES) as Surface[];
  const tones = Object.keys(TONES) as (keyof typeof TONES)[];
  const colours = resolveColours(host, [
    ...surfaces.map((name) => SURFACES[name]),
    ...tones.map((name) => TONES[name]),
  ]);
  const pick = <K extends string>(names: readonly K[], from: number) =>
    Object.fromEntries(names.map((name, i) => [name, colours[from + i]!]));
  const surface = pick(surfaces, 0) as Record<Surface, Rgb>;
  const [red, green, blue] = surface.ink;
  return {
    dark: red + green + blue > 380,
    surface,
    tone: pick(tones, surfaces.length) as Palette["tone"],
    css: Object.fromEntries(
      surfaces.map((name) => [name, cssOf(surface[name])]),
    ) as Record<Surface, string>,
  };
}

/** Calls back when the page changes between light and dark. */
export function watchTheme(changed: () => void) {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const page = new MutationObserver(changed);
  system.addEventListener("change", changed);
  page.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme"],
  });
  return () => {
    system.removeEventListener("change", changed);
    page.disconnect();
  };
}

/** The legend's little squares, as CSS that follows the theme by itself. */
export function swatchOf(key: LegendKey): { fill: string; edge: string } {
  if (key === "empty") return { fill: SURFACES.pad, edge: SURFACES.quiet };
  if (key === "closed") return { fill: SURFACES.closed, edge: SURFACES.quiet };
  if (key === "hold") return { fill: SURFACES.hold, edge: SURFACES.hold };
  if (key === "reserved") return { fill: TONES.reserved, edge: SURFACES.move };
  if (key === "stored" || key === "out")
    return { fill: TONES[key], edge: TONES[key] };
  return { fill: TONES[key], edge: SURFACES.quiet };
}
