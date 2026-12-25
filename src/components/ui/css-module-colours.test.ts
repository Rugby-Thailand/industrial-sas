// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ESLint reads only TypeScript, so this keeps CSS modules on the colour
// tokens too (docs/design/colors.md).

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
    expect(modules).toContain(
      "src/features/storageMap/desk/DeskLayout.module.css",
    );
  });

  // The other pages of the map load behind the open one. A style file among
  // them holds up every change on the page until it is there.
  it("keeps the storage map's styles with the part that loads first", () => {
    expect(
      modules.filter((file) =>
        /^src\/features\/storageMap\/(?!desk\/)/.test(file),
      ),
    ).toEqual([]);
  });

  it("keeps hex and colour functions out of CSS modules", () => {
    expect(
      modules.flatMap(rawColourLines),
      "Use a colour token. See docs/design/colors.md.",
    ).toEqual([]);
  });
});
