"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SearchField } from "@/components/ui/SearchField";
import type { BoardProduct } from "../../../convex/model/stock/board";

const SHOWN = 6;
const { compare } = new Intl.Collator();
type Products = ReadonlyMap<string, BoardProduct>;
const sorted = new WeakMap<Products, readonly BoardProduct[]>();

/** By name. A form has a picker on every line, and all have the same order. */
function byName(products: Products) {
  const known =
    sorted.get(products) ??
    [...products.values()].sort((a, b) => compare(a.name, b.name));
  sorted.set(products, known);
  return known;
}

/** Finds one product of the warehouse by name or SKU. */
export function ProductPicker({
  products,
  loading,
  label,
  value,
  onValueChange,
  only,
  factsOf,
  error,
  disabled = false,
  missing,
}: {
  /** From `useProducts`. */
  readonly products: Products;
  readonly loading: boolean;
  readonly label: string;
  readonly value: string | null;
  readonly onValueChange: (productId: string | null) => void;
  /** Which products may be chosen, such as those in stock here. */
  readonly only?: (product: BoardProduct) => boolean;
  /** One line under the name, such as what is in stock. */
  readonly factsOf?: (product: BoardProduct) => string;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  /** What to do when no product is found, such as a link to add it. */
  readonly missing?: ReactNode;
}) {
  const t = useTranslations("StockMap.picker");
  const [text, setText] = useState("");
  const area = useRef<HTMLDivElement>(null);
  /** The button that was pressed is gone: the focus goes to what replaced it. */
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    area.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [value]);
  const choose = (productId: string | null) => {
    pressed.current = true;
    onValueChange(productId);
  };
  const chosen = value === null ? undefined : products.get(value);
  const line = (product: BoardProduct) => factsOf?.(product) ?? product.sku;
  // Also of the product that is chosen: it may be refused.
  const problem = error ? (
    <p role="alert" className="text-xs leading-relaxed text-danger">
      {error}
    </p>
  ) : null;
  if (chosen)
    return (
      <div ref={area} className="space-y-1">
        <p className="text-xs leading-[1.125rem] font-medium">{label}</p>
        <RowList>
          <ListRow
            title={chosen.name}
            facts={line(chosen)}
            actions={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  setText("");
                  choose(null);
                }}
              >
                {t("change")}
              </Button>
            }
          />
        </RowList>
        {problem}
      </div>
    );
  const wanted = text.trim().toLowerCase();
  const found = byName(products).filter(
    (product) =>
      (!wanted ||
        product.name.toLowerCase().includes(wanted) ||
        product.sku.toLowerCase().includes(wanted)) &&
      (only?.(product) ?? true),
  );
  return (
    <div ref={area} className="space-y-1">
      <p className="text-xs leading-[1.125rem] font-medium">{label}</p>
      <SearchField
        label={label}
        placeholder={t("search")}
        clearLabel={t("clear")}
        value={text}
        onValueChange={setText}
        disabled={disabled}
      />
      {problem}
      {found.length ? (
        <RowList>
          {found.slice(0, SHOWN).map((product) => (
            <ListRow
              key={product.id}
              title={product.name}
              facts={line(product)}
              disabled={disabled}
              onOpen={() => choose(product.id)}
            />
          ))}
        </RowList>
      ) : null}
      <p role="status" className="text-xs leading-4 text-muted">
        {found.length > SHOWN
          ? t("more", { count: found.length - SHOWN })
          : found.length === 0
            ? loading
              ? t("loading")
              : t("none")
            : null}
      </p>
      {found.length || loading ? null : missing}
    </div>
  );
}
