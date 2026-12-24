// Fresh pallets for the scenes that store, move or ship one: seeded pallets
// would be used up by the first recording.
import { value, zones } from "./jobs.mjs";

const SIZE = { lengthMm: 1200, widthMm: 1000, heightMm: 1250, weightKg: 210 };

/** The product's ID; its SKU is in ../thai-data.mjs. */
export async function productId({ convex, warehouseId }, sku) {
  const found = value(
    await convex.query("finishedGoods/catalogue:findSku", { warehouseId, sku }),
  );
  if (!found?._id) throw new Error(`No product ${sku}`);
  return found._id;
}

/** Packs one measured pallet; with `zone`, also stores it there. */
export async function makePallet(session, { sku, quantity = 480, zone }) {
  const { convex, warehouseId } = session;
  const requestId = (step) => `how-to-${step}-${Date.now()}`;
  const write = async (name, args) => {
    const result = value(
      await convex.mutation(name, {
        warehouseId,
        requestId: requestId(name.split(":")[1]),
        ...args,
      }),
    );
    if (result?.written === false || result?.ok === false)
      throw new Error(`${name}: ${JSON.stringify(result)}`);
    return result;
  };
  const {
    palletIds: [palletId],
  } = await write("finishedGoods/batches:commitBatch", {
    productId: await productId(session, sku),
    storageFormat: "PALLET",
    lot: `L${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${String(Date.now() % 1000)}`,
    totalQuantity: quantity,
    packages: [{ quantity, ...SIZE, dimensionsChecked: true }],
  });
  const read = async () =>
    value(
      await convex.query("finishedGoods/workflow:getPallet", {
        warehouseId,
        palletId,
        includeMoveHistory: false,
      }),
    );
  if (zone) {
    const place = (await zones(session)).find((row) => zone.test(row.label));
    const { candidates } = value(
      await convex.query("finishedGoods/workflow:recommend", {
        warehouseId,
        palletId,
        view: "list",
      }),
    );
    const spot = candidates.find(
      (row) => row.zoneId === place?.zoneId && !row.supportPalletId,
    );
    if (!spot) throw new Error(`No free position in ${zone}`);
    await write("finishedGoods/workflow:reserve", {
      palletId,
      zoneId: spot.zoneId,
      ...(spot.supportPositionId
        ? { supportPositionId: spot.supportPositionId }
        : {}),
      xMm: spot.xMm,
      yMm: spot.yMm,
      rotation: spot.rotation,
    });
    await write("finishedGoods/workflow:verifyDestination", {
      palletId,
      code: place.code,
      method: "MANUAL",
    });
    await write("finishedGoods/workflow:confirmStored", { palletId });
  }
  const { pallet } = await read();
  return { id: palletId, code: pallet.code };
}
