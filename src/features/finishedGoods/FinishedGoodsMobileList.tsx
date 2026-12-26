"use client";

import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Link } from "@/i18n/navigation";
import { mapPalletPath } from "@/lib/storageMapPaths";
import type { FinishedGoodsRows } from "@/lib/convex/finishedGoodsApi";
import {
  productPalletSummary,
  summaryFormatText,
  summaryStatusText,
} from "./productPalletSummary";
import {
  palletDisplayStatus,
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
  canMove,
  productSummaries,
}: {
  tab: "products" | "pallets";
  products: FinishedGoodsRows["products"];
  pallets: FinishedGoodsRows["pallets"];
  allProducts: FinishedGoodsRows["products"];
  allPallets: FinishedGoodsRows["pallets"];
  /** May put pallets away and move them on the storage map. */
  canMove: boolean;
  productSummaries?: Record<string, Parameters<typeof summaryFormatText>[0]>;
}) {
  const { t, tr } = useFGText();
  return (
    <RowList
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
              <ListRow
                key={product._id}
                href={productPath(product._id)}
                title={product.name || t("copy.untitled-draft")}
                facts={[
                  product.sku || t("copy.no-sku-yet"),
                  summaryFormatText(summary, tr),
                  summaryStatusText(summary, tr),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                value={`${summary.quantity} ${product.unit}`}
                status={<Status value={product.status} />}
              />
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
            const action = unitNextAction(pallet, canMove);
            return (
              <ListRow
                key={pallet._id}
                href={mapPalletPath(pallet._id)}
                title={<span className="font-mono">{pallet.code}</span>}
                facts={[name, sku, pallet.lot].filter(Boolean).join(" · ")}
                value={`${pallet.quantity} ${unit}`}
                status={<Status value={palletDisplayStatus(pallet)} />}
                footer={
                  // The row itself opens the unit; only other work is named.
                  action.work ? (
                    <Button asChild variant="outline">
                      <Link
                        href={action.href}
                        aria-label={`${tr(...action.label)} ${pallet.code}`}
                      >
                        {tr(...action.label)}
                      </Link>
                    </Button>
                  ) : undefined
                }
              >
                <span className="block text-xs leading-4 text-muted">
                  {unitNoun(pallet.storageFormat ?? product?.storageFormat, tr)}{" "}
                  ·{" "}
                  {pallet.lengthMm && pallet.widthMm && pallet.heightMm
                    ? `${pallet.lengthMm / 1000} × ${pallet.widthMm / 1000} × ${pallet.heightMm / 1000} m`
                    : t("copy.not-measured")}
                </span>
              </ListRow>
            );
          })}
    </RowList>
  );
}
