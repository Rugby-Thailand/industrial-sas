import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

import { BARCODE_WASM_PATH } from "./src/features/finishedGoods/barcodeWasm";
import { LOCALES } from "./src/i18n/routing";
import { convexSiteOrigin } from "./src/lib/convex/siteOrigin";
import {
  driverPageHeaders,
  quotationPageHeaders,
  releaseProvenanceHeaders,
  sameOriginReferenceFrameHeaders,
  securityHeaders,
} from "./src/lib/securityHeaders";
import { staticAssetCacheHeaders } from "./src/lib/staticAssetCaching";
import { storageLayoutRedirects } from "./src/lib/storageLayoutRedirects";

// Messages compile to ICU-free data at build time, so pages ship the small
// formatter instead of the ICU parser. `t.raw` cannot read compiled messages.
// The floor languages load later in the browser, so they compile the same way.
const withNextIntl = createNextIntlPlugin({
  requestConfig: "./src/i18n/request.ts",
  experimental: {
    messages: {
      path: ["./messages", "./src/i18n/floor"],
      format: "json",
      locales: LOCALES,
      precompile: true,
    },
  },
});

const distDir = process.env.NEXT_DIST_DIR;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  reactCompiler: true,
  poweredByHeader: false,
  ...(distDir === undefined || distDir === "" ? {} : { distDir }),
  experimental: {
    // Reuse a visited dynamic page for a minute instead of rendering it again
    // on the server. Its data stays live through Convex, and Clerk refreshes
    // the router, which clears this cache, on every sign-in, sign-out and
    // organization switch.
    staleTimes: { dynamic: 60 },
    // Several dev servers run at once on one machine. Drop compiled pages from
    // memory once they are saved in .next, and compile React natively instead
    // of in about ten Babel processes. Builds keep the Babel compiler.
    turbopackMemoryEviction: "full",
    ...(process.env.NODE_ENV === "development"
      ? { turbopackRustReactCompiler: true }
      : {}),
  },
  typescript: {
    // Trusted CI runs the same pinned TypeScript 6 checker as a required lane.
    // Local/default builds retain Next's own check; only exact CI opt-in skips it.
    ignoreBuildErrors: process.env.CI_EXTERNAL_TYPECHECK === "1",
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          ...securityHeaders(process.env.NODE_ENV === "production"),
          ...releaseProvenanceHeaders(process.env.RELEASE_SHA),
        ],
      },
      {
        source: "/f1-f2-reference/:path*",
        headers: sameOriginReferenceFrameHeaders(
          process.env.NODE_ENV === "production",
        ),
      },
      // After the rule for every page, as the last value of a header counts.
      {
        source: "/driver/:path*",
        headers: [...driverPageHeaders(process.env.NEXT_PUBLIC_CONVEX_URL)],
      },
      {
        source: "/quotation/:path*",
        headers: [
          ...quotationPageHeaders(
            process.env.NEXT_PUBLIC_CONVEX_URL,
            convexSiteOrigin(),
            process.env.NODE_ENV === "production",
          ),
        ],
      },
      ...staticAssetCacheHeaders(),
    ];
  },

  async redirects() {
    return [
      // Tabs opened before the hashed filename still request the old path.
      {
        source: "/barcode/zxing_reader.wasm",
        destination: BARCODE_WASM_PATH,
        permanent: false,
      },
      ...storageLayoutRedirects(),
    ];
  },
};

const localizedConfig = withNextIntl(nextConfig);
export default process.env.SENTRY_ENABLED === "1" &&
process.env.SENTRY_AUTH_TOKEN &&
process.env.SENTRY_ORG &&
process.env.SENTRY_PROJECT
  ? withSentryConfig(localizedConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      buildTimeInstrumentation: false,
      sourcemaps: { deleteSourcemapsAfterUpload: true },
      ...(process.env.RELEASE_SHA
        ? { release: { name: process.env.RELEASE_SHA } }
        : {}),
      webpack: {
        autoInstrumentServerFunctions: false,
        autoInstrumentMiddleware: false,
        autoInstrumentAppDirectory: false,
      },
    })
  : localizedConfig;
