import next from "eslint-config-next";
import tseslint from "typescript-eslint";

// Plugins bundled by eslint-config-next, reused for the few rules Oxlint lacks.
const nextPlugins = Object.assign({}, ...next.map((c) => c.plugins ?? {}));
const nextGlobals = Object.assign(
  {},
  ...next.map((c) => c.languageOptions?.globals ?? {}),
);

const publicBuilders = [
  "query",
  "mutation",
  "action",
  "httpAction",
  "queryGeneric",
  "mutationGeneric",
  "actionGeneric",
  "httpActionGeneric",
];
const rawBuilders = (allowed = []) => [
  "error",
  {
    patterns: [
      {
        // `/./` and `//` resolve to the same module; module-boundaries normalizes the rest.
        regex:
          "^(?:convex/server|(?:.*[/])?_generated(?:/+\\.)*/+server(?:\\.js)?)$",
        importNames: publicBuilders.filter((name) => !allowed.includes(name)),
        allowTypeImports: true,
        message: "Use tenant wrappers for public Convex functions.",
      },
    ],
  },
];
const dropdowns = {
  patterns: [
    {
      group: [
        "**/ui/select",
        "./select",
        "../select",
        "@radix-ui/react-select",
      ],
      message: "Use SelectControl for application dropdowns.",
    },
  ],
  paths: [
    {
      name: "radix-ui",
      importNames: ["Select"],
      message: "Use SelectControl for application dropdowns.",
    },
  ],
};
const guide = "See docs/design/component-lookup.md.";
// Features page through the shared footers, never the raw primitive.
const pagination = {
  group: ["**/ui/pagination"],
  message: `Use CursorPagination, or PaginationFooter with PageSizeSelect, from @/components/system. ${guide}`,
};
const featureDropdowns = {
  ...dropdowns,
  patterns: [...dropdowns.patterns, pagination],
};
const frontendImports = ({ entry, dropdown = true, feature = false } = {}) => [
  "error",
  {
    paths: dropdown ? dropdowns.paths : [],
    patterns: [
      ...(dropdown ? dropdowns.patterns : []),
      ...(feature ? [pagination] : []),
      {
        regex: `(?:^|/)jobScan(?:$|/${entry ? `(?!${entry}(?:\\.[jt]sx?)?$)` : ""})`,
        message:
          "Job-scan internals are private; share domain rules through convex/model.",
      },
    ],
  },
];

// Each list names today's exact offenders. Migrate a file, then delete its
// entry; ui-reuse-lint.integration.test.ts fails while an entry is stale.
export const legacyRawTables = [
  "src/components/storageLayouts/FloorLocationTable.tsx",
  "src/components/storageLayouts/FloorWorkspaceLocationList.tsx",
  "src/features/aiUsage/UsageTable.tsx",
  "src/features/finishedGoods/PackingScreen.tsx",
  "src/features/hr/ReviewDetail.tsx",
  "src/features/hr/ShiftsRoster.tsx",
  "src/features/purchasing/PurchaseOrderDetail.tsx",
  "src/features/purchasing/ReceivingQueues.tsx",
  "src/features/storageLayouts/BuildingAreaDetails.tsx",
  "src/features/storageLayouts/StorageLocationCatalogue.tsx",
];
export const legacyFeaturePagers = [
  "src/features/customerLine/lineShared.tsx",
  "src/features/hr/AnnouncementsScreen.tsx",
  "src/features/hr/HrPagedList.tsx",
  "src/features/purchasing/QueuePagination.tsx",
];
const nativeSelect = {
  selector: "JSXOpeningElement[name.name='select']",
  message: "Use SelectControl instead of a native <select> element.",
};
const rawTable = {
  selector: "JSXOpeningElement[name.name='table']",
  message: `Use Table from @/components/ui/table; wrap a wide one in TableScroller with <Table scroll={false}>. ${guide}`,
};
const pagerName = "/^(?:[A-Z]\\w*)?(?:Pager|Pagination)$/";
const pagerMessage = `Use CursorPagination, or PaginationFooter with PageSizeSelect, from @/components/system instead of a feature pager. ${guide}`;
// Components only: plain functions, or memo()/forwardRef() wrappers.
const componentWrapper = "/^(?:memo|forwardRef)$/";
const featurePager = [
  `FunctionDeclaration[id.name=${pagerName}]`,
  `VariableDeclarator[id.name=${pagerName}][init.type=/^(?:ArrowFunctionExpression|FunctionExpression)$/]`,
  `VariableDeclarator[id.name=${pagerName}][init.callee.name=${componentWrapper}]`,
  `VariableDeclarator[id.name=${pagerName}][init.callee.property.name=${componentWrapper}]`,
].map((selector) => ({ selector, message: pagerMessage }));
// Flat config replaces the whole option list, so every override restates
// the selectors that still apply to its files.
const restrictedSyntax = (...selectors) => ["error", ...selectors.flat()];
const isFeature = (file) => file.startsWith("src/features/");
// ESLint rejects `files: []`, so an override disappears once its allowlist empties.
export const allowlistOverride = (files, selectors) =>
  files.length
    ? [
        {
          files,
          rules: { "no-restricted-syntax": restrictedSyntax(...selectors) },
        },
      ]
    : [];

