"use client";
import { lazy, Suspense } from "react";

import type { FilterControlsProps } from "./CatalogueFilterControls";
import type { DesktopCatalogueTable as DesktopTable } from "./FinishedGoodsDesktopTable";
import { unitNextAction } from "./unitNextAction";
import { FinishedGoodsMobileList } from "./FinishedGoodsMobileList";
import { isMobileViewport, useIsMobile } from "@/hooks/use-mobile";
import { ArrowUpRight, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { mapPalletPath } from "@/lib/storageMapPaths";
import type { FinishedGoodsRows } from "@/lib/convex/finishedGoodsApi";
import {
  productPalletSummary,
  summaryFormatText,
  summaryStatusText,
} from "./productPalletSummary";
import {
  Loading,
  palletDisplayStatus,
  productPath,
  Status,
  unitNoun,
  useFGText,
} from "./shared";

// Cache the implementation. A failed preload clears the slot, so the table's
// own load tries again.
let loadedTable: typeof DesktopTable | null = null;
let pendingTable: Promise<typeof DesktopTable> | null = null;

function loadDesktopTable(): Promise<typeof DesktopTable> {
  if (pendingTable !== null) return pendingTable;
  const request = import("./FinishedGoodsDesktopTable").then(
    ({ DesktopCatalogueTable }) => {
      loadedTable = DesktopCatalogueTable;
      return DesktopCatalogueTable;
    },
    (error: unknown) => {
      if (pendingTable === request) pendingTable = null;
      throw error;
    },
  );
  pendingTable = request;
  return request;
}

/** Starts the wide-screen table's download; phones never need it. */
export function preloadDesktopCatalogueTable(): Promise<void> {
  return loadDesktopTable().then(
    () => undefined,
    () => undefined,
  );
}

// A wide screen starts the table as soon as the catalogue loads, alongside
// its data, so the table is usually ready before its rows are.
if (typeof window !== "undefined" && !isMobileViewport())
  void preloadDesktopCatalogueTable();

const LazyDesktopTable = lazy(() =>
  loadDesktopTable().then((DesktopCatalogueTable) => ({
    default: DesktopCatalogueTable,
  })),
);

// Adapted from ReUI @reui/c-table-10: primary/secondary record text,
// compact status badges and a trailing action, using the app's existing tokens.
export function FinishedGoodsTable({
  tab,
  products,
  pallets,
  allProducts,
  allPallets,
  canManage,
  canMove,
  filterControls,
  productSummaries,
}: {
  tab: "products" | "pallets";
  products: FinishedGoodsRows["products"];
  pallets: FinishedGoodsRows["pallets"];
  allProducts: FinishedGoodsRows["products"];
  allPallets: FinishedGoodsRows["pallets"];
  canManage: boolean;
  /** May put pallets away and move them on the storage map. */
  canMove: boolean;
  filterControls?: FilterControlsProps;
  productSummaries?: Record<string, Parameters<typeof summaryFormatText>[0]>;
}) {
  const { t, tr } = useFGText();
  const mobile = useIsMobile();
  const isProduct = tab === "products";
  const title = isProduct
    ? t("copy.finished-goods-table")
    : t("copy.storage-units-table");
  if (mobile)
    return (
      <FinishedGoodsMobileList
        {...{
          tab,
          products,
          pallets,
          allProducts,
          allPallets,
          canMove,
        }}
        {...(productSummaries ? { productSummaries } : {})}
      />
    );
  const rows = isProduct
    ? products.map((product) => {
        const summary =
          productSummaries?.[product._id] ??
          productPalletSummary(product._id, allPallets, product.storageFormat);

        return {
          id: product._id,
          cells: [
            <>
              <Link
                href={productPath(product._id)}
                className="font-medium break-words hover:underline"
              >
                {product.name || t("copy.untitled-draft")}
              </Link>
              <p className="mt-0.5 font-mono text-xs break-all text-muted">
                {product.sku || t("copy.no-sku-yet")}
              </p>
            </>,
            <>
              {summary.quantity} {product.unit}
            </>,
            <>{summaryFormatText(summary, tr)}</>,
            <>{summaryStatusText(summary, tr) || "—"}</>,
            <>
              <Status value={product.status} />
            </>,
            <>
              <Button asChild variant="ghost" size="icon">
                <Link
                  href={productPath(product._id)}
                  aria-label={`${canManage ? t("copy.edit") : t("copy.view")} ${product.sku || product.name}`}
                  title={
                    canManage ? t("copy.edit-product") : t("copy.view-product")
                  }
                >
                  {canManage ? (
                    <Pencil className="size-4" aria-hidden="true" />
                  ) : (
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  )}
                </Link>
              </Button>
            </>,
          ],
        };
      })
    : pallets.map((pallet) => {
        const product =
          allProducts.find((p) => p._id === pallet.productId) ??
          ("productName" in pallet
            ? {
                name: String(pallet.productName),
                sku: "sku" in pallet ? String(pallet.sku) : "",
                unit: "unit" in pallet ? String(pallet.unit) : "",
                storageFormat: pallet.storageFormat,
              }
            : undefined);
        const action = unitNextAction(pallet, canMove);

        return {
          id: pallet._id,
          cells: [
            <>
              <Link
                href={mapPalletPath(pallet._id)}
                className="font-mono font-medium hover:underline"
              >
                {pallet.code}
              </Link>
              <p className="mt-0.5 text-xs break-words text-muted">
                {unitNoun(pallet.storageFormat ?? product?.storageFormat, tr)}
                {product ? ` · ${product.sku} · ${product.name}` : ""}
              </p>
            </>,
            <>
              {pallet.quantity} {product?.unit ?? ""}
            </>,
            <>
              {pallet.lengthMm && pallet.widthMm && pallet.heightMm
                ? `${pallet.lengthMm / 1000} × ${pallet.widthMm / 1000} × ${pallet.heightMm / 1000} m`
                : t("copy.not-measured")}
            </>,
            <>{pallet.lot || "—"}</>,
            <>
              <Status value={palletDisplayStatus(pallet)} />
            </>,
            <>
              <Button asChild variant="outline" size="sm">
                <Link
                  href={action.href}
                  aria-label={`${tr(...action.label)} ${pallet.code}`}
                >
                  {tr(...action.label)}
                </Link>
              </Button>
            </>,
          ],
        };
      });
  const props = {
    title,
    tab,
    rows,
    ...(filterControls ? { filterControls } : {}),
  };
  // A loaded chunk renders at once. Until then the catalogue keeps its own
  // loading state, so the table replaces it as it replaces a loading page.
  const LoadedTable = loadedTable;
  return LoadedTable ? (
    <LoadedTable {...props} />
  ) : (
    <Suspense fallback={<Loading label={t("copy.loading-finished-goods")} />}>
      <LazyDesktopTable {...props} />
    </Suspense>
  );
}
