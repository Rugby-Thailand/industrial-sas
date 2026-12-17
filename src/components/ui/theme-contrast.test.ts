// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  AISLE_AREA_COLOR,
  resolveAreaColor,
} from "@/lib/storageLayouts/areaColors";

// Read the shipped palette, so changing an imported theme cannot silently regress
// the contrast of small status labels, links, controls, or keyboard focus.
const css = readFileSync("src/app/globals.css", "utf8");
const declarations = (selector: string): Record<string, string> => {
  const block = css.split(`${selector} {`)[1]?.split("}")[0];
  if (!block) throw new Error(`Missing ${selector} palette`);
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [
      match[1],
      match[2],
    ]),
  );
};
const light = declarations(":root");
const darkOverrides = declarations(".dark");
const themes = { light, dark: { ...light, ...darkOverrides } };

// Aliases that may keep their :root value in a nested .dark, each with its reason.
const modeIndependentAliases: Readonly<Record<string, string>> = {};

describe("nested dark theme", () => {
  // A custom property resolves var() where it is declared, so a .dark element
  // inside a light page (the scan dialog, the camera frame) inherits an
  // alias's light value unless .dark restates it.
  it("restates every :root alias in .dark", () => {
    const missing = Object.entries(light)
      .filter(([, value]) => value.includes("var("))
      .map(([name]) => name)
      .filter(
        (name) => !(name in darkOverrides || name in modeIndependentAliases),
      );
    expect(
      missing,
      "Restate these in .dark, or list them in modeIndependentAliases with a reason",
    ).toEqual([]);
  });
});

describe("retired token names", () => {
  // C2 moved heat-* to ramp-*, series-1/2 to data-1/2 and ramp-track to
  // data-track (docs/design/colors.md). Tailwind compiles a class for a token
  // that no longer exists to nothing, so a leftover would fail silently.
  const retired = [
    /--(?:token|color)-(?:(?:heat|series)-[\w-]+|ramp-track)/,
    /\b(?:bg|text|fill|stroke|border)-(?:(?:heat|series)-|ramp-track\b)/,
  ];
  const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(?:tsx?|css)$/.test(file))
    .map((file) => join("src", file).replaceAll("\\", "/"))
    .filter((file) => file !== "src/components/ui/theme-contrast.test.ts");

  it("scans the stylesheet and the components", () => {
    expect(sources).toContain("src/app/globals.css");
    expect(sources).toContain(
      "src/features/inventoryDashboard/widgets/charts.tsx",
    );
  });

  it("keeps heat-*, series-* and ramp-track out of src", () => {
    const leftovers = sources.flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) =>
          retired.some((name) => name.test(line))
            ? [`${file}:${index + 1}: ${line.trim()}`]
            : [],
        ),
    );
    expect(leftovers, "Use ramp-*, data-1/2 or data-track").toEqual([]);
  });
});

type LinearRGB = readonly [number, number, number];
type SrgbRGB = readonly [number, number, number];
const linear = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const encodeSrgb = (value: number) =>
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;

function color(token: string, palette: Record<string, string>): LinearRGB {
  const value = palette[token];
  if (!value) throw new Error(`Missing color ${token}`);
  const reference = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (reference) return color(reference, palette);
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    return [
      linear(parseInt(value.slice(1, 3), 16) / 255),
      linear(parseInt(value.slice(3, 5), 16) / 255),
      linear(parseInt(value.slice(5, 7), 16) / 255),
    ];
  }
  // Lightness as a number or, as Tailwind writes it, a percentage.
  const match = value.match(/^oklch\(([\d.]+)(%?) ([\d.]+) ([\d.]+)\)$/);
  if (!match) throw new Error(`Unsupported palette color: ${value}`);
  const l = Number(match[1]) / (match[2] ? 100 : 1);
  const c = Number(match[3]);
  const h = (Number(match[4]) * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const ll = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const ss = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (channel: number) => Math.min(1, Math.max(0, channel));
  return [
    clamp(4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss),
    clamp(-1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss),
    clamp(-0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss),
  ];
}

