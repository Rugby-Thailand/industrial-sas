"use client";

import { useTranslations } from "next-intl";

import { bahtText, bpsText, quantityText, satangText } from "./numbers";
import {
  chosenQuantity,
  discountValue,
  lineSums,
  type PriceLine,
} from "./priceLine";

/** "12,000 × 4.20, 5% off" and what is left of it. */
export function useLineFacts(limitBps: number, earlyBps: number | undefined) {
  const t = useTranslations("Sales.price");
  return (line: PriceLine) => {
    const quantity = chosenQuantity(line);
    const sums = lineSums(line, limitBps, earlyBps);
    const share = discountValue(line, limitBps);
    const off =
      sums.offSatang === 0
        ? null
        : line.discount?.kind === "AMOUNT"
          ? t("offBaht", { baht: bahtText(sums.offSatang) })
          : t("offShare", { percent: bpsText(share, 1) });
    return {
      sums,
      math: [
        quantity.eachSatang === null
          ? `${quantityText(quantity)} ${line.unit}`
          : `${quantityText(quantity)} × ${satangText(quantity.eachSatang)}`,
        ...(off ? [off] : []),
      ].join(", "),
      net: quantity.eachSatang === null ? "–" : bahtText(sums.netSatang),
      profit:
        sums.costSatang === null
          ? { text: t("noCost"), tone: "text-muted" }
          : sums.profitSatang < 0
            ? {
                text: t("loses", { baht: bahtText(-sums.profitSatang) }),
                tone: "text-danger",
              }
            : {
                text: t("profit", { baht: bahtText(sums.profitSatang) }),
                tone: sums.under ? "text-warning" : "text-success",
              },
    };
  };
}
