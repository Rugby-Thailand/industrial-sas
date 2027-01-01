/**
 * Scoped dependency-cruiser pilot for cross-file runtime import graphs.
 *
 * Uses `tsPreCompilationDeps: false` against `tsconfig.json` (`verbatimModuleSyntax: true`):
 * - Resolves `@/` path aliases without `baseUrl`.
 * - Ignores erased `import type`, `export type`, and `import("...").Type` edges.
 * - Retains runtime imports and inline `import { type X }` edges emitted under
 *   `verbatimModuleSyntax`.
 * - Excludes test files and dynamic `import()` edges so reachability checks
 *   target synchronous module graphs only.
 *
 * Convex registration ownership and ESLint import rules remain owned by
 * `module-boundaries` and ESLint.
 */

export const graphEntryPoints = [
  "src/features/purchasing",
  "src/components/shell",
  "src/app/[locale]/(desktop)/finished-goods/new/page.tsx",
  "src/app/[locale]/(desktop)/hr/employees/page.tsx",
  "src/features/customerQuotation",
];

// Root files are entry points for the deployment. Subfolders own a feature
// unless they are an existing shared or generated root.
const convexFeature = "^convex/(?!_generated/|lib/|model/)([^/]+)/";

/** @satisfies {NonNullable<import("dependency-cruiser").IConfiguration["forbidden"]>[number]} */
export const backendSeamRule = {
  name: "no-convex-feature-internals",
  severity: "error",
  from: { path: convexFeature },
  to: {
    path: convexFeature,
    pathNot: ["^convex/$1/", "^convex/[^/]+/index\\.ts$"],
  },
};

const sharedLayers = ["components", "lib", "hooks", "i18n"];
/** Frontend roots scanned for seam bypasses, with the backend's edge handling. */
export const frontendSeamRoots = [
  "src/features",
  ...sharedLayers.map((layer) => `src/${layer}`),
];

/** @satisfies {NonNullable<import("dependency-cruiser").IConfiguration["forbidden"]>} */
export const frontendSeamRules = [
  {
    name: "no-frontend-feature-internals",
    comment:
      "A frontend feature imports another feature only through its root index; move shared UI to src/components.",
    severity: "error",
    from: { path: "^src/features/([^/]+)/" },
    to: {
      path: "^src/features/",
      pathNot: ["^src/features/$1/", "^src/features/[^/]+/index\\.tsx?$"],
    },
  },
  {
    name: "no-shared-layers-importing-features",
    comment:
      "src/components, src/lib, src/hooks and src/i18n are shared by features and must not import them.",
    severity: "error",
    from: { path: `^src/(?:${sharedLayers.join("|")})/` },
    to: { path: "^src/features/" },
  },
];

/** @type {import("dependency-cruiser").IConfiguration} */
const config = {
  forbidden: [
    {
      name: "no-purchasing-circular",
      comment:
        "Purchasing feature modules must not form runtime import cycles; move pure helpers to convex/model/procurement.",
      severity: "error",
      from: { path: "^src/features/purchasing/" },
      to: { circular: true },
    },
    {
      name: "no-new-product-detail-imports",
      comment:
        "The product creation route shares the form and loads independently of the existing-product detail screen and batch ledger.",
      severity: "error",
      from: {
        path: "^src/app/\\[locale\\]/\\(desktop\\)/finished-goods/new/page\\.tsx$",
      },
      to: {
        path: "^src/features/finishedGoods/(ProductScreen|ProductBatches|BatchManager)\\.tsx$",
        reachable: true,
      },
    },
    {
      name: "no-sync-employee-editors-in-directory",
      comment:
        "The employee directory and route load the form only when it opens, and never the parts of one person's page.",
      severity: "error",
      from: {
        path: "^(src/features/hr/EmployeesScreen\\.tsx|src/app/\\[locale\\]/\\(desktop\\)/hr/employees/page\\.tsx)$",
      },
      to: {
        path: "^src/features/hr/(EmployeeEditingContent|EmployeeForm|person/Person[A-Z]\\w*)\\.tsx$",
        reachable: true,
      },
    },
    {
      name: "no-internals-on-the-customers-quotation",
      comment:
        "Strangers can read everything the customer's page of a quotation loads: nothing about costs, profits, rights or the steps of our people, no session, no reports.",
      severity: "error",
      from: { path: "^src/features/customerQuotation/" },
      to: {
        path: [
          "^convex/model/(?!sales/(links|paysEach)\\.ts$|procurement/money\\.ts$)",
          "^src/features/sales/(?!paper/)",
          "^src/features/(?!sales/|customerQuotation/)",
          "^src/lib/(auth|observability|clerkConfiguration)",
          "node_modules/@(clerk|sentry)/",
        ],
        reachable: true,
      },
    },
    {
      name: "no-shell-dashboard-hr-internals",
      comment:
        "App shell modules must use shared owners (convex/model/home/quickMenu, @/lib/quickMenuCatalog, @/lib/dateFormat) instead of Dashboard or HR feature internals.",
      severity: "error",
      from: { path: "^src/components/shell/" },
      to: { path: "^src/features/(dashboard|hr)/" },
    },
    {
      name: "no-sync-search-results-in-shell",
      comment:
        "The desktop shell and search dialog must keep SearchResults behind an on-demand dynamic import.",
      severity: "error",
      from: {
        path: "^src/components/shell/(DesktopShell|search/GlobalSearchProvider|search/SearchDialog)\\.tsx$",
      },
      to: {
        path: "^src/components/shell/search/(SearchResults|results|useAiSearch)\\.tsx?$",
        reachable: true,
      },
    },
  ],
  options: {
    doNotFollow: { path: ["node_modules", "^convex/_generated"] },
    exclude: { path: "\\.(test|spec)\\.tsx?$", dynamic: true },
    tsPreCompilationDeps: false,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"],
    },
  },
};

export default config;