/**
 * Slim flat ESLint configuration for project-specific custom rules.
 *
 * Standard JS/TS/React/React-Hooks/JSX-A11y/Import/Next.js lint rules are
 * enforced by Oxlint (`.oxlintrc.json`). ESLint owns only the custom
 * architecture and boundary rules that Oxlint cannot replace.
 */
export default tseslint.config(
  {
    ignores: [
      ".cache/**",
      // Local scratch and nested checkouts are not maintained project inputs.
      ".claude/worktrees/**",
      ".claude-worktrees/**",
      "tmp/**",
      "temp/**",
      ".next-build/**",
      ".next/**",
      ".next-preview/**",
      ".next-loop/**",
      // The dedicated Playwright build directories (see playwright.config.ts).
      ".next-e2e/**",
      ".next-e2e-preview/**",
      ".next-storage-verify/**",
      "out/**",
      // Local captures, generated files, and source snapshots from audits.
      "output/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
      "convex/_generated/**",
    ],
  },
  {
    files: ["**/*.{js,jsx,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
  },
  {
    // Oxlint has no equivalent for these (oxc unsupported-rules inventory),
    // nor for typeof-only usage in @typescript-eslint/no-unused-vars.
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    plugins: {
      react: nextPlugins.react,
      "react-hooks": nextPlugins["react-hooks"],
      "@next/next": nextPlugins["@next/next"],
    },
    languageOptions: { globals: nextGlobals },
    settings: { react: { version: "detect" } },
    rules: {
      "react/no-deprecated": "error",
      "react-hooks/config": "error",
      "react-hooks/gating": "error",
      "@next/next/no-location-assign-relative-destination": "error",
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": restrictedSyntax(nativeSelect, rawTable) },
  },
  {
    files: ["src/features/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": restrictedSyntax(
        nativeSelect,
        rawTable,
        featurePager,
      ),
    },
  },
  {
    files: [
      "src/components/ui/table.tsx",
      ...legacyRawTables.filter((file) => !isFeature(file)),
    ],
    rules: { "no-restricted-syntax": restrictedSyntax(nativeSelect) },
  },
  ...allowlistOverride(legacyRawTables.filter(isFeature), [
    nativeSelect,
    featurePager,
  ]),
  ...allowlistOverride(legacyFeaturePagers, [nativeSelect, rawTable]),
  {
    files: ["convex/**/*.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": rawBuilders() },
  },
  {
    files: ["convex/lib/tenantFunctions.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders([
        "queryGeneric",
        "mutationGeneric",
        "actionGeneric",
      ]),
    },
  },
  {
    files: ["convex/lib/clerkWebhook.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders([
        "httpActionGeneric",
      ]),
    },
  },
  {
    files: ["convex/customerLine/transport.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders(["action"]),
    },
  },
  {
    files: ["convex/customerLine/transportWebhook.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders(["httpAction"]),
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: { "@typescript-eslint/no-restricted-imports": ["error", dropdowns] },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: { "@typescript-eslint/no-restricted-imports": frontendImports() },
  },
  {
    files: ["src/features/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports({
        feature: true,
      }),
    },
  },
  {
    files: [
      "src/components/ui/SelectControl.tsx",
      "src/components/ui/select.tsx",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports({
        dropdown: false,
      }),
    },
  },
  {
    files: ["src/features/finishedGoods/jobScan/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", featureDropdowns],
    },
  },
  {
    // Both catalogues use the same read-only entry into the job-scan picker.
    files: [
      "src/features/storageLayouts/StorageLocationCatalogue.tsx",
      "src/features/finishedGoods/FinishedGoodsCatalogue.tsx",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports({
        entry: "WarehouseLocationLookup",
        feature: true,
      }),
    },
  },
  ...["JobScanScreen", "JobScanRecords"].map((entry, index) => ({
    // Literal brackets in the app directory are escaped in minimatch patterns.
    files: [
      `src/app/\\[locale\\]/(desktop)/finished-goods/scan/${index ? "records/" : ""}page.tsx`,
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports({ entry }),
    },
  })),
);
