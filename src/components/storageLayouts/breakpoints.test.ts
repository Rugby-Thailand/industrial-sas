// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * UX-097: Storage uses the app's shared viewport breakpoints (phone below
 * 640px, tablet below 1024px), while @container rules are intentional
 * measurements of the floor workspace element and say so where they appear.
 */
const directory = "src/components/storageLayouts";
const modules = readdirSync(directory)
  .filter((name) => name.endsWith(".module.css"))
  .map((name) => ({
    name,
    css: readFileSync(join(directory, name), "utf8"),
  }));
const SHARED_VIEWPORT = new Set(["(width < 640px)", "(width < 1024px)"]);

describe("storage breakpoints", () => {
  it("uses only the shared phone/tablet viewport edges for width media queries", () => {
    const widths = modules.flatMap(({ name, css }) =>
      [...css.matchAll(/@media\s+([^{]+)\{/g)]
        .map((match) => match[1]!.trim())
        .filter((query) => query.includes("width"))
        .map((query) => ({ name, query })),
    );
    expect(widths.length).toBeGreaterThan(0);
    for (const { name, query } of widths)
      expect(SHARED_VIEWPORT.has(query), `${name}: ${query}`).toBe(true);
    expect(
      readFileSync(join(directory, "useStorageLayoutMobile.ts"), "utf8"),
    ).toContain('"(width < 640px)"');
  });

  it("uses no arbitrary viewport utilities (min-[…]/max-[…]) in production Storage JSX", () => {
    const sources = [
      "src/components/storageLayouts",
      "src/features/storageLayouts",
    ].flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
        .map((name) => ({
          name: join(dir, name),
          text: readFileSync(join(dir, name), "utf8"),
        })),
    );
    expect(sources.length).toBeGreaterThan(10);
    const arbitrary = sources.flatMap(({ name, text }) =>
      [...text.matchAll(/\b(?:min|max)-\[[\d.]+(?:px|rem|em)\]:/g)].map(
        (match) => `${name}: ${match[0]}`,
      ),
    );
    expect(arbitrary).toEqual([]);
  });

  it("labels every container rule as an intentional workspace measurement", () => {
    for (const { name, css } of modules) {
      const rules = [...css.matchAll(/^@container floor-workspace/gm)];
      for (const rule of rules) {
        const before = css.slice(Math.max(0, rule.index - 300), rule.index);
        expect(before, `${name} @container at ${rule.index}`).toContain(
          "Container measurement (intentional, not a device breakpoint)",
        );
      }
    }
  });
});
