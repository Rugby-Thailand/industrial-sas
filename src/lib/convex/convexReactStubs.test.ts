import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every preview app aliases `convex/react` to an in-memory stub. A stub that
 * lacks a hook production code imports fails the preview build, so each stub
 * must export every `convex/react` hook the app uses. (Providers and the
 * client class are only reached from the root layout, which no preview
 * bundles.)
 */
const root = resolve(__dirname, "../../..");
const STUBS = [
  "scripts/system-audit-preview/stubs/convex-react.ts",
  "scripts/ai-usage-preview/stubs/convex-react.ts",
  "scripts/navigation-guard-preview/storageConvexStub.ts",
  "scripts/barcode-preview/adapters.tsx",
];

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

function usedSurface(): Set<string> {
  const used = new Set<string>();
  for (const file of sources(join(root, "src")))
    for (const match of readFileSync(file, "utf8").matchAll(
      /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"convex\/react"/g,
    ))
      for (const part of match[1]!.split(",")) {
        const name = part.trim().replace(/^type\s+/, "");
        const hook = name.split(/\s+as\s+/)[0]!;
        if (hook.startsWith("use") && !part.trim().startsWith("type "))
          used.add(hook);
      }
  return used;
}

function exported(source: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(
    /export\s+(?:async\s+)?(?:function|const|class|let)\s+([A-Za-z_$][\w$]*)/g,
  ))
    names.add(match[1]!);
  for (const match of source.matchAll(/export\s*\{([^}]*)\}/g))
    for (const part of match[1]!.split(",")) {
      const name = part
        .trim()
        .split(/\s+as\s+/)
        .at(-1);
      if (name) names.add(name);
    }
  return names;
}

describe("preview convex/react stubs", () => {
  const used = usedSurface();
  it("finds the convex/react hooks production code imports", () => {
    expect([...used]).toEqual(
      expect.arrayContaining(["useQuery", "useMutation", "useQueries"]),
    );
  });
  it.each(STUBS)("%s exports every one of them", (stub) => {
    const names = exported(readFileSync(join(root, stub), "utf8"));
    expect([...used].filter((name) => !names.has(name))).toEqual([]);
  });
});
