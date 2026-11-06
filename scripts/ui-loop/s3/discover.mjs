// Resolves existing fixture identities with read-only authenticated queries.
import { writeFileSync, lstatSync, unlinkSync } from "node:fs";
import { withSession } from "./session.mjs";
await withSession(async ({ fixture, query }) => {
  const result = await query("finishedGoods/workflow:list", {});
  if (!result.ok) throw Error("Fixture read denied");
  const { products, pallets } = result.value;
  const product = products.find((p) => p.sku === "DEMO-CARTON");
  const draftProduct = products.find((p) => p.sku === "DEMO-HOMECARE");
  const createdProduct = products.find((p) => p.sku === "DEMO-SNACK");
  if (!product || !draftProduct || !createdProduct)
    throw Error("Required seeded product missing");
  // Workflow seed assigns the draft to HOMECARE and created batch to SNACK.
  // Follow real cursor pages instead of assuming either is on the first page.
  async function findBatch(productId, lot) {
    let cursor;
    let scanCursor;
    for (let call = 0; call < 20; call++) {
      const result = await query("finishedGoods/batches:pageProductBatches", {
        productId,
        pageSize: 100,
        ...(cursor ? { cursor } : {}),
        ...(scanCursor ? { scanCursor } : {}),
      });
      if (!result.ok) throw Error(`Seeded batch read denied: ${lot}`);
      const page = result.value;
      if (page.status === "scanning") {
        scanCursor = page.scanCursor;
        continue;
      }
      if (page.status !== "ready")
        throw Error(`Seeded batch page reset: ${lot}`);
      const found = page.page.find((row) => row.batch.lot === lot);
      if (found) return found.batch._id;
      if (page.isDone) break;
      cursor = page.continueCursor;
      scanCursor = undefined;
    }
    throw Error(`Seeded batch not found within bounded pagination: ${lot}`);
  }
  async function standalone(status) {
    for (const pallet of pallets
      .filter((p) => p.status === status && p.code.startsWith("DEMO-"))
      .slice(0, 20)) {
      const detail = await query("finishedGoods/workflow:getPallet", {
        palletId: pallet._id,
        includeMoveHistory: false,
      });
      if (
        detail.ok &&
        detail.value?.placement?.mode !== "LOCATION_ONLY" &&
        !detail.value?.supportPallet &&
        !detail.value?.stackChildren?.length &&
        !detail.value?.activeMove
      )
        return pallet._id;
    }
    throw Error(`No standalone seeded ${status} unit available`);
  }
  const s3 = {
    product: product._id,
    draftProduct: draftProduct._id,
    createdProduct: createdProduct._id,
    draftBatch: await findBatch(draftProduct._id, "DEMO-R26-DRAFT"),
    createdBatch: await findBatch(createdProduct._id, "DEMO-R26-CREATED"),
    unmeasured: pallets.find((p) => p.code === "DEMO-R26-MEASURE-01")?._id,
    ready: pallets.find((p) => p.code === "DEMO-R26-PLACE-01")?._id,
    stored: await standalone("STORED"),
    reserved: await standalone("RESERVED"),
  };
  const missing = Object.entries(s3)
    .filter(([, id]) => !id)
    .map(([key]) => key);
  if (missing.length)
    throw Error(`Required fixture identities missing: ${missing.join(", ")}`);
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
