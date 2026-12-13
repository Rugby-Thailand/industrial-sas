import type { Doc } from "../_generated/dataModel";

type TicketPhoto = Pick<Doc<"jobTicketAssets">, "storageId" | "r2Key" | "url">;

/**
 * Whether a READY ticket photo can back a saved scan item. A Convex Storage
 * photo needs its stored url, and an item `imageUrl` must equal it. An R2
 * photo (`r2Key`, no storageId) has no lasting url, so the item must send no
 * `imageUrl` at all: refusing it means a signed link or a client-chosen URL is
 * never stored on a scan.
 */
export function attachableTicketPhoto(
  asset: TicketPhoto,
  itemImageUrl: string | undefined,
): boolean {
  if (asset.r2Key) return !asset.storageId && !itemImageUrl;
  return (
    Boolean(asset.storageId && asset.url) &&
    (!itemImageUrl || itemImageUrl === asset.url)
  );
}

/** The `imageUrl` a scan stores for its photo; R2 scans keep only `imageAssetId`. */
export function savedScanImageUrl(asset: TicketPhoto): string | undefined {
  return asset.r2Key ? undefined : asset.url;
}
