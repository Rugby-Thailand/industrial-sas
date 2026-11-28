import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({ setRequestLocale: () => {} }));
// The wrappers are the subject; their screens only receive props here.
const { stub } = vi.hoisted(() => ({ stub: () => null }));
vi.mock("@/features/finishedGoods/ProductScreen", () => ({
  ProductScreen: stub,
}));
vi.mock("@/features/finishedGoods/PackingScreen", () => ({
  PackingScreen: stub,
}));
vi.mock("@/features/finishedGoods/BatchLabelSheet", () => ({
  BatchLabelSheet: stub,
}));
vi.mock("@/features/finishedGoods/jobScan/JobScanScreen", () => ({
  JobScanScreen: stub,
}));
vi.mock("@/features/finishedGoods/jobScan/JobScanRecords", () => ({
  JobScanRecordsScreen: stub,
}));

import ProductPage from "@/app/[locale]/(desktop)/finished-goods/products/[productId]/page";
import PackingPage from "@/app/[locale]/(desktop)/finished-goods/products/[productId]/packing/page";
import BatchPage from "@/app/[locale]/(desktop)/finished-goods/batches/[batchId]/page";
import LabelsPage from "@/app/[locale]/(desktop)/finished-goods/batches/[batchId]/labels/page";
import ScanPage from "@/app/[locale]/(desktop)/finished-goods/scan/page";
import RecordsPage from "@/app/[locale]/(desktop)/finished-goods/scan/records/page";

type RoutePage = (props: {
  params: Promise<Record<string, string>>;
  searchParams: Promise<Record<string, string | string[]>>;
}) => Promise<ReactElement<Record<string, unknown>>>;

const ROUTES: readonly [string, RoutePage][] = [
  ["product", ProductPage as unknown as RoutePage],
  ["packing", PackingPage as unknown as RoutePage],
  ["batch", BatchPage as unknown as RoutePage],
  ["batch labels", LabelsPage as unknown as RoutePage],
  ["job scan", ScanPage as unknown as RoutePage],
  ["job scan records", RecordsPage as unknown as RoutePage],
];

const open = (page: RoutePage, query: Record<string, string | string[]>) =>
  page({
    params: Promise.resolve({
      locale: "en",
      productId: "product-a",
      batchId: "batch-a",
    }),
    searchParams: Promise.resolve(query),
  });

describe.each(ROUTES)("the %s route's warehouse scope", (_name, page) => {
  it("passes no scope without the parameter", async () => {
    const element = await open(page, {});
    expect(element.props).not.toHaveProperty("requestedWarehouseId");
  });

  it("passes a well-formed linked warehouse exactly", async () => {
    const element = await open(page, { warehouseId: "wh-b_1" });
    expect(element.props.requestedWarehouseId).toBe("wh-b_1");
  });

  it.each([
    ["blank", ""],
    ["whitespace", "  "],
    ["repeated", ["wh-b", "wh-b"]],
    ["malformed", "wh b"],
  ])(
    "passes a %s value as an explicit scope that cannot authorize",
    async (_label, value) => {
      const element = await open(page, { warehouseId: value });
      expect(element.props.requestedWarehouseId).toBe("");
    },
  );
});
