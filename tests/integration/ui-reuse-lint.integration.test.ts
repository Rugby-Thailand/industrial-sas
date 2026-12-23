import { readFileSync } from "node:fs";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import {
  allowlistOverride,
  legacyFeaturePagers,
  legacyRawTables,
  rawColourExceptions,
  rawDetailsExceptions,
  rawListExceptions,
} from "../../eslint.config.mjs";

const eslint = new ESLint();

type Guard =
  | "select"
  | "table"
  | "textarea"
  | "tabs"
  | "pager"
  | "pagination"
  | "colour"
  | "list"
  | "details"
  | "copy"
  | "contact"
  | "text-link";

// Each guard's message is distinct, so a finding names its rule.
const guardOf = ({
  ruleId,
  message,
}: {
  ruleId: string | null;
  message: string;
}) =>
  ruleId?.startsWith("reuse/no-raw-")
    ? ruleId.slice("reuse/no-raw-".length)
    : ruleId === "colour/no-raw"
      ? "colour"
      : ruleId === "no-restricted-syntax"
        ? message.includes("<select>")
          ? "select"
          : message.includes("@/components/ui/table")
            ? "table"
            : message.includes("@/components/ui/textarea")
              ? "textarea"
              : message.includes("@/components/ui/Tabs")
                ? "tabs"
                : message.includes("feature pager")
                  ? "pager"
                  : `unknown: ${message}`
        : ruleId === "@typescript-eslint/no-restricted-imports" &&
            message.includes("PaginationFooter")
          ? "pagination"
          : null;

async function guards(text: string, filePath: string): Promise<Guard[]> {
  const [result] = await eslint.lintText(text, { filePath });
  expect(result!.fatalErrorCount, filePath).toBe(0);
  return result!.messages
    .map(guardOf)
    .filter((guard): guard is Guard => guard !== null);
}

// A sibling path outside every allowlist, so the probe sees the full rules.
const probePath = (file: string) => file.replace(/(\.tsx?)$/, "Probe$1");

const feature = "src/features/purchasing/Probe.tsx";
const component = "src/components/system/Probe.tsx";
const route = "src/app/[locale]/(desktop)/probe/page.tsx";
const rawTable = "export const View = () => <table><tbody /></table>;";
const nativeSelect = "export const Pick = () => <select />;";

