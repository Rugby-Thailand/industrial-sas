#!/usr/bin/env node

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { connectLocalSeed, root } from "./lib/local-seed.mjs";

const { run, clerkUserId, clerkOrganizationId, email } =
  await connectLocalSeed();
const hrProfile = process.argv.includes("--hr");
const confirmation = "SEED_DEMO_ANNEX_REALISTIC_2026_09";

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
