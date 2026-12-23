// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import tailwind from "@tailwindcss/postcss";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

import { cn, THEME_SPACING } from "./utils";

// Tailwind drops a class it doesn't know without a word, so `bg-surface-muted`
// or `border-focus` just loses its colour. This compiles every colour-like
// class in the app and names the ones that produce no CSS.

const globals = resolve("src/app/globals.css");
const COLOUR_CLASS =
  /^(?:[^\s"'`]*:)?!?(?:bg|text|border(?:-[xytrblse])?|ring|outline|fill|stroke|from|via|to|divide|decoration|accent|caret|placeholder|shadow)-[a-z][a-z\d-]*(?:\/\d+)?!?$/;

/** CSS values, not classes. */
const CSS_VALUES = new Set(["border-box", "from-image"]);

const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  .map((file) => join("src", file).replaceAll("\\", "/"))
  .sort();

/** String literals that hold only plausible class names. */
function classLists(source: string): string[][] {
  return [...source.matchAll(/"([^"\n]+)"|'([^'\n]+)'|`([^`]+)`/g)].map(
    (match) =>
      (match[1] ?? match[2] ?? match[3] ?? "")
        .replaceAll(/\$\{[^}]*\}/g, " ")
        .split(/\s+/)
        .filter(Boolean),
  );
}

async function compiledClasses(candidates: Iterable<string>) {
  const list = [...candidates].map((name) => `@source inline("${name}");`);
  const css = readFileSync(globals, "utf8")
    .replace('@import "tailwindcss";', '@import "tailwindcss" source(none);')
    .concat("\n", list.join("\n"));
  const { root } = await postcss([tailwind()]).process(css, { from: globals });
  const found = new Set<string>();
  root.walkRules((rule) => {
    // A class that starts with a digit is written as its code point: `\\32 xl`.
    for (const match of rule.selector.matchAll(
      /\.((?:\\[\da-f]{1,6} |\\.|[\w-])+)/g,
    ))
      found.add(
        (match[1] ?? "")
          .replaceAll(/\\([\da-f]{1,6}) /g, (_, code: string) =>
            String.fromCodePoint(parseInt(code, 16)),
          )
          .replaceAll(/\\(.)/g, "$1"),
      );
  });
  return found;
}

describe("theme classes", () => {
  it("only uses colour classes that exist in the theme", async () => {
    const lists = files.flatMap((file) =>
      classLists(readFileSync(file, "utf8")).map((names) => ({ file, names })),
    );
    const safe = /^[\w\-:/[\]().,%!&>*=~+@#']+$/;
    const names = new Set(
      lists.flatMap((list) => list.names).filter((name) => safe.test(name)),
    );
    const known = await compiledClasses(
      [...names].filter((name) => !name.includes("'")),
    );

    expect(known).toContain("bg-raised");
    const missing = lists.flatMap(({ file, names: list }) =>
      list.some((name) => known.has(name)) || list.length === 1
        ? list
            .filter(
              (name) =>
                COLOUR_CLASS.test(name) &&
                !known.has(name) &&
                !CSS_VALUES.has(name),
            )
            .map((name) => `${file}: ${name}`)
        : [],
    );
    expect(
      [...new Set(missing)],
      "These classes produce no CSS. Pick a token from docs/design/colors.md.",
    ).toEqual([]);
  }, 60_000);

  it("teaches the class merger every custom spacing size", () => {
    const declared = [
      ...readFileSync(globals, "utf8").matchAll(/--spacing-([a-z]+):/g),
    ].map((match) => match[1]);

    expect([...THEME_SPACING].sort()).toEqual([...new Set(declared)].sort());
  });

  it("lets a caller replace a shared height", () => {
    expect(cn("min-h-touch dense:min-h-control", "min-h-8")).toBe(
      "dense:min-h-control min-h-8",
    );
    expect(cn("p-section", "p-3")).toBe("p-3");
  });
});
