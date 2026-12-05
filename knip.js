import contract from "./tests/fixtures/public-function-contract.json" with { type: "json" };

const js = "{js,jsx,cjs,mjs,ts,tsx,cts,mts}";
const appFiles =
  "{page,layout,route,template,default,loading,error,global-error,not-found,global-not-found,forbidden,unauthorized,middleware,proxy,instrumentation,instrumentation-client,manifest,robots,sitemap,icon,apple-icon,opengraph-image,twitter-image}";
const registrations = [
  ...new Set(Object.keys(contract).map((name) => name.split(":")[0])),
].map((module) => `convex/${module}.ts`);

/** @type {import("knip").KnipConfig} */
const config = {
  // The stock plugin treats every Convex helper as an entry. This inventory
  // is checked against real registrations by the public contract suite.
  convex: false,
  next: { config: ["next.config.ts", "scripts/*-preview/next.config.ts"] },
  // The HR local config needs an active sandbox at import time. Its files
  // are explicit entries below, so the report needs no local deployment.
  playwright: {
    config: ["playwright.config.ts", "playwright.!(hr-local).config.ts"],
  },
  // These dependencies are loaded from CSS or through the native checker.
  ignoreDependencies: ["tw-animate-css", "shadcn", "@typescript/native"],
  entry: [
    ...registrations,
    "convex/{http,crons,schema,auth.config,convex.config}.ts",
    `src/app/**/${appFiles}.${js}`,
    `{,src/}{middleware,proxy,instrumentation,instrumentation-client}.${js}`,
    `scripts/*.${js}`,
    `scripts/{ci,git-hooks,operations,performance,product-barcode-benchmark,tech-radar,topgold-scan-benchmark,ui-loop}/*.${js}`,
    `scripts/release/*.${js}`,
    `scripts/*-preview/{main,capture,vite.config,next.config,postcss.config,adapters,synthetic,*Stub}.${js}`,
    `scripts/*-preview/app/**/${appFiles}.${js}`,
    // Preview alias targets and browser scripts loaded through HTML or URLs.
    `scripts/{ai-usage,system-audit}-preview/stubs/{clerk,convex-react,hr,i18n-navigation,intl-server,next-navigation,workspace}.${js}`,
    `scripts/topgold-scan-benchmark/{display,kiro,mobile}/{analyze,device,device-model-tests,device-server,device-smoke,display,drive,runner,server,*.worker}.${js}`,
    `{src,convex,scripts,tests}/**/*.{test,spec}.${js}`,
    `{vitest,playwright,playwright.*}.config.${js}`,
    "tests/e2e/hr-local/{setup,reporter}.ts",
    "tests/fixtures/job-ticket-jpeg-baseline.ts",
  ],
  project: [
    `{src,convex,shared,scripts,tests}/**/*.${js}`,
    "src/**/*.css",
    `*.${js}`,
    "!convex/_generated/**",
  ],
};

export default config;
