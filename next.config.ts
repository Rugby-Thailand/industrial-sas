import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";
import path from "node:path";
import { withSentryConfig } from "@sentry/nextjs/config";

import { BARCODE_WASM_PATH } from "./src/features/finishedGoods/barcodeWasm";
import { LOCALES } from "./src/i18n/routing";
import {
  driverPageHeaders,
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
  },
  typescript: {
    // Trusted CI runs the same pinned TypeScript 6 checker as a required lane.
    // Local/default builds retain Next's own check; only exact CI opt-in skips it.
    ignoreBuildErrors: process.env.CI_EXTERNAL_TYPECHECK === "1",
  },

  webpack(config, { dev }) {
    if (dev) {
      // Recording frames and review notes must not re-emit chunks during refresh.
      // Preserve Next's existing node_modules/.git/.next exclusions.
      const previous = config.watchOptions?.ignored;
      const root = process.cwd().replaceAll(path.sep, "/");
      const folders = ["artifacts", ".cache"];
      const ignored =
        previous instanceof RegExp
          ? new RegExp(
              `${previous.source}|^(?:${folders
                .map((folder) =>
                  `${root}/${folder}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
                )
                .join("|")})(?:/|$)`,
              previous.flags,
            )
          : [
              ...(Array.isArray(previous)
                ? previous
                : previous
                  ? [previous]
                  : []),
              ...folders.map((folder) => `${root}/${folder}/**`),
            ];
      config.watchOptions = { ...config.watchOptions, ignored };
    }
    return config;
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
