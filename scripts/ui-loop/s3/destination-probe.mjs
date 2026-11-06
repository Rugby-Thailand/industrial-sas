// Read-only proposal. Root must repeat these checks inside its snapshot window.
import { writeFileSync } from "node:fs";
import { withSession } from "./session.mjs";
await withSession(async ({ fixture, query }) => {
  const result = await query("finishedGoods/workflow:recommend", {
    palletId: fixture.s3.ready,
    view: "list",
  });
  if (!result.ok) throw Error("Recommendation read denied");
  const zones = new Map();
  const candidates = [];
  for (const candidate of result.value.candidates.slice(0, 20)) {
    if (!candidate.supportPositionId || candidate.supportPalletId) continue;
    let zone = zones.get(candidate.zoneId);
    if (!zone) {
      const response = await query(
        "finishedGoods/workflow:recommendationZone",
        {
          palletId: fixture.s3.ready,
          zoneId: candidate.zoneId,
        },
      );
      if (!response.ok || !response.value) continue;
      zone = response.value;
      zones.set(candidate.zoneId, zone);
    }
    if (
      zone.occupied.length ||
      zone.unmeasuredPalletCount ||
      candidate.measuredAreaPartial ||
      !candidate.checks.boundary ||
      !candidate.checks.height ||
      !candidate.checks.collision
    )
      continue;
    candidates.push({ ...candidate, ...zone });
    if (candidates.length === 2) break;
  }
  const report = {
    checkedAt: new Date().toISOString(),
    warehouseId: fixture.warehouseId,
    referencePalletId: fixture.s3.ready,
    writes: 0,
    candidates,
    limits:
      "Read-only proposal, not a reservation. Root must freshly verify exact IDs and empty/unreserved state inside its exclusive snapshot window.",
  };
  writeFileSync(
    "output/ui-loop/s3/destination-proposal.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify({ proposed: candidates.length, writes: 0 }));
  if (!candidates.length)
    throw Error(
      "No empty measured position found within bounded candidate scan",
    );
});
