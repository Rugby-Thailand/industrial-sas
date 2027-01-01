"use client";

import { useFormatter, useTranslations } from "next-intl";

import type { WholeDiscount } from "../../../../convex/model/sales/money";
import { DEPOSIT_BPS } from "../../../../convex/model/sales/orderSums";
import { bpsText, quantityText, satangText } from "../numbers";
import type { OrderEvent, OrderLine, OrderQuestion } from "./orderApi";
import { piecesText } from "./orderModel";
import { itemName } from "./useOrderCommand";
import type { OrderFormat } from "./useOrderFormat";

/** On a button: "5%" or "500.00". */
export const discountText = ({ kind, value }: WholeDiscount) =>
  kind === "PERCENT" ? `${bpsText(value)}%` : satangText(value);

/** Money in a sentence: "500.00 baht". */
export function useBaht() {
  const t = useTranslations("SalesOrders");
  const baht = (satang: number) => t("inBaht", { amount: satangText(satang) });
  return {
    baht,
    discount: (discount: WholeDiscount) =>
      discount.kind === "PERCENT"
        ? discountText(discount)
        : baht(discount.value),
  };
}

type Asked = Pick<
  OrderQuestion,
  "kind" | "price" | "discount" | "day" | "reason" | "replaced" | "send"
>;
type Given = NonNullable<OrderQuestion["answer"] | OrderEvent["answer"]>;

/** A question and its answer as one reads them, on the page and afterwards. */
export function useAnswerWords(
  { weekday }: OrderFormat,
  lines: readonly OrderLine[],
) {
  const t = useTranslations("SalesOrders.question");
  const said = useTranslations("SalesOrders.answer");
  const list = useFormatter();
  const { baht, discount: off } = useBaht();
  return {
    title: (
      { kind, reason, replaced }: Pick<Asked, "kind" | "reason" | "replaced">,
      item: string,
    ) => {
      const key =
        // Several at once may want to know something else of each.
        kind === "MAKE" && reason
          ? `MAKE_${reason}`
          : // The profit may be high: another item came in place of one.
            kind === "LOW_PRICE" && replaced
            ? "LOW_PRICE_REPLACED"
            : kind;
      // A line of the history about several items names none of them.
      const bare = `noItem.${key}`;
      return !item && t.has(bare as never)
        ? t(bare as "noItem.SEND")
        : t(key as "SEND", { item });
    },
    answer: (
      { kind, price, discount, day, send }: Asked,
      given: Given,
    ): string => {
      const { choice } = given;
      if (choice === "NO_JOB") return said("noJob");
      switch (kind) {
        case "PRICE_DIFFERS":
        case "PRICE_NEEDED":
        case "NEW_ITEM":
          return choice === "TAKE"
            ? said("theirs", { value: baht(price?.theirSatang ?? 0) })
            : choice === "KEEP"
              ? said("ours", { value: baht(price?.ourSatang ?? 0) })
              : baht(given.eachSatang ?? 0);
        case "DISCOUNT":
          return choice === "KEEP"
            ? said("ours", { value: discount ? off(discount) : "" })
            : given.discount?.value
              ? off(given.discount)
              : said("noDiscount");
        case "DAY":
          return choice === "TAKE"
            ? said("theirs", { value: day ? weekday(day.theirs) : "" })
            : choice === "KEEP"
              ? said("ours", { value: day ? weekday(day.ours) : "" })
              : given.on
                ? weekday(given.on)
                : "";
        case "SEND":
          return weekday(given.on ?? send?.on ?? "");
        case "DAYS":
          return choice === "KEEP"
            ? said("allDays")
            : list.list(
                (given.days ?? []).map(({ delivery, on }) => {
                  const line = lines.find((one) =>
                    one.deliveries.some(({ no }) => no === delivery),
                  );
                  const pieces = line?.deliveries.find(
                    ({ no }) => no === delivery,
                  );
                  return line && pieces
                    ? said("dayOf", {
                        day: weekday(on),
                        quantity: `${quantityText(pieces.quantity)} ${line.unit}`,
                        item: itemName(line.text),
                      })
                    : weekday(on);
                }),
              );
        case "LOW_PRICE":
          return said(choice === "ALLOW" ? "allowed" : "refused");
        case "CREDIT":
          return choice === "ALLOW"
            ? said("letGo")
            : said("deposit", {
                percent: bpsText(given.depositBps ?? DEPOSIT_BPS),
              });
        case "MAKE":
          return given.perPallet === undefined
            ? said("product")
            : said("perPallet", {
                quantity: piecesText(given.perPallet),
              });
      }
    },
  };
}
