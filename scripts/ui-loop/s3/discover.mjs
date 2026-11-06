// Resolves existing fixture identities with read-only authenticated queries.
import { writeFileSync, lstatSync, unlinkSync } from "node:fs";
import { withSession } from "./session.mjs";
await withSession(async ({ fixture, query, page }) => {
  const result = await query("finishedGoods/workflow:list", {});
  if (!result.ok) throw Error("Fixture read denied");
  const { products, pallets } = result.value;
  const product = products.find((p) => p.sku === "DEMO-CARTON");
  const batches = await query("finishedGoods/batches:pageProductBatches", {
    productId: product._id,
    pageSize: 20,
  });
  if (!batches.ok || batches.value.status !== "ready")
    throw Error("Seeded batches not ready");
  const s3 = {
    product: product._id,
    draftBatch: batches.value.page.find((p) => p.batch.lot === "DEMO-R26-DRAFT")
      ?.batch._id,
    createdBatch: batches.value.page.find(
      (p) => p.batch.lot === "DEMO-R26-CREATED",
    )?.batch._id,
    unmeasured: pallets.find((p) => p.code === "DEMO-R26-MEASURE-01")?._id,
    ready: pallets.find((p) => p.code === "DEMO-R26-PLACE-01")?._id,
    stored: pallets.find(
      (p) =>
        p.status === "STORED" &&
        p.code.startsWith("DEMO-") &&
        !p.supportPalletId,
    )?._id,
    reserved: pallets.find(
      (p) => p.status === "RESERVED" && p.code.startsWith("DEMO-"),
    )?._id,
  };
  if (Object.values(s3).some((x) => !x))
    throw Error("Required fixture identity missing");
  const path = "output/local-test-data.json";
  if (lstatSync(path).isSymbolicLink()) unlinkSync(path);
  writeFileSync(path, JSON.stringify({ ...fixture, s3 }, null, 2) + "\n");
  writeFileSync(
    "output/ui-loop/s3/loop-0/fixture-resolution.json",
    JSON.stringify(
      {
        resolvedAt: new Date().toISOString(),
        s3,
        pallets: pallets
          .filter((p) => Object.values(s3).includes(p._id))
          .map((p) => ({ id: p._id, code: p.code, status: p.status })),
        writes: 0,
      },
      null,
      2,
    ) + "\n",
  );
  console.log("Resolved Stage 3 fixture identities; no backend writes.");
});
