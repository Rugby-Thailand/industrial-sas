import { builtinRules } from "eslint/use-at-your-own-risk";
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
  message: `Use CursorPagination, LocalPagination, or PaginationFooter with PageSizeSelect, from @/components/system. ${guide}`,
};
// Reads go through the keep-alive wrapper, so Back finds a recent page warm.
const liveQuery = {
  name: "convex/react",
  importNames: ["useQuery"],
  message:
    "Import useQuery from @/lib/convex/react: it keeps recent reads warm for Back.",
};
const featureDropdowns = {
  ...dropdowns,
  paths: [...dropdowns.paths, liveQuery],
  patterns: [...dropdowns.patterns, pagination],
};
const frontendImports = ({
  entry,
  dropdown = true,
  feature = false,
  wrapper = false,
} = {}) => [
  "error",
  {
    paths: [
      ...(dropdown ? dropdowns.paths : []),
      ...(wrapper ? [] : [liveQuery]),
    ],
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
export const legacyRawTables = [];
export const legacyFeaturePagers = [];
// Reviewed raw colours that stay, each with its reason in docs/design/colors.md.
export const rawColourExceptions = [
  // Renders without the app stylesheet, so it copies the light and dark
  // tokens (theme-contrast.test.ts keeps them equal).
  "src/app/global-error.tsx",
  // Overlay controls draw on live camera video in every theme.
  "src/features/finishedGoods/CameraFrame.tsx",
];
const nativeSelect = {
  selector: "JSXOpeningElement[name.name='select']",
  message: "Use SelectControl instead of a native <select> element.",
};
const rawTable = {
  selector: "JSXOpeningElement[name.name='table']",
  message: `Use Table from @/components/ui/table; wrap a wide one in TableScroller with <Table scroll={false}>. ${guide}`,
};
const rawTextarea = {
  selector: "JSXOpeningElement[name.name='textarea']",
  message: `Use Textarea from @/components/ui/textarea. ${guide}`,
};
const rawTabs = {
  selector: "JSXAttribute[name.name='role'][value.value='tablist']",
  message: `Use TabList from @/components/ui/Tabs; its arrow keys and panel links are shared. ${guide}`,
};
// Selectors for all of src; a primitive drops only its own.
const everywhere = [nativeSelect, rawTable, rawTextarea, rawTabs];
const pagerName = "/^(?:[A-Z]\\w*)?(?:Pager|Pagination)$/";
const pagerMessage = `Use CursorPagination, LocalPagination, or PaginationFooter with PageSizeSelect, from @/components/system instead of a feature pager. ${guide}`;
// Components only: plain functions, or memo()/forwardRef() wrappers.
const componentWrapper = "/^(?:memo|forwardRef)$/";
const featurePager = [
  `FunctionDeclaration[id.name=${pagerName}]`,
  `VariableDeclarator[id.name=${pagerName}][init.type=/^(?:ArrowFunctionExpression|FunctionExpression)$/]`,
  `VariableDeclarator[id.name=${pagerName}][init.callee.name=${componentWrapper}]`,
  `VariableDeclarator[id.name=${pagerName}][init.callee.property.name=${componentWrapper}]`,
].map((selector) => ({ selector, message: pagerMessage }));
// Tailwind palette classes (dark:bg-blue-600/80) and arbitrary colours
// (bg-[#0d1117], shadow-[0_0_0_1px_#fff]); token names such as
// bg-data-neutral carry no palette step.
const hex = String.raw`#(?:[\da-fA-F]{3,4}|[\da-fA-F]{6}|[\da-fA-F]{8})`;
const colourFunction = String.raw`(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(`;
const colourUtility = String.raw`(?:bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|fill|stroke|from|via|to|outline|decoration|divide|shadow|accent|caret|placeholder)`;
const palette =
  "slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const colourClass = String.raw`\b${colourUtility}-(?:(?:${palette})-\d{2,3}\b|\[[^\]\s]*(?:${hex}(?![\w-])|${colourFunction}))`;
// A string that is only a colour ("#1d4ed8", fill="#fff"), or a colour in
// inline CSS (`--canvas: #f3f5f7;`). Fragments (#main) and issue numbers
// (See #310) are not whole values.
const colourValue = String.raw`^(?:${hex}$|${colourFunction})|(?:--[\w-]+|color|background|fill|stroke|border|outline|shadow)[\w-]*\s*:\s*(?:${hex}(?![\w-])|${colourFunction})`;
const rawColour = ["Literal[value", "TemplateElement[value.raw"].map(
  (node) => ({
    selector: `${node}=/${colourClass}|${colourValue}/]`,
    message:
      "Use a colour token (bg-data-1, text-warning, fill-occupancy-2…), not a raw colour. See docs/design/colors.md.",
  }),
);
export const rawListExceptions = [
  "src/components/ui/DescriptionList.tsx",
  "src/components/ui/StatStrip.tsx",
  "src/features/customers/CustomerTable.tsx",
  "src/features/hr/person/FactRows.tsx",
  "src/features/inventoryDashboard/widgets/stats.tsx",
  "src/features/purchasing/PurchaseOrderDetail.tsx",
];
export const rawDetailsExceptions = [
  "src/features/storageLayouts/StorageCatalogueFilterControls.tsx",
  "src/features/storageLayouts/StorageLocationCatalogue.tsx",
];
// Shared parts that a feature must not redraw. Each is the core rule under its
// own name, so one allowlist never switches off another guard.
const reuse = {
  "no-raw-list": {
    selector: 'JSXOpeningElement[name.name="dl"]',
    message: `Use DescriptionList for labelled facts, StatStrip for headline figures or ChangeList for before and after. ${guide}`,
    // Drawn around controls, a chart key, a canvas or a money column.
    ignores: rawListExceptions,
  },
  "no-raw-details": {
    selector: 'JSXOpeningElement[name.name="details"]',
    message: `Use Disclosure from @/components/ui/Disclosure instead of <details>. ${guide}`,
    ignores: rawDetailsExceptions,
  },
  "no-raw-copy": {
    selector:
      'CallExpression[callee.object.property.name="clipboard"][callee.property.name="writeText"]',
    message: `Use CopyButton from @/components/ui/CopyButton; it also handles a refused clipboard. ${guide}`,
    ignores: ["src/components/ui/CopyButton.tsx"],
  },
  "no-raw-contact": {
    selector:
      ":matches(Literal[value=/^(?:tel|mailto):/i], TemplateElement[value.raw=/^(?:tel|mailto):/i])",
    message: `Use PhoneLink or EmailLink from @/components/ui/ContactLink; a phone extension must not be dialled. ${guide}`,
    // The public pages print one fixed, known address in running text.
    ignores: ["src/lib/contactLinks.ts", "src/app/*/(public)/**"],
  },
  "no-raw-text-link": {
    selector:
      'JSXOpeningElement[name.name="Link"] > JSXAttribute[name.name="className"] > Literal[value=/^(?!.*\\bborder\\b)(?=.*\\bmin-h-touch\\b).*(?:^|\\s)text-link\\b/]',
    message: `Use TextLink from @/components/ui/TextLink for a link drawn as text. ${guide}`,
    ignores: ["src/components/ui/TextLink.tsx"],
  },
};
const reusePlugin = {
  rules: Object.fromEntries(
    Object.keys(reuse).map((name) => [
      name,
      builtinRules.get("no-restricted-syntax"),
    ]),
  ),
};
// Flat config replaces the whole option list, so every override restates
// the selectors that still apply to its files.
const restrictedSyntax = (...selectors) => ["error", ...selectors.flat()];
const without = (own) => everywhere.filter((rule) => rule !== own);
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

// Convex keeps a query's answer until the rows it read change, but only for a
// moment once the handler has read the clock. A constructor is any call with
// "query" in its name and a handler in its definition (queryWithOrg,
// internalQuery, timeReviewQuery…); convex-registrations.integration.test.ts
// fails when a registered query is built by anything else.
const clockReads = [
  'CallExpression[callee.object.name="Date"][callee.property.name="now"]',
  'CallExpression[callee.name="Date"]',
  'NewExpression[callee.name="Date"][arguments.length=0]',
  'CallExpression[callee.object.name="Math"][callee.property.name="random"]',
  'CallExpression[callee.object.name="crypto"][callee.property.name=/^(?:randomUUID|getRandomValues)$/]',
  'CallExpression[callee.object.name="performance"][callee.property.name="now"]',
].join(", ");
const noClockInQuery = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      read: "A query that reads the clock or a random value is hardly cached and can show an old answer. Return the stored time, or take a rounded one as an optional argument. When the server must decide, add `eslint-disable-next-line {{rule}} -- reason`.",
      reason: "Say why this query may read the clock: `{{rule}} -- reason`.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    const data = { rule: context.id };
    const handlers = new Set();
    const reads = [];
    return {
      'CallExpression[callee.name=/query/i] > ObjectExpression > Property[key.name="handler"]'({
        value,
      }) {
        handlers.add(value);
        // `handler: readAll` names a function, which may be further down.
        const named = sourceCode
          .getScope(value)
          .references.find(({ identifier }) => identifier === value);
        for (const { node } of named?.resolved?.defs ?? []) handlers.add(node);
      },
      [clockReads](node) {
        reads.push(node);
      },
      "Program:exit"() {
        for (const node of reads)
          if (
            sourceCode.getAncestors(node).some((parent) => handlers.has(parent))
          )
            context.report({ node, messageId: "read", data });
        for (const { value, loc } of sourceCode.getAllComments())
          if (
            /^\s*eslint-disable/.test(value) &&
            value.includes(context.id) &&
            !/\s--\s+\S/.test(value)
          )
            context.report({ loc, messageId: "reason", data });
      },
    };
  },
};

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
    rules: { "no-restricted-syntax": restrictedSyntax(everywhere) },
  },
  {
    files: ["src/features/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": restrictedSyntax(everywhere, featurePager),
    },
  },
  ...[
    ["src/components/ui/table.tsx", rawTable],
    ["src/components/ui/textarea.tsx", rawTextarea],
    ["src/components/ui/Tabs.tsx", rawTabs],
  ].flatMap(([file, own]) => allowlistOverride([file], without(own))),
  ...allowlistOverride(
    legacyRawTables.filter((file) => !isFeature(file)),
    without(rawTable),
  ),
  ...allowlistOverride(legacyRawTables.filter(isFeature), [
    ...without(rawTable),
    featurePager,
  ]),
  ...allowlistOverride(legacyFeaturePagers, everywhere),
  {
    // The core rule under its own name: the per-file no-restricted-syntax
    // overrides above cannot drop it, and disabling one rule leaves the other.
    // Previews live in scripts/, outside src.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "**/*.test.{ts,tsx}",
      "**/*.spec.{ts,tsx}",
      ...rawColourExceptions,
    ],
    plugins: {
      colour: { rules: { "no-raw": builtinRules.get("no-restricted-syntax") } },
    },
    rules: { "colour/no-raw": ["error", ...rawColour] },
  },
  ...Object.entries(reuse).map(([name, { selector, message, ignores }]) => ({
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}", ...ignores],
    plugins: { reuse: reusePlugin },
    rules: { [`reuse/${name}`]: ["error", { selector, message }] },
  })),
  {
    files: ["convex/**/*.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": rawBuilders() },
  },
  {
    files: ["convex/**/*.ts"],
    ignores: ["**/*.test.ts"],
    // An exception goes once its read does, so exceptions can only shrink.
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { convex: { rules: { "no-clock-in-query": noClockInQuery } } },
    rules: { "convex/no-clock-in-query": "error" },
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
    files: [
      "convex/customerLine/transport.ts",
      "convex/sales/lineSending.ts",
      "convex/staffLine/transport.ts",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders(["action"]),
    },
  },
  {
    // Makes a code that nobody can guess, which only an action can.
    files: ["convex/stock/driverCodes.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders(["action"]),
    },
  },
  {
    // The same for the customer's link to a quotation.
    files: ["convex/sales/links.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders(["action"]),
    },
  },
  {
    // The customer's page, without a login.
    files: ["convex/sales/customerPage.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders([
        "mutation",
        "httpAction",
      ]),
    },
  },
  {
    // The phone of a driver, who has no login.
    files: ["convex/stock/driver.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": rawBuilders([
        "query",
        "mutation",
      ]),
    },
  },
  {
    files: [
      "convex/customerLine/openFile.ts",
      "convex/customerLine/transportWebhook.ts",
      "convex/staffLine/webhook.ts",
    ],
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
    files: ["src/lib/convex/useQuery.ts", "src/lib/convex/react.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports({
        wrapper: true,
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
  {
    // Other features read one sheet photo through the feature's own index.
    files: ["src/features/finishedGoods/index.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": frontendImports({
        entry: "sheetPhoto",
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