describe("UI reuse lint guardrails", () => {
  it("rejects a raw <table> anywhere in src except the Table primitive and legacy files", async () => {
    for (const file of [feature, component, route]) {
      expect(await guards(rawTable, file), file).toEqual(["table"]);
    }
    expect(await guards(rawTable, "src/components/ui/table.tsx")).toEqual([]);
    expect(
      await guards(
        `import { Table, TableBody } from "@/components/ui/table";
        import { TableScroller } from "@/components/ui/TableScroller";
        export const View = () => (
          <TableScroller label="Orders"><Table scroll={false}><TableBody /></Table></TableScroller>
        );`,
        feature,
      ),
    ).toEqual([]);

    // Allowlisted files keep the other selectors that apply to them.
    const legacyFeature = "src/features/hr/ShiftsRoster.tsx";
    const legacyComponent =
      "src/components/storageLayouts/FloorWorkspaceLocationList.tsx";
    const all = `${rawTable}\n${nativeSelect}\nexport function ReviewPager() { return null; }`;
    expect(await guards(all, legacyFeature)).toEqual(["select", "pager"]);
    expect(await guards(all, legacyComponent)).toEqual(["select"]);
  });

  it("rejects a raw <textarea> and a hand-made tab bar except in their primitives", async () => {
    const text = `export const View = () => <><textarea /><div role="tablist" /></>;`;
    for (const file of [
      feature,
      component,
      route,
      "src/features/hr/ShiftsRoster.tsx",
    ]) {
      expect(await guards(text, file), file).toEqual(["textarea", "tabs"]);
    }
    expect(await guards(text, "src/components/ui/textarea.tsx")).toEqual([
      "tabs",
    ]);
    expect(await guards(text, "src/components/ui/Tabs.tsx")).toEqual([
      "textarea",
    ]);
  });

  it("rejects hand-made fact lists, fold-outs, copy buttons, contact and text links", async () => {
    const text = `export const View = ({ phone }: { phone: string }) => (
      <>
        <dl />
        <details />
        <button onClick={() => void navigator.clipboard.writeText(phone)} />
        <a href={\`tel:\${phone}\`}>{phone}</a>
        <Link href="/" className="inline-flex min-h-touch text-sm text-link" />
        <Link href="/" className="min-h-touch rounded-md border text-link" />
        <Link href="/" className="min-h-touch text-text hover:text-link" />
      </>
    );`;
    const all = ["list", "details", "copy", "contact", "text-link"];
    for (const file of [feature, component, route]) {
      expect(await guards(text, file), file).toEqual(all);
    }
    // Each exception lifts its own guard only.
    const without = (own: string) => all.filter((guard) => guard !== own);
    for (const [file, own] of [
      ["src/components/ui/DescriptionList.tsx", "list"],
      ["src/components/storageLayouts/FloorMap.tsx", "details"],
      ["src/components/ui/CopyButton.tsx", "copy"],
      ["src/components/ui/TextLink.tsx", "text-link"],
      ["src/lib/contactLinks.ts", "contact"],
    ] as const) {
      const probe = file.endsWith(".ts")
        ? "export const href = (phone: string) => `tel:${phone}`;"
        : text;
      expect(await guards(probe, file), file).toEqual(
        file.endsWith(".ts") ? [] : without(own),
      );
    }
    expect(
      await guards(
        `import { CopyButton } from "@/components/ui/CopyButton";
        import { PhoneLink } from "@/components/ui/ContactLink";
        export const View = () => (
          <><PhoneLink value="02 123 4567" /><CopyButton text="1" label="Copy" /></>
        );`,
        feature,
      ),
    ).toEqual([]);
  });

  it("rejects a hand-made tel: or mailto: link in a string or a template, in any case", async () => {
    for (const href of [
      '"tel:021234567"',
      '"TEL:021234567"',
      '"mailto:sales@example.org"',
      '"MailTo:sales@example.org"',
      "{`tel:${value}`}",
      "{`TEL:${value}`}",
      "{`mailto:${value}`}",
      '{"mailto:" + value}',
    ]) {
      const text = `export const View = ({ value }: { value: string }) => <a href=${href}>{value}</a>;`;
      for (const file of [feature, component, route]) {
        expect(await guards(text, file), `${href} in ${file}`).toEqual([
          "contact",
        ]);
      }
      // The privacy, terms and about pages print the operator's own address.
      expect(
        await guards(text, "src/app/[locale]/(public)/probe/page.tsx"),
        href,
      ).toEqual([]);
    }
    for (const text of [
      'export const label = "Hotel: Bangkok";',
      'export const label = "See mailto: links";',
    ]) {
      expect(await guards(text, feature), text).toEqual([]);
    }
  });

  it("drops an allowlist override once its list is empty", () => {
    // ESLint rejects `files: []` at startup, which would break the last migration.
    expect(allowlistOverride([], [])).toEqual([]);
    expect(allowlistOverride(["src/features/a.tsx"], [])).toHaveLength(1);
  });

  it("rejects feature-local pager components but not hooks, types or shared components", async () => {
    for (const text of [
      "export function OrdersPager() { return null; }",
      "export default function OrdersPagination() { return null; }",
      "export const OrdersPagination = () => null;",
      "const OrdersPager = function () { return null; }; export { OrdersPager };",
      'import { memo } from "react"; export const OrdersPager = memo(() => null);',
      'import React from "react"; export const OrdersPager = React.forwardRef(() => null);',
      "export function Pager() { return null; }",
      "export const Pagination = () => null;",
    ]) {
      expect(await guards(text, feature), text).toEqual(["pager"]);
    }
    for (const text of [
      "export function useOrdersPagination() { return null; }",
      "export type OrdersPagination = { page: number };",
      "export const ORDERS_PAGINATION = { size: 20 };",
      "export const OrdersPagination = Object.freeze({ size: 20 });",
      'import { CursorPagination } from "@/components/system/CursorPagination"; export const View = () => <CursorPagination />;',
    ]) {
      expect(await guards(text, feature), text).toEqual([]);
    }
    expect(
      await guards("export function OrdersPager() { return null; }", component),
    ).toEqual([]);

    // The pager allowlist is empty: a former entry gets every guard again.
    expect(
      await guards(
        `export function HrPager() { return null; }\n${rawTable}\n${nativeSelect}`,
        "src/features/hr/HrPagedList.tsx",
      ),
    ).toEqual(["pager", "table", "select"]);
  });

  it("bans the raw pagination primitive in feature code and keeps the other import rules", async () => {
    const primitive =
      'import { Pagination } from "@/components/ui/pagination";';
    const relative =
      'import { Pagination } from "../../components/ui/pagination";';
    for (const file of [
      feature,
      "src/features/finishedGoods/jobScan/Probe.tsx",
      "src/features/finishedGoods/FinishedGoodsCatalogue.tsx",
    ]) {
      expect(await guards(primitive, file), file).toEqual(["pagination"]);
      expect(await guards(relative, file), file).toEqual(["pagination"]);
    }
    expect(
      await guards(primitive, "src/components/system/PaginationFooter.tsx"),
    ).toEqual([]);
    expect(
      await guards(
        `import { PaginationFooter } from "@/components/system/PaginationFooter";
        import { PageSizeSelect } from "@/components/system/PageSizeSelect";
        export const parts = [PaginationFooter, PageSizeSelect];`,
        feature,
      ),
    ).toEqual([]);

    // The feature override still carries the dropdown and job-scan bans and
    // the catalogue's WarehouseLocationLookup entry.
    const [result] = await eslint.lintText(
      `import { Select } from "radix-ui";
      import { newTicket } from "@/features/finishedGoods/jobScan/ticketDraft";
      import { WarehouseLocationLookup } from "@/features/finishedGoods/jobScan/WarehouseLocationLookup";
      export const parts = [Select, newTicket, WarehouseLocationLookup];`,
      { filePath: "src/features/finishedGoods/FinishedGoodsCatalogue.tsx" },
    );
    expect(
      result!.messages
        .filter(
          ({ ruleId }) => ruleId === "@typescript-eslint/no-restricted-imports",
        )
        .map(({ line }) => line),
    ).toEqual([1, 2]);
  });

  it("rejects raw colours in shipped source and points to the colour guide", async () => {
    for (const text of [
      'export const tone = "bg-blue-600";',
      'export const tone = "dark:text-red-500/80 hover:bg-emerald-50";',
      "export const tone = (x: string) => `p-2 border-l-rose-600 ${x}`;",
      'export const tone = "ring-offset-sky-400";',
      'export const tone = "bg-mauve-100 text-olive-700 border-mist-300 fill-taupe-500";',
      'export const tone = "bg-[#0d1117]";',
      'export const tone = "shadow-[0_0_0_1px_#fff]";',
      'export const tone = "text-[rgb(0_0_0)]";',
      'export const tone = "#1d4ed8";',
      'export const tone = "rgb(0 0 0 / 50%)";',
      'export const Mark = () => <rect fill="#83a8b1" />;',
      'export const Mark = () => <path stroke={"#263640"} />;',
      'export const Mark = () => <stop stopColor="#fff" />;',
      'export const Mark = () => <svg color="#000000" />;',
      'export const Mark = () => <p style={{ color: "#fff" }} />;',
      "export const Css = () => <style>{`:root { --canvas: #f3f5f7; }`}</style>;",
    ]) {
      for (const file of [feature, component, route]) {
        expect(await guards(text, file), `${text} in ${file}`).toEqual([
          "colour",
        ]);
      }
    }
    expect(
      await guards('export const aisle = "#ffb68e";', "src/lib/probe.ts"),
    ).toEqual(["colour"]);
  });

  it("accepts colour tokens, fragments, issue numbers and other arbitrary values", async () => {
    for (const text of [
      'export const tone = "bg-data-1 stroke-data-2 fill-ramp-2 bg-data-neutral text-muted";',
      'export const tone = "bg-warning-surface text-warning border-border-strong";',
      'export const tone = "text-[0.8rem] min-w-[640px] bg-[var(--token-surface)]";',
      'export const Link = () => <a href="#main">Skip</a>;',
      'export const links = ["#top", "/settings#billing", "#section-2"];',
      'export const notes = ["See #310", "#12345", "Order: #123"];',
      "export const ref = (id: number) => `#${id}`;",
      'export const Mark = () => <path fill="none" stroke="currentColor" />;',
    ]) {
      expect(await guards(text, component), text).toEqual([]);
    }
  });

  it("leaves tests and colour-allowlisted files to their other guards", async () => {
    const colour = 'export const tone = "bg-blue-600";';
    expect(
      await guards(colour, "src/features/purchasing/Probe.test.tsx"),
    ).toEqual([]);
    const all = `${colour}\n${rawTable}\n${nativeSelect}\nexport function ReviewPager() { return null; }`;
    expect(
      await guards(all, "src/features/finishedGoods/CameraFrame.tsx"),
    ).toEqual(["table", "select", "pager"]);
    expect(await guards(all, "src/app/global-error.tsx")).toEqual([
      "table",
      "select",
    ]);
    // A raw-table entry still gets the colour guard.
    expect(await guards(all, "src/features/hr/ShiftsRoster.tsx")).toEqual([
      "colour",
      "select",
      "pager",
    ]);
  });

  it("keeps the colour guard and the syntax guards apart when one is disabled", async () => {
    const text = (rule: string) =>
      `// eslint-disable-next-line ${rule}\nexport const View = () => <table className="bg-blue-600" />;`;
    expect(await guards(text("no-restricted-syntax"), feature)).toEqual([
      "colour",
    ]);
    expect(await guards(text("colour/no-raw"), feature)).toEqual(["table"]);
  });

  it("allowlists exactly the files that still contain each legacy pattern", async () => {
    for (const [list, guard] of [
      [legacyRawTables, "table"],
      [legacyFeaturePagers, "pager"],
      [rawColourExceptions, "colour"],
      [rawListExceptions, "list"],
      [rawDetailsExceptions, "details"],
    ] as const) {
      expect(list).toEqual([...new Set(list)].sort());
      for (const file of list) {
        const found = await guards(readFileSync(file, "utf8"), probePath(file));
        expect(
          found,
          `${file} no longer has a legacy ${guard}; remove it from eslint.config.mjs`,
        ).toContain(guard);
      }
    }
  });
});
