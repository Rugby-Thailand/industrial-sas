import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { expect, it } from "vitest";

import { staticAssetCacheHeaders } from "./staticAssetCaching";

const cacheControl = async (path: string) =>
  (
    await unstable_getResponseFromNextConfig({
      url: `https://app.test${path}`,
      nextConfig: { headers: async () => staticAssetCacheHeaders() },
    })
  ).headers.get("cache-control");

it.each([
  [
    "/barcode/zxing_reader.aecc1876.wasm",
    "public, max-age=31536000, immutable",
  ],
  ["/icons/mark.svg", "public, max-age=86400, stale-while-revalidate=604800"],
  ["/favicon.ico", "public, max-age=86400, stale-while-revalidate=604800"],
  [
    "/manifest.webmanifest",
    "public, max-age=86400, stale-while-revalidate=604800",
  ],
  ["/barcode/README.md", null],
  ["/barcode/zxing_reader.wasm", null],
  ["/th/dashboard", null],
])("caches %s with %s", async (path, expected) => {
  expect(await cacheControl(path)).toBe(expected);
});
