import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

import { ROUTE_NAMESPACES } from "@/i18n/clientMessages";

const HERE = resolve("src/features/access");

/** The texts that a file asks for, by their first name. */
const textsOf = (source: string) =>
  [...source.matchAll(/useTranslations\(\s*"(\w+)/g)].map(([, name]) => name!);

/** The shared parts that a file is built from. */
const partsOf = (source: string) =>
  [...source.matchAll(/from "@\/((?:components|hooks)\/[^"]+)"/g)].flatMap(
    ([, path]) =>
      [".tsx", ".ts"]
        .map((extension) => resolve("src", `${path}${extension}`))
        .filter((file) => existsSync(file)),
  );

it("gives the page every text that it and its shared parts ask for", () => {
  const waiting = readdirSync(HERE, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
    .map((file) => join(HERE, file));
  const read = new Map<string, string>();
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    if (read.has(file)) continue;
    const source = readFileSync(file, "utf8");
    read.set(file, source);
    waiting.push(...partsOf(source));
  }
  expect(read.size).toBeGreaterThan(40);
  const given: readonly string[] = ROUTE_NAMESPACES["(desktop)/access"];
  const asked = new Set([...read.values()].flatMap(textsOf));
  expect([...asked].filter((name) => !given.includes(name))).toEqual([]);
});
