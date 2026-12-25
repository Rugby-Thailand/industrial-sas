import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { ROUTE_NAMESPACES } from "@/i18n/clientMessages";

const HERE = resolve("src/features/storageMap");

/** The texts that a file asks for, by their first name. */
const textsOf = (source: string) =>
  [...source.matchAll(/useTranslations\(\s*"(\w+)/g)].map(([, name]) => name!);

it("gives the page every text that it and its shared parts ask for", () => {
  const sources = readdirSync(HERE, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
    .map((file) => readFileSync(join(HERE, file), "utf8"));
  const shared = new Set(
    sources.flatMap((source) =>
      [...source.matchAll(/from "@\/(components\/[^"]+)"/g)].map(([, path]) =>
        resolve("src", `${path}.tsx`),
      ),
    ),
  );
  expect(shared.size).toBeGreaterThan(10);
  const parts = [...shared]
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, "utf8"));
  const given: readonly string[] = ROUTE_NAMESPACES["(desktop)/storage-map"];
  const asked = new Set([...sources, ...parts].flatMap(textsOf));
  expect([...asked].filter((name) => !given.includes(name))).toEqual([]);
});
