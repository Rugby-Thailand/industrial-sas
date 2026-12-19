import type { ResponseHeader } from "./securityHeaders";

const cacheControl = (value: string): ResponseHeader[] => [
  { key: "Cache-Control", value },
];

/**
 * Next serves `public/` files with `max-age=0, must-revalidate`, so every page
 * load revalidates them. Brand files change rarely; the barcode decoder's name
 * carries its content hash, so a new binary always arrives at a new URL.
 */
export function staticAssetCacheHeaders() {
  const daily = cacheControl(
    "public, max-age=86400, stale-while-revalidate=604800",
  );
  return [
    {
      source: "/barcode/:file(zxing_reader\\.[0-9a-f]+\\.wasm)",
      headers: cacheControl("public, max-age=31536000, immutable"),
    },
    { source: "/icons/:file*", headers: daily },
    { source: "/:file(favicon\\.ico|manifest\\.webmanifest)", headers: daily },
  ];
}
