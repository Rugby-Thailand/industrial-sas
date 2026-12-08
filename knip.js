import registered from "./tests/fixtures/convex-registrations.json" with { type: "json" };

const js = "{js,jsx,cjs,mjs,ts,tsx,cts,mts}";
const appFiles =
  "{page,layout,route,template,default,loading,error,global-error,not-found,global-not-found,forbidden,unauthorized,middleware,proxy,instrumentation,instrumentation-client,manifest,robots,sitemap,icon,apple-icon,opengraph-image,twitter-image}";
const registrations = [
  ...new Set(Object.keys(registered).map((name) => name.split(":")[0])),
].map((module) => `convex/${module}.ts!`);

/** @type {import("knip").KnipConfig} */
const config = {
  // The stock plugin treats every Convex helper as an entry. This inventory
  // is checked against real registrations by the convex-registrations suite.
  convex: false,
  // The HR local config needs an active sandbox at import time. Its files
  // are explicit entries below, so the report needs no local deployment.
  playwright: {
    config: ["playwright.config.ts", "playwright.!(hr-local).config.ts"],
  },
  // These dependencies are loaded from CSS or through the native checker.
  ignoreDependencies: ["tw-animate-css", "shadcn", "@typescript/native"],
  // A trailing `!` marks shipped code for the production pass
  // (`knip --production`), which then reports code that only tests keep alive.
  entry: [
    ...registrations,
    "convex/{http,crons,schema,auth.config,convex.config}.ts!",
    `src/app/**/${appFiles}.${js}!`,
    `{,src/}{middleware,proxy,instrumentation,instrumentation-client}.${js}!`,
    // next.config.ts imports it; the production pass skips plugin configs.
    "src/lib/securityHeaders.ts!",
    `scripts/*.${js}`,
    `scripts/{ci,git-hooks}/*.${js}`,
    `scripts/*-preview/{main,capture,vite.config,adapters,synthetic,*Stub}.${js}`,
    `{src,convex,scripts,tests}/**/*.{test,spec}.${js}`,
    `{vitest,playwright,playwright.*}.config.${js}`,
    "tests/e2e/hr-local/{setup,reporter}.ts",
    "tests/fixtures/job-ticket-jpeg-baseline.ts",
  ],
  project: [
    `{src,convex,shared}/**/*.${js}!`,
    `{scripts,tests}/**/*.${js}`,
    "src/**/*.css!",
    `*.${js}`,
    // `!…!` negations apply only to the production pass.
    "!convex/_generated/**",
    "!convex/_generated/**!",
    `!{src,convex,shared}/**/*.{test,spec}.${js}!`,
  ],
};

export default config;
