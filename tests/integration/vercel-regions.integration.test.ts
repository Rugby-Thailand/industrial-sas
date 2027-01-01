import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const { regions, functions } = JSON.parse(read("vercel.json")) as {
  readonly regions: readonly string[];
  readonly functions: Readonly<Record<string, { regions: readonly string[] }>>;
};

/** Each of these asks Convex or Clerk, in the United States, before it answers. */
const CALLS = /from "convex\/nextjs"|\bgetToken\(|\bauthenticateAiRequest\(/;

it("renders near the people who open it", () => {
  expect(regions).toEqual(["sin1"]);
});

// Vercel takes the exact path of the file, and says nothing when it is wrong.
it("keeps what asks Convex on the server next to Convex", () => {
  const asking = globSync("src/app/**/{page,layout,route}.{ts,tsx}", {
    cwd: root,
  }).filter((file) => CALLS.test(read(file)));
  expect(Object.keys(functions).sort()).toEqual(asking.sort());
  for (const one of Object.values(functions))
    expect(one).toEqual({ regions: ["iad1"] });
});
