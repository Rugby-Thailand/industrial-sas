export const FG_PATH = "/finished-goods";

export const productPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/products/${encodeURIComponent(id)}?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/products/${encodeURIComponent(id)}`;

export const productPackingPath = (
  id: string,
  options: {
    readonly draft?: string;
    readonly warehouseId?: string;
  } = {},
) => {
  const query = new URLSearchParams();
  if (options.draft) query.set("draft", options.draft);
  if (options.warehouseId) query.set("warehouseId", options.warehouseId);
  return `${FG_PATH}/products/${encodeURIComponent(id)}/packing${query.size ? `?${query}` : ""}`;
};

export const unitCorrectionPath = (productId: string, unitId: string) =>
  `${productPath(productId)}?editUnit=${encodeURIComponent(unitId)}`;

export const batchPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/batches/${encodeURIComponent(id)}?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/batches/${encodeURIComponent(id)}`;

export const palletPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}`;

export const palletMovePath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/move?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/move`;

export const palletStackPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/stack?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/stack`;

export const measurePath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/measure?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/measure`;

export const storagePath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/storage?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/storage`;

export function packageScanPath(
  context: { unitId?: string; batchId?: string } = {},
) {
  const query = new URLSearchParams();
  if (context.unitId) query.set("unitId", context.unitId);
  if (context.batchId) query.set("batchId", context.batchId);
  return `${FG_PATH}/packages/scan${query.size ? `?${query}` : ""}`;
}
