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
const frontendImports = (entry, dropdown = true) => [
  "error",
  {
    paths: dropdown ? dropdowns.paths : [],
    patterns: [
      ...(dropdown ? dropdowns.patterns : []),
      {
        regex: `(?:^|/)jobScan(?:$|/${entry ? `(?!${entry}(?:\\.[jt]sx?)?$)` : ""})`,
        message:
          "Job-scan internals are private; share domain rules through convex/model.",
      },
    ],
  },
];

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
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name='select']",
          message: "Use SelectControl instead of a native <select> element.",
        },
      ],
    },
  },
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
    files: ["convex/finishedGoods/attachments.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders(["mutation"]),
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
    files: [
      "src/components/ui/SelectControl.tsx",
      "src/components/ui/select.tsx",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports(
        undefined,
        false,
      ),
    },
  },
  {
    files: ["src/features/finishedGoods/jobScan/**/*.{ts,tsx}"],
    rules: { "@typescript-eslint/no-restricted-imports": ["error", dropdowns] },
  },
  {
    // Both catalogues use the same read-only entry into the job-scan picker.
    files: [
      "src/features/storageLayouts/StorageLocationCatalogue.tsx",
      "src/features/finishedGoods/FinishedGoodsCatalogue.tsx",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports(
        "WarehouseLocationLookup",
      ),
    },
  },
  ...["JobScanScreen", "JobScanRecords"].map((entry, index) => ({
    // Literal brackets in the app directory are escaped in minimatch patterns.
    files: [
      `src/app/\\[locale\\]/(desktop)/finished-goods/scan/${index ? "records/" : ""}page.tsx`,
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports(entry),
    },
  })),
);
