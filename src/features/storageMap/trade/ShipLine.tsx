"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Segmented } from "@/components/ui/Segmented";
import { NumberBox } from "@/features/storageKit";
import type { NextSign } from "../../../../convex/model/stock/nextSigns";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { useDesk } from "../desk/DeskContext";
import { MOST_AT_ONCE } from "../parts/inParts";
import { ProductPicker } from "../parts/ProductPicker";
import { useWords } from "../parts/useWords";
import { whatCanLeave } from "../parts/canLeave";
import type { DraftLine } from "./shipDraft";
import { useHeld } from "../parts/useHeld";
import { useTradeWords } from "../parts/useTradeWords";

const UNITS = ["PALLETS", "PIECES"] as const;
/** A shipment holds no more pallets than one change can. */
const MOST = { PALLETS: MOST_AT_ONCE, PIECES: 9_999_999 } as const;

/**
 * What is in this building of each product: pallets on a spot. Null until all
 * of the stock is here, as half of it would name too few.
 */
export function useStoredHere() {
  const { places, loading } = useDesk().board.stock;
  return useMemo(() => {
    if (loading) return null;
    const here = new Map<string, number>();
    for (const { seats } of places)
      for (const { pallet, state } of seats)
        if (state === "stored")
          here.set(pallet.productId, (here.get(pallet.productId) ?? 0) + 1);
    return here;
  }, [places, loading]);
}

/** One product of a shipment and how much of it, with what can leave now. */
export function ShipLine({
  line,
  onChange,
  onRemove,
  stored,
  used,
  taken,
  shipmentId,
  unfinished,
  booked,
  hold,
  productError,
  error,
}: {
  readonly line: DraftLine;
  readonly onChange: (line: DraftLine) => void;
  /** Left out for the only thing on the page. */
  readonly onRemove?: (() => void) | undefined;
  readonly stored: ReadonlyMap<string, number> | null;
  /** Products of the other lines. */
  readonly used: ReadonlySet<string>;
  /** Pallets that were picked by hand. */
  readonly taken: ReadonlySet<string>;
  readonly shipmentId: string | undefined;
  /** The signs that hold a pallet back. None for our own buildings. */
  readonly unfinished: readonly NextSign[];
  /** What the system picked for this line, to start the other unit with. */
  readonly booked: { readonly pallets: number; readonly pieces: number };
  /** It is being saved: what can leave stays as it was. */
  readonly hold: boolean;
  readonly productError?: string | undefined;
  /** What is wrong with the amount. */
  readonly error?: string | undefined;
}) {
  const t = useTranslations("StockTrade.ship");
  const map = useTranslations("StockMap");
  const words = useWords();
  const trade = useTradeWords();
  const { board, today } = useDesk();
  const { productId, unit, quantity } = line;
  const product =
    productId === null ? undefined : board.products.get(productId);
  const isWhole = (id: string | null) =>
    id !== null && countsWhole(board.products.get(id)?.unit ?? "");
  const { places, loading } = board.stock;
  const now = useMemo(
    () =>
      productId === null || loading
        ? null
        : whatCanLeave(places, {
            ...{ productId, shipmentId, today, taken, unfinished },
          }),
    [places, loading, productId, shipmentId, today, taken, unfinished],
  );
  const can = useHeld(now, hold);
  const block = board.rules.shortShipments === "BLOCK";
  const most =
    block && can ? can[unit === "PALLETS" ? "pallets" : "pieces"] : 0;
  const staying = can ? [...can.stay] : [];
  const none = can !== null && can.pallets === 0;
  return (
    <div className="space-y-2">
      <ProductPicker
        label={t("product")}
        value={productId}
        only={(one) =>
          one.id === productId ||
          ((stored?.has(one.id) ?? true) && !used.has(one.id))
        }
        factsOf={(one) =>
          words.line(one.sku, stored && words.pallets(stored.get(one.id) ?? 0))
        }
        onValueChange={(next) =>
          onChange({
            ...line,
            productId: next,
            // Half a kilo of the last one is no amount of what is counted.
            quantity:
              quantity !== null && isWhole(next)
                ? Math.ceil(quantity)
                : quantity,
          })
        }
        error={productError}
      />
      {productId !== null ? (
        <>
          <div className="flex items-end gap-2">
            <Segmented
              label={t("unit")}
              className="shrink-0 [--button-height:2.25rem]"
              value={unit}
              options={UNITS.map((value) => ({
                value,
                label: t(`units.${value}`),
              }))}
              onValueChange={(next) =>
                onChange({
                  ...line,
                  unit: next,
                  quantity:
                    next === "PIECES"
                      ? booked.pieces || product?.perPallet || 1
                      : booked.pallets || 1,
                })
              }
            />
            <NumberBox
              key={unit}
              className="min-w-0 flex-1"
              label={t(`units.${unit}`)}
              value={quantity}
              whole={unit === "PALLETS" || isWhole(productId)}
              min={unit === "PALLETS" ? 1 : 0}
              max={block && most > 0 ? Math.min(most, MOST[unit]) : MOST[unit]}
              steps={unit === "PALLETS"}
              error={error}
              onChange={(next) => onChange({ ...line, quantity: next })}
            />
            {onRemove ? (
              <IconButton
                variant="ghost"
                label={t("remove", { product: product?.name ?? "" })}
                className="shrink-0 text-muted [--button-height:2.25rem]"
                onClick={onRemove}
              >
                <Trash2 aria-hidden="true" />
              </IconButton>
            ) : null}
          </div>
          <p className="text-xs leading-4 text-muted">
            {can === null
              ? map("stockLoading")
              : none
                ? t("noneCanLeave")
                : t(product?.shelfLifeDays ? "canLeaveExpiry" : "canLeaveAge", {
                    count: can.pallets,
                    pieces: words.pieces(can.pieces, productId ?? undefined),
                  })}
            {staying.length ? (
              <>
                {" "}
                {t("cannotLeave", {
                  count: staying.reduce((sum, [, count]) => sum + count, 0),
                  why: trade.list(
                    staying.map(([why, count]) => t(`stay.${why}`, { count })),
                  ),
                })}
              </>
            ) : null}
          </p>
        </>
      ) : onRemove ? (
        <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
          {t("removeLine")}
        </Button>
      ) : null}
    </div>
  );
}
