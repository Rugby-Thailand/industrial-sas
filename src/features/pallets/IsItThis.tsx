"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { BoardProduct } from "../../../convex/model/stock/board";

/** A product with the sheet's name and another code: one tap says it is it. */
export function IsItThis({
  product,
  disabled,
  onYes,
}: {
  readonly product: BoardProduct;
  readonly disabled: boolean;
  readonly onYes: () => void;
}) {
  const t = useTranslations("PalletsFloor.photo");
  return (
    <div className="flex items-center justify-between gap-2">
      <p className="min-w-0 text-sm leading-6 wrap-anywhere">
        {product.name} · {product.sku}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0"
        disabled={disabled}
        onClick={onYes}
      >
        {t("isItThis")}
      </Button>
    </div>
  );
}
