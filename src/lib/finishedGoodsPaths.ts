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

export const batchPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/batches/${encodeURIComponent(id)}?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/batches/${encodeURIComponent(id)}`;

export function finishedGoodsAtLocationPath(
  warehouseId: string,
  location: {
    readonly locationId: string;
    readonly code: string;
    readonly supportPositionId?: string;
  },
): string {
  const query = new URLSearchParams({
    fg: JSON.stringify({
      tab: "pallets",
      location: {
        warehouseId,
        locationId: location.locationId,
        code: location.code,
        ...(location.supportPositionId
          ? { supportPositionId: location.supportPositionId }
          : {}),
      },
    }),
  });
  return `${FG_PATH}?${query}`;
}
