import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import en from "../../messages/en.json";
import th from "../../messages/th.json";

const SRC = join(import.meta.dirname, "..");

/**
 * Production files that can resolve a Navigation label: they open the
 * namespace, or they declare `labelKey`s that a Navigation reader renders.
 * The minimal-app prototype is reference data, never a live label owner.
 */
function labelOwners(): string {
  const texts: string[] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "_prototype") walk(path);
      } else if (
        /\.(ts|tsx)$/.test(entry.name) &&
        !/\.(test|spec)\./.test(entry.name)
      ) {
        const text = readFileSync(path, "utf8");
        if (
          /Translations\(\s*["']Navigation["']/.test(text) ||
          text.includes("labelKey")
        )
          texts.push(`// ${relative(SRC, path)}\n${text}`);
      }
    }
  };
  walk(SRC);
  return texts.join("\n");
}

describe("Navigation messages", () => {
  it("keeps only labels that a live navigation surface references", () => {
    const owners = labelOwners();
    const unreferenced = Object.keys(en.Navigation).filter(
      (key) => !new RegExp(`["'\`]${key}["'\`]`).test(owners),
    );
    expect(unreferenced).toEqual([]);
  });

  it("names the People module without 'HR' in Thai navigation", () => {
    expect(th.Navigation.sectionHr).toBe("บุคลากร");
    expect(en.Navigation.sectionHr).toBe("People");
    expect(th.Navigation.hrSettings).toBe("ตั้งค่าบุคลากร");
    expect(th.Hr.settings.title).toBe(th.Navigation.hrSettings);
    expect(th.Hr.settings.access).toBe(th.Navigation.settingsAccess);
    expect(
      Object.entries(th.Navigation).filter(([, value]) => /\bHR\b/.test(value)),
    ).toEqual([]);
  });
});
