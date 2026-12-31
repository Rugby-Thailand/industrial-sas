import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { maintainedSources } from "../../scripts/ci/arch-score.mjs";
import { scanPublicCallers } from "../../scripts/ci/public-convex-callers.mjs";
import operators from "../../scripts/ci/public-convex-operators.json";
import { snapshotOf } from "../fixtures/public-contract";

/**
 * Registered Convex function inventory.
 *
 * `tests/fixtures/convex-registrations.json` records every registered
 * function and whether it is public. Knip uses it for entry points and
 * `pnpm arch:score` uses it to require a caller or operator reason for each
 * public function. Refresh after reviewing an intentional change:
 *   UPDATE_CONVEX_REGISTRATIONS=1 pnpm exec vitest run --project guards \
 *     tests/integration/convex-registrations.integration.test.ts
 */

const INVENTORY_PATH = join(
  process.cwd(),
  "tests/fixtures/convex-registrations.json",
);

const loaded = import.meta.glob(
  [
    "../../convex/**/*.ts",
    "!../../convex/_generated/**",
    "!../../convex/model/**",
    "!../../convex/**/*.test.ts",
    "!../../convex/schema.ts",
    "!../../convex/auth.config.ts",
    "!../../convex/convex.config.ts",
  ],
  { eager: true },
) as Record<string, Record<string, unknown>>;

const current = snapshotOf(
  Object.fromEntries(
    Object.entries(loaded).map(([path, exports]) => [
      path.replace("../../convex/", "").replace(/\.ts$/, ""),
      exports,
    ]),
  ),
);

const visibility = Object.fromEntries(
  Object.entries(current).map(([name, contract]) => [
    name,
    contract.visibility,
  ]),
);

if (process.env.UPDATE_CONVEX_REGISTRATIONS === "1") {
  writeFileSync(INVENTORY_PATH, `${JSON.stringify(visibility, null, 2)}\n`);
}

describe("registered Convex functions", () => {
  it("finds the public surface it is meant to protect", () => {
    const publicNames = Object.keys(current).filter(
      (name) => current[name]?.visibility === "public",
    );
    expect(publicNames.length).toBeGreaterThan(40);
    expect(publicNames).toContain("workspace/current:readCurrent");
    expect(publicNames).toContain("finishedGoods/workflow:saveProduct");
    // The webhook mirror stays internal: only the signed HTTP action calls it.
    expect(
      current["lib/identityMirrorConvex:applyClerkIdentityEvent"],
    ).toMatchObject({ visibility: "internal", kind: "mutation" });
    expect(current["finishedGoods/totalsBackfill:run"]).toMatchObject({
      visibility: "internal",
      kind: "mutation",
    });
  });

  it("has a reviewed inventory that matches the registered functions", () => {
    expect(visibility).toEqual(
      JSON.parse(readFileSync(INVENTORY_PATH, "utf8")) as unknown,
    );
  });

  it("declares explicit argument validators on every public function", () => {
    const untyped = Object.entries(current)
      .filter(
        ([, contract]) =>
          contract.visibility === "public" && contract.args.type === "any",
      )
      .map(([name]) => name);
    expect(untyped).toEqual([]);
  });

  it("builds every query with a constructor that convex/no-clock-in-query knows", () => {
    const unknown = Object.entries(current)
      .filter(([, contract]) => contract.kind === "query")
      .map(([name]) => name)
      .filter((name) => {
        const [module, exported] = name.split(":");
        return !new RegExp(
          `export const ${exported} = \\w*query\\w*[(<]`,
          "i",
        ).test(readFileSync(`convex/${module}.ts`, "utf8"));
      });
    expect(unknown).toEqual([]);
  });

  it("requires a caller or operator reason for every live public registration", () => {
    const callers = scanPublicCallers(
      maintainedSources(),
      operators,
      visibility,
    );
    expect(callers.violations).toEqual([]);
  });
});
