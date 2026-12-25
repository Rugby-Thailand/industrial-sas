// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("the map's colours", () => {
  // The browser draws black for a token that is not there, and says nothing.
  it("are all in the stylesheet, for light and dark", () => {
    const css = read("src/app/globals.css");
    const names = new Set(
      [
        ...read("src/features/storageMap/engine/palette.ts").matchAll(
          /"((?:plan|scene|token)-[a-z0-9-]+)"/g,
        ),
      ].map((found) => found[1]!),
    );
    expect(names.size).toBeGreaterThan(20);
    const block = (selector: string) =>
      css.split(`${selector} {`)[1]!.split("}")[0]!;
    const has = (part: string, name: string) => part.includes(`--${name}:`);
    expect(
      [...names].filter((name) => !has(block(":root"), name)),
      "missing in :root",
    ).toEqual([]);
    expect(
      [...names].filter(
        (name) => name.startsWith("plan-") && !has(block(".dark"), name),
      ),
      "missing in .dark",
    ).toEqual([]);
  });
});
