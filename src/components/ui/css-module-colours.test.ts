// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ESLint reads only TypeScript, so this keeps CSS modules on the colour
// tokens too (docs/design/colors.md). Each entry names the PR that empties it.
const legacyRawColourModules = [
  "src/components/storageLayouts/FloorMap.module.css", // C3: --plan-* onto scene-*
];

const hex = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})(?![\w-])/i;
const colourFunction = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/i;

const modules = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".module.css"))
  .map((file) => join("src", file).replaceAll("\\", "/"))
  .sort();

function rawColourLines(file: string): string[] {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .split("\n")
    .flatMap((line, index) =>
      hex.test(line) || colourFunction.test(line)
        ? [`${file}:${index + 1}: ${line.trim()}`]
        : [],
    );
}

describe("CSS module colours", () => {
  it("finds the CSS modules", () => {
    expect(modules).toEqual(expect.arrayContaining(legacyRawColourModules));
  });

  it("keeps hex and colour functions out of CSS modules", () => {
    const found = modules
      .filter((file) => !legacyRawColourModules.includes(file))
      .flatMap(rawColourLines);
    expect(found, "Use a colour token. See docs/design/colors.md.").toEqual([]);
  });

  it("lists only modules that still hold raw colours", () => {
    expect(legacyRawColourModules).toEqual(
      [...new Set(legacyRawColourModules)].sort(),
    );
    for (const file of legacyRawColourModules) {
      expect(
        rawColourLines(file).length,
        `${file} has no raw colour left; remove it from legacyRawColourModules`,
      ).toBeGreaterThan(0);
    }
  });
});
