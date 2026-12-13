import type { Doc, Id } from "../_generated/dataModel";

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

/**
 * The photo fields of a `listJobScans` row. Convex Storage photos carry their
 * stored `imageUrl`; legacy UploadThing URLs are hidden. R2 photos carry
 * `photoAssetId` instead, which the client signs with `signTicketPhotoUrls`,
 * and `photoThumbhash` when the upload sent one, for a placeholder while the
 * thumbnail loads. A row never holds a signed link, so the list stays a
 * cacheable query.
 */
export function jobScanPhotoFields(
  scan: {
    readonly imageAssetId?: Id<"jobTicketAssets">;
    readonly imageUrl?: string;
  },
  asset: Pick<
    Doc<"jobTicketAssets">,
    "storageId" | "r2Key" | "thumbhash"
  > | null,
): {
  readonly imageUrl: string | undefined;
  readonly photoAssetId?: Id<"jobTicketAssets">;
  readonly photoThumbhash?: string;
} {
  if (scan.imageAssetId && asset?.r2Key)
    return {
      imageUrl: undefined,
      photoAssetId: scan.imageAssetId,
      ...(asset.thumbhash ? { photoThumbhash: asset.thumbhash } : {}),
    };
  return {
    imageUrl:
      !scan.imageAssetId || asset?.storageId ? scan.imageUrl : undefined,
  };
}
