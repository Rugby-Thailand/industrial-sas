// Fresh job tickets for the scenes that need one already saved.
let last = 0;

/** A Job No. no earlier recording used: FO plus the time in seconds. */
export function newOrder() {
  last = Math.max(last + 1, Math.floor(Date.now() / 1000) % 1_000_000);
  return `FO${String(last).padStart(6, "0")}`;
}

const day = (offset) =>
  new Date(Date.now() + 7 * 3600_000 + offset * 864e5)
    .toISOString()
    .slice(0, 10);

export const value = (result) => result?.value ?? result;

/** Every active storage zone, with its building's name. */
export async function zones({ convex, warehouseId }) {
  const buildings = value(
    await convex.query("storageLayouts/catalogue:listStorageBuildings", {
      warehouseId,
    }),
  );
  const found = [];
  for (const { buildingId } of buildings)
    for (const floor of value(
      await convex.query("storageLayouts/catalogue:getStorageBuilding", {
        warehouseId,
        buildingId,
      }),
    ).floors)
      found.push(...floor.storageZones);
  return found;
}

/** Saves one ticket straight to the database and returns its Job No. */
export async function saveJob(
  session,
  {
    zone,
    part,
    customer = "บริษัท อรุณมินิมาร์ท จำกัด",
    quantity = 120,
    dueIn = 3,
  },
) {
  const { convex, warehouseId } = session;
  const place = zone
    ? (await zones(session)).find((row) => zone.test(row.label))
    : undefined;
  if (zone && !place) throw new Error(`No storage zone matches ${zone}`);
  const factoryOrder = newOrder();
  const saved = value(
    await convex.mutation("finishedGoods/jobScans:saveJobScans", {
      warehouseId,
      requestId: `how-to-${factoryOrder}-${Date.now()}`,
      locationText: place?.code ?? "หน้าลิฟต์",
      ...(place ? { location: { zoneId: place.zoneId } } : {}),
      items: [
        {
          factoryOrder,
          productBarcodeText: "8850999400024",
          partName: part,
          customer,
          quantity,
          storageFormat: "PALLET",
          source: "MANUAL",
          manufacturingDate: day(-1),
          deliveryDate: day(dueIn),
        },
      ],
    }),
  );
  if (saved?.ok === false || saved?.written === false)
    throw new Error(`Job not saved: ${JSON.stringify(saved)}`);
  return factoryOrder;
}
