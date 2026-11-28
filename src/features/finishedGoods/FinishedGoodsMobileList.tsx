"use client";

import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { FinishedGoodsRows } from "@/lib/convex/finishedGoodsApi";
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
  products: FinishedGoodsRows["products"];
  pallets: FinishedGoodsRows["pallets"];
  allProducts: FinishedGoodsRows["products"];
  allPallets: FinishedGoodsRows["pallets"];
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
                  className="flex min-h-11 items-center justify-between gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-link"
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
            const measured = Boolean(
              pallet.lengthMm && pallet.widthMm && pallet.heightMm,
            );
            return (
              <li
                key={pallet._id}
                className="min-w-0 border-b border-border py-2 first:border-t"
              >
                <div className="flex items-center justify-between gap-2">
                  <Link
                    href={palletPath(pallet._id)}
                    className="flex min-h-11 min-w-0 items-center rounded-sm font-mono font-semibold break-all text-link hover:underline focus-visible:outline-2 focus-visible:outline-link"
                  >
                    {pallet.code}
                  </Link>
                  <span className="shrink-0">
                    <Status value={palletDisplayStatus(pallet)} />
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <p className="min-w-0 truncate" title={name}>
                    {name}
                  </p>
                  <p className="max-w-1/2 text-right wrap-anywhere tabular-nums">
                    {pallet.quantity} {unit}
                  </p>
                </div>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <p className="flex min-w-0 items-baseline gap-x-1 text-xs text-muted">
                    <span className="shrink-0">
                      {unitNoun(
                        pallet.storageFormat ?? product?.storageFormat,
                        tr,
                      )}
                    </span>
                    {!measured ? (
                      <span className="shrink-0">
                        · {t("copy.not-measured")}
                      </span>
                    ) : pallet.lot ? (
                      <span
                        className="max-w-1/2 shrink-0 truncate"
                        title={pallet.lot}
                      >
                        · {pallet.lot}
                      </span>
                    ) : null}
                    {sku ? (
                      <span className="min-w-0 truncate font-mono" title={sku}>
                        <span aria-hidden="true">· </span>
                        {sku}
                      </span>
                    ) : null}
                  </p>
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="min-h-11 shrink-0"
                  >
                    <Link
                      href={action.href}
                      aria-label={`${tr(...action.label)} ${pallet.code}`}
                    >
                      {tr(...action.label)}
                    </Link>
                  </Button>
                </div>
              </li>
            );
          })}
    </ul>
  );
}
