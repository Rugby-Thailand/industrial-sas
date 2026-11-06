// Read-only proposal. Root must repeat these checks inside its snapshot window.
import { writeFileSync } from "node:fs";
import { withSession } from "./session.mjs";
import { emptyPosition, emptyFloor } from "./destination-eligibility.mjs";
import { expect } from "@playwright/test";
await withSession(async ({ fixture, query, page, base }) => {
  const result = await query("finishedGoods/workflow:recommend", {
    palletId: fixture.s3.ready,
    view: "list",
  });
  if (!result.ok) throw Error("Recommendation read denied");
  const zones = new Map();
  const candidates = [];
  const inspected = [];
  const positioned = result.value.candidates.filter(
    (c) => c.supportPositionId && !c.supportPalletId,
  );
  for (const candidate of positioned.slice(0, 80)) {
    if (
      candidates.some(
        (c) => c.supportPositionId === candidate.supportPositionId,
      )
    )
      continue;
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
    const empty = emptyPosition(candidate, zone);
    inspected.push({
      zoneId: candidate.zoneId,
      supportPositionId: candidate.supportPositionId,
      empty,
      checks: candidate.checks,
    });
    if (
      !empty ||
      !candidate.checks.boundary ||
      !candidate.checks.height ||
      !candidate.checks.collision
    )
      continue;
    candidates.push({ ...candidate, ...zone });
    if (candidates.length === 2) break;
  }
  // SIMPLE floor destinations have no storagePositions row. Propose only a
  // wholly empty zone and its exact geometry for root's explicit review.
  if (!candidates.length) {
    for (const candidate of result.value.candidates
      .filter((c) => !c.supportPositionId && !c.supportPalletId)
      .slice(0, 20)) {
      const response = await query(
        "finishedGoods/workflow:recommendationZone",
        { palletId: fixture.s3.ready, zoneId: candidate.zoneId },
      );
      if (!response.ok || !response.value) continue;
      const zone = response.value;
      const empty = emptyFloor(candidate, zone);
      inspected.push({
        zoneId: candidate.zoneId,
        kind: "entire-floor-zone",
        empty,
        checks: candidate.checks,
      });
      if (
        !empty ||
        !candidate.checks.boundary ||
        !candidate.checks.height ||
        !candidate.checks.collision ||
        candidate.checks.storageCondition === "MISMATCH"
      )
        continue;
      candidates.push({ ...candidate, ...zone });
      if (candidates.length === 2) break;
    }
  }
  const report = {
    checkedAt: new Date().toISOString(),
    warehouseId: fixture.warehouseId,
    referencePalletId: fixture.s3.ready,
    writes: 0,
    totalCandidateCount: result.value.candidates.length,
    positionCandidateCount: positioned.length,
    floorCandidates: result.value.candidates
      .filter((c) => !c.supportPositionId && !c.supportPalletId)
      .slice(0, 3)
      .map((c) => ({
        zoneId: c.zoneId,
        locationId: c.locationId,
        locationName: c.locationName,
        xMm: c.xMm,
        yMm: c.yMm,
        rotation: c.rotation,
      })),
    inspected,
    candidates,
    selectorsVerified: false,
    limits:
      "Read-only proposal, not a reservation. Root must freshly verify exact IDs and empty/unreserved state inside its exclusive snapshot window.",
  };
  writeFileSync(
    "output/ui-loop/s3/destination-proposal.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  if (candidates.length) {
    const candidate = candidates[0];
    const refusals = [];
    await page.routeWebSocket(
      /(?:127\.0\.0\.1|localhost):3370\/api\//,
      (ws) => {
        const server = ws.connectToServer();
        ws.onMessage((message) => {
          if (JSON.parse(message).type === "Mutation") {
            refusals.push("Unexpected mutation refused");
            ws.close();
          } else server.send(message);
        });
        server.onMessage((message) => ws.send(message));
      },
    );
    await page.goto(
      `${base}/en/finished-goods/pallets/${fixture.s3.ready}/storage`,
    );
    await page
      .getByRole("textbox", { name: "Search storage locations", exact: true })
      .fill(
        candidate.supportLabel ??
          candidate.supportCode ??
          candidate.locationName,
      );
    const option = page
      .getByRole("region", { name: "Location options", exact: true })
      .getByRole("button")
      .filter({ hasText: candidate.locationName })
      .filter({
        hasText:
          candidate.supportLabel ??
          candidate.supportCode ??
          candidate.locationName,
      });
    await expect(option).toHaveCount(1);
    await option.click();
    await expect(
      page.getByRole("button", { name: "Reserve this position", exact: true }),
    ).toBeEnabled();
    expect(refusals).toEqual([]);
    await page.screenshot({
      path: "output/ui-loop/s3/destination-selector.png",
      animations: "disabled",
    });
    report.selectorsVerified = true;
    report.selectorPositionId = candidate.supportPositionId;
    report.selectorDestinationKey = `${candidate.zoneId}:${candidate.supportPositionId ?? "floor"}`;
  }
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
