import { execFile } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { cruise, type ICruiseResult } from "dependency-cruiser";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";
import { describe, expect, it } from "vitest";

import graphConfig from "../../dependency-cruiser.config.mjs";
import {
  frontendSeamRule,
  scanBackendSeams,
  scanFrontendSeams,
} from "../../scripts/ci/feature-seams.mjs";

async function cruiseWithPilotConfig(
  baseDir: string,
  targets: readonly string[],
): Promise<ICruiseResult> {
  const tsConfigPath = join(baseDir, "tsconfig.json");
  const tsConfig = extractTSConfig(tsConfigPath);
  if (!graphConfig.forbidden) {
    throw new Error(
      "Expected forbidden rules in dependency-cruiser.config.mjs.",
    );
  }
  const result = await cruise(
    [...targets],
    {
      ...graphConfig.options,
      baseDir,
      validate: true,
      tsConfig: { fileName: tsConfigPath },
      ruleSet: { forbidden: graphConfig.forbidden },
    },
    undefined,
    { tsConfig },
  );
  if (typeof result.output === "string") {
    throw new Error("Expected structured JSON cruise result.");
  }
  return result.output;
}

function withFixtureWorkspace(
  files: Readonly<Record<string, string>>,
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "depcruise-pilot-")));
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "esnext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        verbatimModuleSyntax: true,
        paths: {
          "@/*": ["./src/*"],
        },
      },
    }),
  );
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(dir, relativePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content);
  }
  return run(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

describe("scoped dependency-cruiser pilot", () => {
  it("allows a Convex feature entry and reports each private cross-feature edge", async () => {
    await withFixtureWorkspace(
      {
        "convex/customers/index.ts": 'export { value } from "./private";',
        "convex/customers/private.ts":
          "export const value = 1; export type Arg = string;",
        "convex/customers/dynamic.ts": "export const value = 2;",
        "convex/model/customer.ts": "export const value = 3;",
        "convex/finishedGoods/allowed.ts":
          'export { value } from "../customers"; export { value as model } from "../model/customer";',
        "convex/finishedGoods/blocked.ts":
          'import type { Arg } from "../customers/private"; export type T = Arg; export const load = () => import("../customers/dynamic");',
        "convex/newFeature/blocked.ts":
          'export { value } from "../customers/private";',
        "convex/staging/blocked.ts":
          'export { value } from "../customers/private";',
      },
      async (dir) => {
        expect(await scanBackendSeams(dir)).toEqual([
          "convex/finishedGoods/blocked.ts → convex/customers/dynamic.ts",
          "convex/finishedGoods/blocked.ts → convex/customers/private.ts",
          "convex/newFeature/blocked.ts → convex/customers/private.ts",
          "convex/staging/blocked.ts → convex/customers/private.ts",
        ]);
      },
    );
  });

  it("allows feature entries and shared layers but reports each frontend seam bypass", async () => {
    const shared = {
      "src/features/customers/index.ts":
        'export { CustomerPicker } from "./CustomerPicker";',
      "src/features/customers/CustomerPicker.tsx":
        "export function CustomerPicker() { return null; } export type PickerProps = { id: string };",
      "src/features/storageKit/index.tsx": 'export { QrCode } from "./QrCode";',
      "src/features/storageKit/QrCode.tsx":
        "export function QrCode() { return null; }",
      "src/components/ui/Panel.tsx": "export function Panel() { return null; }",
      "src/lib/format.ts": "export const format = (v: string) => v;",
    };
    await withFixtureWorkspace(
      {
        ...shared,
        "src/features/finishedGoods/ProductForm.tsx":
          'import { CustomerPicker } from "@/features/customers"; import { QrCode } from "../storageKit"; import { Panel } from "@/components/ui/Panel"; import { format } from "@/lib/format"; import { local } from "./local"; export const parts = [CustomerPicker, QrCode, Panel, format, local];',
        "src/features/finishedGoods/local.ts": "export const local = 1;",
        "src/app/[locale]/page.tsx":
          'export { CustomerPicker as default } from "@/features/customers/CustomerPicker";',
        "src/features/finishedGoods/ProductForm.test.tsx":
          'export { QrCode } from "@/features/storageKit/QrCode";',
      },
      async (dir) => {
        expect(await scanFrontendSeams(dir)).toEqual([]);
      },
    );
    await withFixtureWorkspace(
      {
        ...shared,
        "src/features/finishedGoods/ProductForm.tsx":
          'import { CustomerPicker } from "@/features/customers/CustomerPicker"; export const picker = CustomerPicker;',
        "src/features/customerLine/CustomerLineGroup.tsx":
          'import type { PickerProps } from "../customers/CustomerPicker"; export type Props = PickerProps; export const load = () => import("@/features/storageKit/QrCode");',
        "src/components/storageLayouts/FloorMap.tsx":
          'export { QrCode } from "@/features/storageKit";',
        "src/lib/gate.ts":
          'import { CustomerPicker } from "@/features/customers"; export const gate = CustomerPicker;',
        "src/hooks/usePicker.ts":
          'export { CustomerPicker } from "../features/customers/CustomerPicker";',
        "src/i18n/labels.ts":
          'import { QrCode } from "@/features/storageKit/QrCode"; export const qr = QrCode;',
      },
      async (dir) => {
        const edges = await scanFrontendSeams(dir);
        expect(edges).toEqual([
          "src/components/storageLayouts/FloorMap.tsx → src/features/storageKit/index.tsx",
          "src/features/customerLine/CustomerLineGroup.tsx → src/features/customers/CustomerPicker.tsx",
          "src/features/customerLine/CustomerLineGroup.tsx → src/features/storageKit/QrCode.tsx",
          "src/features/finishedGoods/ProductForm.tsx → src/features/customers/CustomerPicker.tsx",
          "src/hooks/usePicker.ts → src/features/customers/CustomerPicker.tsx",
          "src/i18n/labels.ts → src/features/storageKit/QrCode.tsx",
          "src/lib/gate.ts → src/features/customers/index.ts",
        ]);
        expect(edges.map(frontendSeamRule)).toEqual([
          "no-shared-layers-importing-features",
          "no-frontend-feature-internals",
          "no-frontend-feature-internals",
          "no-frontend-feature-internals",
          "no-shared-layers-importing-features",
          "no-shared-layers-importing-features",
          "no-shared-layers-importing-features",
        ]);
      },
    );
  });

  it("fails when a configured rule is mentioned but not listed in the module map", async () => {
    const checker = "scripts/ci/check-graph-rule-docs.mjs";
    await withFixtureWorkspace(
      {
        [checker]: readFileSync(checker, "utf8"),
        "dependency-cruiser.config.mjs": `export const backendSeamRule = { name: "documented" };
        export const frontendSeamRules = [{ name: "documented" }, { name: "frontend-missing" }];
        export default {
          forbidden: [{ name: "documented" }, { name: "missing-from-map" }],
        };`,
        "dependency-cruiser.cycles.mjs": "export default { forbidden: [] };",
        "docs/architecture/module-map.md":
          "- `documented` lists the rule.\n\nSee also `missing-from-map`.\n",
      },
      async (cwd) => {
        await expect(
          promisify(execFile)(process.execPath, [checker], { cwd }),
        ).rejects.toMatchObject({
          code: 1,
          stderr:
            "List these dependency-cruiser rules in docs/architecture/module-map.md: missing-from-map, frontend-missing\n",
        });
      },
    );
  });

  it("checks the configured runtime graphs and resolves @/ aliases", async () => {
    // Exercise the same target selection as the developer-facing command.
    const { stdout } = await promisify(execFile)(
      "pnpm",
      ["--silent", "check:graph", "--output-type", "json"],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    const output: ICruiseResult = JSON.parse(stdout);
    expect(output.summary.violations).toEqual([]);
    expect(output.summary.error).toBe(0);

    expect(output.modules.map((mod) => mod.source)).toContain(
      "src/app/[locale]/(desktop)/finished-goods/new/page.tsx",
    );

    expect(output.modules.map((mod) => mod.source)).toContain(
      "src/features/hr/EmployeesScreen.tsx",
    );

    const receiving = output.modules.find(
      (mod) => mod.source === "src/features/purchasing/OrderReceiving.tsx",
    );
    expect(receiving).toBeDefined();
    const aliasedDeps = receiving!.dependencies.filter((dep) =>
      dep.module.startsWith("@/"),
    );
    expect(aliasedDeps.length).toBeGreaterThan(0);
    expect(aliasedDeps.every((dep) => !dep.couldNotResolve)).toBe(true);
  }, 30_000);

  it("detects the pre-fix 3-file Purchasing cycle, including @/ aliased edges", async () => {
    await withFixtureWorkspace(
      {
        "src/features/purchasing/OrderReceiving.tsx":
          'import { quantityUnitsAt } from "@/features/purchasing/OrdersQueue"; export function ReceivingBadge() { return quantityUnitsAt("1"); }',
        "src/features/purchasing/OrdersQueue.tsx":
          'import { OrderStatusBadges } from "./OrderStatusBadges"; export function quantityUnitsAt(text: string) { return text.length; } export const view = OrderStatusBadges;',
        "src/features/purchasing/OrderStatusBadges.tsx":
          'import { ReceivingBadge } from "./OrderReceiving"; export function OrderStatusBadges() { return ReceivingBadge(); }',
      },
      async (dir) => {
        const output = await cruiseWithPilotConfig(dir, [
          "src/features/purchasing",
        ]);
        expect(
          output.summary.violations.map((violation) => violation.rule.name),
        ).toContain("no-purchasing-circular");
      },
    );
  });

  it("accepts erased type-only back-references while still flagging verbatimModuleSyntax inline type imports", async () => {
    await withFixtureWorkspace(
      {
        "src/features/purchasing/OrdersQueue.tsx":
          'import { OrderStatusBadges } from "./OrderStatusBadges"; export interface QueueValue { readonly id: string } export const queueView = OrderStatusBadges;',
        "src/features/purchasing/OrderStatusBadges.tsx":
          'import type { QueueValue } from "./OrdersQueue"; export type { QueueValue } from "./OrdersQueue"; export type QueueId = import("./OrdersQueue").QueueValue["id"]; export function OrderStatusBadges(value: QueueValue) { return value.id; }',
      },
      async (dir) => {
        const output = await cruiseWithPilotConfig(dir, [
          "src/features/purchasing",
        ]);
        expect(output.summary.violations).toEqual([]);
      },
    );

    await withFixtureWorkspace(
      {
        "src/features/purchasing/OrdersQueue.tsx":
          'import { OrderStatusBadges } from "./OrderStatusBadges"; export interface QueueValue { readonly id: string } export const queueView = OrderStatusBadges;',
        "src/features/purchasing/OrderStatusBadges.tsx":
          'import { type QueueValue } from "./OrdersQueue"; export function OrderStatusBadges(value: QueueValue) { return value.id; }',
      },
      async (dir) => {
        const output = await cruiseWithPilotConfig(dir, [
          "src/features/purchasing",
        ]);
        expect(
          output.summary.violations.map((violation) => violation.rule.name),
        ).toContain("no-purchasing-circular");
      },
    );
  });

  it("flags synchronous floor-editor imports from the new storage-building route but ignores erased type-only and dynamic imports", async () => {
    const newPage =
      "src/app/[locale]/(desktop)/master-data/storage-layouts/new/page.tsx";
    const editor = "src/features/storageLayouts/StorageFloorEditor.tsx";

    await withFixtureWorkspace(
      {
        [newPage]:
          'import { NewStorageBuildingForm } from "@/features/storageLayouts/NewStorageBuildingForm"; export default NewStorageBuildingForm;',
        "src/features/storageLayouts/NewStorageBuildingForm.tsx":
          'import { StorageFloorEditor } from "./StorageFloorEditor"; export function NewStorageBuildingForm() { return StorageFloorEditor(); }',
        [editor]: "export function StorageFloorEditor() { return null; }",
      },
      async (dir) => {
        const output = await cruiseWithPilotConfig(dir, [newPage]);
        expect(
          output.summary.violations.map((violation) => violation.rule.name),
        ).toContain("no-new-building-floor-editor");
      },
    );

    await withFixtureWorkspace(
      {
        [newPage]:
          'import type { FloorEditorProps } from "@/features/storageLayouts/StorageFloorEditor"; export const loadEditor = () => import("@/features/storageLayouts/StorageFloorEditor"); export type Props = FloorEditorProps;',
        [editor]:
          "export interface FloorEditorProps { readonly id: string } export function StorageFloorEditor() { return null; }",
      },
      async (dir) => {
        const output = await cruiseWithPilotConfig(dir, [newPage]);
        expect(output.summary.violations).toEqual([]);
      },
    );
  });

  it("detects static imports of product detail, the batch ledger and the batch manager from New Product", async () => {
    const page = "src/app/[locale]/(desktop)/finished-goods/new/page.tsx";
    const detail = "src/features/finishedGoods/ProductScreen.tsx";
    const ledger = "src/features/finishedGoods/ProductBatches.tsx";
    const manager = "src/features/finishedGoods/BatchManager.tsx";
    await withFixtureWorkspace(
      {
        [page]:
          'export { ProductScreen as default } from "@/features/finishedGoods/ProductScreen"; export { BatchManager } from "@/features/finishedGoods/BatchManager";',
        [detail]:
          'export { ProductBatches as ProductScreen } from "./ProductBatches";',
        [manager]: "export function BatchManager() { return null; }",
        [ledger]: "export function ProductBatches() { return null; }",
      },
      async (dir) => {
        const result = await cruiseWithPilotConfig(dir, [page]);
        const violations = result.summary.violations.filter(
          (violation) =>
            violation.rule.name === "no-new-product-detail-imports",
        );
        expect(violations.map((violation) => violation.to).sort()).toEqual([
          manager,
          ledger,
          detail,
        ]);
      },
    );
  });

  it("rejects transitive static employee editor imports but accepts an on-demand editor entry", async () => {
    const page = "src/app/[locale]/(desktop)/hr/employees/page.tsx";
    const directory = "src/features/hr/EmployeesScreen.tsx";
    const helper = "src/features/hr/ProfileBadge.tsx";
    const entry = "src/features/hr/EmployeeEditingContent.tsx";
    const form = "src/features/hr/EmployeeForm.tsx";
    const profile = "src/features/hr/EmployeeProfileSections.tsx";
    const files = {
      [page]:
        'export { Directory as default } from "@/features/hr/EmployeesScreen";',
      [directory]: 'export { Badge as Directory } from "./ProfileBadge";',
      [form]: "export function Form() { return null; }",
      [profile]: "export function Badge() { return null; }",
      [entry]:
        'export { Form } from "./EmployeeForm"; export { Badge } from "./EmployeeProfileSections";',
    };
    await withFixtureWorkspace(
      {
        ...files,
        [helper]:
          'export { Badge } from "./EmployeeProfileSections"; export { Form } from "./EmployeeForm";',
      },
      async (dir) => {
        const result = await cruiseWithPilotConfig(dir, [page]);
        const violations = result.summary.violations.filter(
          ({ rule }) => rule.name === "no-sync-employee-editors-in-directory",
        );
        expect(violations.map(({ from, to }) => [from, to]).sort()).toEqual(
          [
            [page, form],
            [page, profile],
            [directory, form],
            [directory, profile],
          ].sort(),
        );
      },
    );
    await withFixtureWorkspace(
      {
        ...files,
        [helper]:
          'export function Badge() { return null; } export const load = () => import("./EmployeeEditingContent");',
      },
      async (dir) => {
        const result = await cruiseWithPilotConfig(dir, [page]);
        expect(result.summary.violations).toEqual([]);
      },
    );
  });

  it("forbids shell imports from Dashboard/HR internals and synchronous SearchResults edges", async () => {
    const shellMenu = "src/components/shell/usePinnedSidebarMenus.ts";
    const shellResults = "src/components/shell/search/results.tsx";
    const searchDialog = "src/components/shell/search/SearchDialog.tsx";
    const searchResults = "src/components/shell/search/SearchResults.tsx";
    const aiSearch = "src/components/shell/search/useAiSearch.ts";

    await withFixtureWorkspace(
      {
        [shellMenu]:
          'import { quickMenuTile } from "@/features/dashboard/quickMenuCatalog"; export const tile = quickMenuTile;',
        "src/features/dashboard/quickMenuCatalog.ts":
          "export function quickMenuTile() { return null; }",
        [shellResults]:
          'import { formatBusinessDate } from "@/features/hr/format"; export const fmt = formatBusinessDate;',
        "src/features/hr/format.ts":
          "export function formatBusinessDate(d: string) { return d; }",
        [searchDialog]:
          'export { SearchResults } from "./SearchResults"; export { fmt } from "./results"; export { useAiSearch } from "./useAiSearch";',
        [aiSearch]: "export const useAiSearch = () => undefined;",
        [searchResults]: "export function SearchResults() { return null; }",
      },
      async (dir) => {
        const output = await cruiseWithPilotConfig(dir, [
          "src/components/shell",
        ]);
        const rules = output.summary.violations.map(
          (violation) => violation.rule.name,
        );
        expect(rules).toContain("no-shell-dashboard-hr-internals");
        const eagerTargets = output.summary.violations
          .filter(
            (violation) =>
              violation.rule.name === "no-sync-search-results-in-shell",
          )
          .map((violation) => violation.to);
        expect(eagerTargets).toEqual(
          expect.arrayContaining([searchResults, shellResults, aiSearch]),
        );
      },
    );

    await withFixtureWorkspace(
      {
        [shellMenu]:
          'import { quickMenuTile } from "@/lib/quickMenuCatalog"; export const tile = quickMenuTile;',
        "src/lib/quickMenuCatalog.ts":
          "export function quickMenuTile() { return null; }",
        [shellResults]:
          'import { formatBusinessDate } from "@/lib/dateFormat"; export const fmt = formatBusinessDate;',
        "src/lib/dateFormat.ts":
          "export function formatBusinessDate(d: string) { return d; }",
        [searchDialog]:
          'import type { SearchResults } from "./SearchResults"; export const load = () => import("./SearchResults"); export type ResultsType = typeof SearchResults;',
        [searchResults]: "export function SearchResults() { return null; }",
      },
      async (dir) => {
        const output = await cruiseWithPilotConfig(dir, [
          "src/components/shell",
        ]);
        expect(output.summary.violations).toEqual([]);
      },
    );
  });
});
