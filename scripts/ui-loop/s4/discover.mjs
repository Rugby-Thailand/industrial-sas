// Read fixture layout identities only; no mutations or reseeding.
import { makeFunctionReference } from "convex/server";
import { lstatSync, unlinkSync, writeFileSync } from "node:fs";
import { withLocalSession, fixture } from "./local-session.mjs";
await withLocalSession(async ({ convex, page }) => {
  await page.locator("main article").first().waitFor();
  const selected = await page.locator("main article").evaluateAll((rows) =>
    rows
      .map((row) => ({
        code: row.querySelector("a span")?.textContent,
        buildingId: row
          .querySelector("a")
          ?.getAttribute("href")
          ?.split("/")
          .at(-1),
      }))
      .filter((row) =>
        ["DEMO-ANNEX", "LOCAL-DRAFT", "PAGINATION-0001"].includes(row.code),
      ),
  );
  if (!selected.some((b) => b.buildingId === fixture.buildingId))
    selected.push({
      code: fixture.buildingCode,
      buildingId: fixture.buildingId,
    });
  const details = [];
  for (const b of selected) {
    const result = await convex.query(
      makeFunctionReference("storageLayouts/catalogue:getStorageBuilding"),
      { warehouseId: fixture.warehouseId, buildingId: b.buildingId },
    );
    if (result.ok) details.push(result.value);
  }
  writeFileSync(
    "output/ui-loop/s4/fixture-layouts.json",
    JSON.stringify(details, null, 2) + "\n",
  );
  writeFileSync(
    "output/ui-loop/s4/catalogue.aria.yml",
    await page.locator("body").ariaSnapshot(),
  );
  const main = details.find(
    (d) => d.building?.buildingId === fixture.buildingId,
  );
  const draft = details.find((d) => d.building?.code === "LOCAL-DRAFT");
  const empty = details.find((d) => d.building?.code === "PAGINATION-0001");
  const zones = main?.floors.find((f) => f.floorNumber === 1)?.storageZones;
  const occupied = zones?.find((z) => z.code === "DEMO-ANNEX-F01-Z01");
  const vacant = zones?.find((z) => z.code === "DEMO-ANNEX-F01-Z03");
  if (!draft || !empty || !occupied || !vacant || vacant.placements.length)
    throw Error("The expected Stage 4 fixture profiles were not discovered");
  // Detach only this worktree's ignored link; never write the shared fixture.
  const fixturePath = "output/local-test-data.json";
  if (lstatSync(fixturePath).isSymbolicLink()) unlinkSync(fixturePath);
  writeFileSync(
    fixturePath,
    JSON.stringify(
      {
        ...fixture,
        stage4: {
          draftBuildingId: draft.building.buildingId,
          emptyBuildingId: empty.building.buildingId,
          occupiedZoneId: occupied.zoneId,
          occupiedZoneCode: occupied.code,
          occupiedZoneLabel: occupied.label,
          unoccupiedZoneId: vacant.zoneId,
          unoccupiedZoneCode: vacant.code,
        },
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    JSON.stringify(
      details.map((d) => ({
        code: d.building?.code,
        id: d.building?.buildingId,
        status: d.building?.status,
        floors: d.floors?.map((f) => ({
          floor: f.floorNumber,
          zones: f.storageZones.map((z) => ({
            code: z.code,
            id: z.zoneId,
            mode: z.mode,
            placements: z.placements.length,
            positions: z.positions.length,
          })),
        })),
      })),
      null,
      2,
    ),
  );
});