function srgbColor(token: string, palette: Record<string, string>): SrgbRGB {
  const value = palette[token];
  if (!value) throw new Error(`Missing color ${token}`);
  const reference = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (reference) return srgbColor(reference, palette);
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    return [
      parseInt(value.slice(1, 3), 16) / 255,
      parseInt(value.slice(3, 5), 16) / 255,
      parseInt(value.slice(5, 7), 16) / 255,
    ];
  }
  const [r, g, b] = color(token, palette);
  return [encodeSrgb(r), encodeSrgb(g), encodeSrgb(b)];
}

function contrast(foreground: LinearRGB, background: LinearRGB): number {
  const luminance = ([r, g, b]: LinearRGB) =>
    0.2126 * r + 0.7152 * g + 0.0722 * b;
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// APCA-W3 (0.0.98G-4g) polarity-aware perceptual lightness contrast (signed Lc:
// positive = dark-on-light BoW, negative = light-on-dark WoB).
function apcaContrast(foreground: SrgbRGB, background: SrgbRGB): number {
  const luminance = ([r, g, b]: SrgbRGB) =>
    0.2126729 * r ** 2.4 + 0.7151522 * g ** 2.4 + 0.072175 * b ** 2.4;
  const softClamp = (y: number) => (y > 0.022 ? y : y + (0.022 - y) ** 1.414);
  const txtY = softClamp(luminance(foreground));
  const bgY = softClamp(luminance(background));
  if (Math.abs(bgY - txtY) < 0.0005) return 0;
  if (bgY > txtY) {
    const sapc = (bgY ** 0.56 - txtY ** 0.57) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (bgY ** 0.65 - txtY ** 0.62) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

const verifyIn =
  (palette: Record<string, string>) =>
  (foreground: string, background: string, minimum: number) => {
    const ratio = contrast(
      color(foreground, palette),
      color(background, palette),
    );
    expect(
      ratio,
      `${foreground} on ${background}: ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(minimum);
  };

const verifyApcaIn =
  (palette: Record<string, string>) =>
  (
    foreground: string,
    background: string,
    minimumLc: number,
    expectedPolarity?: "BoW" | "WoB",
  ) => {
    const lc = apcaContrast(
      srgbColor(foreground, palette),
      srgbColor(background, palette),
    );
    const label = `${foreground} on ${background}: APCA Lc ${lc >= 0 ? "+" : ""}${lc.toFixed(1)}`;
    if (expectedPolarity === "BoW") {
      expect(lc, `${label} (expected dark-on-light BoW)`).toBeGreaterThan(0);
    } else if (expectedPolarity === "WoB") {
      expect(lc, `${label} (expected light-on-dark WoB)`).toBeLessThan(0);
    }
    expect(Math.abs(lc), label).toBeGreaterThanOrEqual(minimumLc);
  };

// Shift swatches always sit beside the shift code, so these few may stay
// under 3:1 on the surface; they keep today's colours in both modes.
const labelledSwatches: Record<string, readonly number[]> = {
  light: [4], // amber-500
  dark: [7], // slate-600
};

for (const [mode, palette] of Object.entries(themes)) {
  describe(`${mode} palette contrast`, () => {
    const verify = verifyIn(palette);
    const verifyApca = verifyApcaIn(palette);

    it("keeps body text, metadata, placeholders, and links readable on app surfaces", () => {
      for (const surface of [
        "--token-canvas",
        "--token-surface",
        "--token-raised",
        "--token-overlay",
        "--accent",
        "--sidebar",
        "--sidebar-accent",
      ]) {
        for (const foreground of [
          "--token-text",
          "--token-muted",
          "--token-link",
        ]) {
          verify(foreground, surface, 4.5);
        }
      }
      verify("--accent-foreground", "--accent", 4.5);
      verify("--sidebar-accent-foreground", "--sidebar-accent", 4.5);
      verify("--card-foreground", "--card", 4.5);
      verify("--sidebar-foreground", "--sidebar", 4.5);
      verify("--secondary-foreground", "--secondary", 4.5);
      verify("--sidebar-primary-foreground", "--sidebar-primary", 4.5);
    });

    it("keeps labels readable on filled and hovered actions", () => {
      verify("--primary-foreground", "--primary", 4.5);
      verify("--primary-foreground", "--token-accent-hover", 4.5);
      verify("--token-success-contrast", "--token-success", 4.5);
      verify("--token-danger-contrast", "--token-danger", 4.5);
    });

    it("keeps operational state text readable in badges and notices", () => {
      for (const tone of ["success", "warning", "danger", "pending"]) {
        for (const surface of ["--token-surface", `--token-${tone}-surface`]) {
          verify(`--token-${tone}`, surface, 4.5);
        }
      }
    });

    it("keeps dedicated badge ink at enhanced text contrast", () => {
      for (const tone of ["success", "warning", "danger", "pending"]) {
        verify(`--token-badge-${tone}`, `--token-badge-${tone}-surface`, 7);
      }
      verify("--token-muted", "--token-raised", 7);
    });

    it("keeps control boundaries and keyboard focus visible on adjacent surfaces", () => {
      for (const surface of [
        "--token-canvas",
        "--token-surface",
        "--token-raised",
        "--accent",
        "--sidebar",
        "--sidebar-accent",
      ]) {
        verify("--token-border-strong", surface, 3);
        verify("--ring", surface, 3);
        verify("--token-primary-border", surface, 3);
      }
      verify("--token-link", "--sidebar", 3);
      verify("--token-link", "--sidebar-accent", 3);
    });

    it("keeps space map labels readable on every occupancy step", () => {
      for (const step of [0, 1, 2, 3, 4]) {
        verify(
          `--token-occupancy-${step}-contrast`,
          `--token-occupancy-${step}`,
          4.5,
        );
      }
      // The under-used step is marked only by its dashed edge.
      verify("--token-border-strong", "--token-occupancy-0", 3);
      // Focus draws the ring on a surface halo, whatever the step's fill.
      verify("--ring", "--token-surface", 3);
    });

    it("keeps data marks visible on cards and popovers", () => {
      for (const mark of ["data-1", "data-2", "data-neutral"]) {
        verify(`--token-${mark}`, "--token-surface", 3);
        verify(`--token-${mark}`, "--token-overlay", 3);
      }
    });

    it("keeps chart ramps and their labels visible", () => {
      for (const step of [1, 2, 3, 4]) {
        verify(`--token-ramp-${step}-contrast`, `--token-ramp-${step}`, 4.5);
      }
      // ramp-1 is the light end of the ramp and sits below 3:1 by design.
      for (const step of [2, 3, 4]) {
        verify(`--token-ramp-${step}`, "--token-surface", 3);
      }
    });

    it("keeps zone bars visible across all occupancy states", () => {
      for (const surface of ["--token-surface", "--token-raised"]) {
        verify("--token-data-neutral", surface, 3);
        verify("--token-occupancy-3", surface, 3);
        verify("--token-occupancy-4", surface, 3);
      }
    });

    it("keeps a meter's fill visible on its track", () => {
      verify("--token-data-1", "--token-data-track", 3);
    });

    it("keeps category swatches visible, or beside their label", () => {
      for (const step of [1, 2, 3, 4, 5, 6, 7]) {
        const swatch = `--token-cat-${step}`;
        if (!labelledSwatches[mode]!.includes(step)) {
          verify(swatch, "--token-surface", 3);
          continue;
        }
        const ratio = contrast(
          color(swatch, palette),
          color("--token-surface", palette),
        );
        // Below 3:1 by design, or the entry is stale; still apart from the card.
        expect(ratio, `${swatch} reaches 3:1; drop its entry`).toBeLessThan(3);
        expect(ratio, `${swatch} on --token-surface`).toBeGreaterThanOrEqual(2);
      }
    });

    it("keeps floor plan labels readable on the plan fills", () => {
      for (const fill of [
        "--scene-label-halo",
        "--scene-rack",
        "--scene-aisle",
      ]) {
        verify("--scene-label-ink", fill, 4.5);
      }
      verify("--scene-chip-ink", "--scene-label-ink", 4.5);
      // Both rack edges, the selected one in blue, stand off the fills.
      for (const edge of ["--scene-rack-edge", "--scene-rack-selected"]) {
        for (const fill of ["--scene-rack", "--scene-aisle"]) {
          verify(edge, fill, 3);
        }
      }
    });

    it("keeps the floor plan workspace palette readable", () => {
      for (const surface of ["panel", "panel-raised", "background"]) {
        for (const ink of ["text", "muted", "link"]) {
          verify(`--plan-${ink}`, `--plan-${surface}`, 4.5);
        }
      }
      for (const fill of ["empty", "occupied", "floor"]) {
        verify("--plan-text", `--plan-${fill}`, 4.5);
      }
      for (const edge of ["wall", "selected-border", "occupied-border"]) {
        for (const fill of ["panel", "empty", "occupied", "floor"]) {
          verify(`--plan-${edge}`, `--plan-${fill}`, 3);
        }
      }
      verify("--plan-success-contrast", "--plan-occupied-border", 4.5);
      verify("--plan-accent-contrast", "--plan-accent", 4.5);
      verify("--plan-accent-contrast", "--plan-accent-hover", 4.5);
    });

    it("keeps the shadcn chart slots on the system tokens", () => {
      const same = (alias: string, token: string) =>
        expect(color(alias, palette), `${alias} follows ${token}`).toEqual(
          color(token, palette),
        );
      same("--chart-1", "--token-data-1");
      same("--chart-2", "--token-data-2");
      same("--chart-3", "--token-data-neutral");
      same("--chart-4", "--token-ramp-3");
      same("--chart-5", "--token-ramp-4");
    });

    it("orders map and chart steps by lightness", () => {
      const luminance = (token: string) => {
        const [r, g, b] = color(token, palette);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      for (const [name, steps] of [
        ["occupancy", [0, 1, 2, 3, 4]],
        ["ramp", [1, 2, 3, 4]],
      ] as const) {
        const values = steps.map((step) =>
          luminance(`--token-${name}-${step}`),
        );
        const rising = values[values.length - 1]! > values[0]!;
        values.slice(1).forEach((value, index) => {
          const previous = values[index]!;
          expect(
            rising ? value > previous : value < previous,
            `${name} step ${steps[index + 1]} is not ${rising ? "lighter" : "darker"} than the step before`,
          ).toBe(true);
        });
      }
    });

    it("meets APCA perceptual lightness contrast (Lc) across text, badges, marks, and focus", () => {
      const polarity = mode === "light" ? "BoW" : "WoB";
      for (const surface of [
        "--token-canvas",
        "--token-surface",
        "--token-raised",
        "--token-overlay",
        "--accent",
        "--sidebar",
        "--sidebar-accent",
      ]) {
        verifyApca("--token-text", surface, 90, polarity);
        verifyApca("--token-muted", surface, 60, polarity);
        verifyApca("--token-link", surface, 75, polarity);
      }
      verifyApca("--card-foreground", "--card", 90, polarity);
      verifyApca("--sidebar-foreground", "--sidebar", 90, polarity);
      verifyApca("--secondary-foreground", "--secondary", 90, polarity);
      verifyApca("--accent-foreground", "--accent", 75, polarity);
      verifyApca(
        "--sidebar-accent-foreground",
        "--sidebar-accent",
        75,
        polarity,
      );
      verifyApca("--token-muted", "--token-raised", 75, polarity);

      verifyApca("--primary-foreground", "--primary", 75, "WoB");
      verifyApca("--primary-foreground", "--token-accent-hover", 75, "WoB");
      verifyApca(
        "--sidebar-primary-foreground",
        "--sidebar-primary",
        75,
        "WoB",
      );
      verifyApca("--token-success-contrast", "--token-success", 60);
      verifyApca("--token-danger-contrast", "--token-danger", 60);

      for (const tone of ["success", "warning", "danger", "pending"]) {
        verifyApca(`--token-${tone}`, "--token-surface", 60, polarity);
        verifyApca(`--token-${tone}`, `--token-${tone}-surface`, 60, polarity);
        verifyApca(
          `--token-badge-${tone}`,
          `--token-badge-${tone}-surface`,
          75,
          polarity,
        );
      }

      for (const step of [0, 1, 2, 3, 4]) {
        verifyApca(
          `--token-occupancy-${step}-contrast`,
          `--token-occupancy-${step}`,
          60,
        );
      }
      for (const mark of ["data-1", "data-2", "data-neutral"]) {
        verifyApca(`--token-${mark}`, "--token-surface", 45, polarity);
        verifyApca(`--token-${mark}`, "--token-overlay", 45, polarity);
      }
      verifyApca("--token-data-1", "--token-data-track", 45, polarity);
      verifyApca("--token-data-neutral", "--token-raised", 45, polarity);
      verifyApca("--token-occupancy-3", "--token-surface", 45, polarity);
      verifyApca("--token-occupancy-3", "--token-raised", 40, polarity);
      verifyApca("--token-occupancy-4", "--token-surface", 45, polarity);
      verifyApca("--token-occupancy-4", "--token-raised", 40, polarity);

      for (const surface of [
        "--token-canvas",
        "--token-surface",
        "--token-raised",
        "--accent",
        "--sidebar",
        "--sidebar-accent",
      ]) {
        verifyApca("--token-border-strong", surface, 45, polarity);
        verifyApca("--token-primary-border", surface, 45, polarity);
        verifyApca("--ring", surface, 60, polarity);
      }
    });
  });
}

describe("scan dialog", () => {
  it("keeps its dark text and focus ring readable on camera and card surfaces", () => {
    // The dialog always renders .dark, whatever the page theme.
    const verify = verifyIn(themes.dark);
    const verifyApca = verifyApcaIn(themes.dark);
    verify("--popover-foreground", "--token-camera-surface", 4.5);
    verify("--token-muted", "--token-camera-surface", 4.5);
    verify("--ring", "--token-camera-surface", 3);
    verify("--ring", "--token-surface", 3);
    verifyApca("--popover-foreground", "--token-camera-surface", 90, "WoB");
    verifyApca("--token-muted", "--token-camera-surface", 60, "WoB");
    verifyApca("--ring", "--token-camera-surface", 60, "WoB");
    // Focus utilities must read --ring directly rather than :root-resolved --color-ring.
    expect(css).not.toMatch(/outline:\s*\d+px\s+solid\s+var\(--color-ring\)/);
  });
});

describe("colour copies outside the stylesheet", () => {
  // Compared as channels, so #ffffff equals oklch(1 0 0).
  const channels = (rgb: LinearRGB) => rgb.map((c) => Math.round(c * 1e4));
  const same = (copy: string, token: string, palette = light) =>
    expect(
      channels(color("--copy", { "--copy": copy })),
      `${copy} equals ${token}`,
    ).toEqual(channels(color(token, palette)));

  it("keeps the global error page's light and dark values on the tokens", () => {
    // global-error.tsx renders without globals.css, so it carries copies:
    // its first :root block is light, the second (prefers dark) is dark.
    const source = readFileSync("src/app/global-error.tsx", "utf8");
    const blocks = source.split(":root {").slice(1, 3);
    const tokens = {
      light: { canvas: "--token-raised" },
      dark: { canvas: "--token-canvas" },
    };
    expect(blocks).toHaveLength(2);
    blocks.forEach((block, index) => {
      const mode = index === 0 ? "light" : "dark";
      const copies = Object.fromEntries(
        [
          ...block
            .split("}")[0]!
            .matchAll(/--global-error-([\w-]+):\s*([^;]+);/g),
        ].map((match) => [match[1]!, match[2]!]),
      );
      const map: Record<string, string> = {
        surface: "--token-surface",
        text: "--token-text",
        danger: "--token-danger",
        accent: "--token-accent",
        "accent-text": "--token-accent-contrast",
        ...tokens[mode],
      };
      expect(Object.keys(copies).sort(), mode).toEqual(Object.keys(map).sort());
      for (const [name, token] of Object.entries(map)) {
        same(copies[name]!, token, themes[mode]);
      }
    });
  });

  it("keeps the saved area colours on their scene tokens", () => {
    for (const palette of Object.values(themes)) {
      same(resolveAreaColor(), "--scene-unavailable", palette);
      same(AISLE_AREA_COLOR, "--scene-aisle", palette);
    }
  });
});
