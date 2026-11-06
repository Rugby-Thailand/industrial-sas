"use client";
import { packageScanPath } from "@/lib/navigation";

import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { FinishedGoodsList } from "@/lib/convex/finishedGoodsApi";
import {
  productPalletSummary,
  summaryFormatText,
  summaryStatusText,
} from "./productPalletSummary";
import {
  palletDisplayStatus,
  palletPath,
  productPath,
  Status,
  unitNoun,
  useFGText,
} from "./shared";
import { unitNextAction } from "./unitNextAction";

/** The same cursor page as the desktop table, without a horizontally scrolling table. */
export function FinishedGoodsMobileList({
  tab,
  products,
  pallets,
  allProducts,
  allPallets,
  canManage,
  productSummaries,
}: {
  tab: "products" | "pallets";
  products: FinishedGoodsList["products"];
  pallets: FinishedGoodsList["pallets"];
  allProducts: FinishedGoodsList["products"];
  allPallets: FinishedGoodsList["pallets"];
  canManage: boolean;
  productSummaries?: Record<string, Parameters<typeof summaryFormatText>[0]>;
}) {
  const { t, tr } = useFGText();
  const row = "min-w-0 space-y-2 border-b border-border py-3 first:border-t";
  return (
    <ul
      aria-label={
        tab === "products"
          ? t("copy.products-f41f9c")
          : t("copy.storage-units-965913")
      }
    >
      {tab === "products"
        ? products.map((product) => {
            const summary =
              productSummaries?.[product._id] ??
              productPalletSummary(
                product._id,
                allPallets,
                product.storageFormat,
              );
            return (
              <li key={product._id} className={row}>
                <Link
                  href={productPath(product._id)}
                  className="flex min-h-touch items-center justify-between gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-link"
                >
                  <span className="min-w-0">
                    <span className="block font-medium break-words">
                      {product.name || t("copy.untitled-draft")}
                    </span>
                    <span className="block font-mono text-xs break-all text-muted">
                      {product.sku || t("copy.no-sku-yet")}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-link"
                  />
                </Link>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="ml-auto text-right tabular-nums">
                    {summary.quantity} {product.unit}
                  </span>
                  <Status value={product.status} />
                </div>
                <p className="text-xs text-muted">
                  {summaryFormatText(summary, tr)} ·{" "}
                  {summaryStatusText(summary, tr) || "—"}
                </p>
              </li>
            );
          })
        : pallets.map((pallet) => {
            const product = allProducts.find(
              (product) => product._id === pallet.productId,
            );
            const unit =
              product?.unit ?? ("unit" in pallet ? String(pallet.unit) : "");
            const name =
              product?.name ??
              ("productName" in pallet ? String(pallet.productName) : "—");
            const sku =
              product?.sku ?? ("sku" in pallet ? String(pallet.sku) : "");
            const action = unitNextAction(pallet, canManage);
            const storageContextId =
              pallet.status === "AWAITING_PLACEMENT" &&
              action.href === packageScanPath({ unitId: pallet._id })
                ? `fg-mobile-storage-${pallet._id}`
                : undefined;
            return (
              <li key={pallet._id} className={row}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={palletPath(pallet._id)}
                    className="flex min-h-touch max-w-full items-center font-mono font-semibold break-all text-link hover:underline"
                  >
                    {pallet.code}
                  </Link>
                  <Status value={palletDisplayStatus(pallet)} />
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                  <p className="font-semibold tabular-nums">
                    {pallet.quantity} {unit}
                  </p>
                  {pallet.lot && (
                    <p className="min-w-0 break-words">
                      <span className="text-muted">{t("copy.lot")}: </span>
                      <span className="font-mono">{pallet.lot}</span>
                    </p>
                  )}
                </div>
                <p className="text-sm break-words">
                  {name}
                  {sku && (
                    <span className="font-mono text-xs break-all text-muted">
                      {" · "}
                      {sku}
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted">
                  {unitNoun(pallet.storageFormat ?? product?.storageFormat, tr)}
                  {" · "}
                  {pallet.lengthMm && pallet.widthMm && pallet.heightMm
                    ? `${pallet.lengthMm / 1000} × ${pallet.widthMm / 1000} × ${pallet.heightMm / 1000} m`
                    : t("copy.not-measured")}
                </p>
                {storageContextId && (
                  <p id={storageContextId} className="mb-2 text-xs text-muted">
                    {t("copy.record-storage-location-context")}
                  </p>
                )}
                <Button asChild variant="outline" className="w-full">
                  <Link
                    href={action.href}
                    aria-describedby={storageContextId}
                    aria-label={`${tr(...action.label)} ${pallet.code}`}
                  >
                    {tr(...action.label)}
                  </Link>
                </Button>
              </li>
            );
          })}
    </ul>
  );
}
