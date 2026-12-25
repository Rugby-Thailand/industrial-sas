#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readWorktree, worktreeEnvironment } from "./lib/worktree.mjs";
import {
  assertWorktreeConvex,
  convexCli,
  convexCliEnvironment,
  worktreeSeedSelector,
} from "./lib/worktree-convex.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
process.loadEnvFile(".env.local");
const worktree = readWorktree(root);
if (worktree) Object.assign(process.env, worktreeEnvironment(worktree));

const deployment = process.env.CONVEX_DEPLOYMENT?.trim() ?? "";
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim() ?? "";
if (!deployment.startsWith("anonymous:") && !deployment.startsWith("local:")) {
  throw new Error(
    "Refusing local test seed: CONVEX_DEPLOYMENT is not anonymous/local",
  );
}
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(convexUrl)) {
  throw new Error(
    "Refusing local test seed: NEXT_PUBLIC_CONVEX_URL is not loopback",
  );
}
if (process.env.ALLOW_LOCAL_TEST_SEED !== "true") {
  throw new Error(
    "Refusing local test seed: set ALLOW_LOCAL_TEST_SEED=true first",
  );
}

const selector = worktree ? worktreeSeedSelector(root, worktree) : null;
if (worktree) await assertWorktreeConvex(worktree);

const hrProfile = process.argv.includes("--hr");
const confirmation = "SEED_DEMO_ANNEX_REALISTIC_2026_09";
const clerkUserId =
  process.env.LOCAL_TEST_CLERK_USER_ID ?? "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd";
const clerkOrganizationId =
  process.env.LOCAL_TEST_CLERK_ORG_ID ?? "org_3JXrDUraQjTRO3hcIzMGC9CvIXV";
const email = process.env.LOCAL_TEST_CLERK_EMAIL ?? "local.tester@example.com";

function run(functionName, args) {
  const runArgs = ["run", functionName, JSON.stringify(args)];
  const command = worktree ? process.execPath : "pnpm";
  const commandArgs = worktree
    ? [convexCli(root), ...runArgs, "--env-file", selector]
    : ["exec", "convex", ...runArgs];
  const raw = execFileSync(command, commandArgs, {
    cwd: root,
    env: worktree ? convexCliEnvironment() : process.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Could not parse ${functionName} result:\n${raw}`);
  }
}

const bootstrap = run("staging/localBootstrap:bootstrapLocalDemo", {
  clerkUserId,
  clerkOrganizationId,
  displayName: email,
  email,
  confirmation,
  allowLocalTestSeed: true,
});

const hr = hrProfile
  ? run("staging/hrDemo:seed", {
      warehouseId: bootstrap.warehouseId,
      actorUserId: bootstrap.userId,
      confirmation: "LOCAL_HR_FIXTURES_V1",
    })
  : null;

// The layouts in code, through the same steps the settings page runs.
const layouts = run("storageLayouts/plans:applyAllAs", {
  warehouseId: bootstrap.warehouseId,
  clerkUserId,
  clerkOrganizationId,
});

// Stock on those layouts, through the functions the storage map calls.
const stock = process.argv.includes("--no-stock")
  ? null
  : run("staging/stockDemo:seed", {
      warehouseId: bootstrap.warehouseId,
      clerkUserId,
      clerkOrganizationId,
      confirmation: "LOCAL_STOCK_FIXTURES_V1",
    });

// Derived zone occupancy (convex/lib/zoneOccupancy.ts): rebuild after raw seeds.
let occupancy = run("storageLayouts/zoneOccupancyBackfill:run", {
  warehouseId: bootstrap.warehouseId,
  restart: true,
});
for (let batches = 1; !occupancy.isDone; batches++) {
  if (batches > 10000)
    throw new Error("Zone occupancy backfill exceeded its safety limit");
  occupancy = run("storageLayouts/zoneOccupancyBackfill:run", {
    warehouseId: bootstrap.warehouseId,
    cursor: occupancy.continueCursor,
    runId: occupancy.runId,
  });
}

// Derived search indexes (convex/lib/jobScanSearch.ts, locationSearch.ts).
for (const kind of ["jobScans", "locations"]) {
  let built = run("finishedGoods/searchIndexBackfill:run", {
    warehouseId: bootstrap.warehouseId,
    kind,
    restart: true,
  });
  for (let batches = 1; !built.isDone; batches++) {
    if (batches > 10000)
      throw new Error(`${kind} search backfill exceeded its safety limit`);
    built = run("finishedGoods/searchIndexBackfill:run", {
      warehouseId: bootstrap.warehouseId,
      kind,
      cursor: built.continueCursor,
      runId: built.runId,
    });
  }
}

const fixture = {
  generatedAt: new Date().toISOString(),
  email,
  organizationId: bootstrap.organizationId,
  userId: bootstrap.userId,
  warehouseId: bootstrap.warehouseId,
  buildingId: bootstrap.buildingId,
  buildingCode: "DEMO-ANNEX",
  hrProfile: hr,
  seedResults: { bootstrap, layouts, stock },
};
const outputPath = resolve(root, "output/local-test-data.json");
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
console.log(`Wrote ${outputPath}`);
