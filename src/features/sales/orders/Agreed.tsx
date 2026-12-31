"use client";

import { useTranslations } from "next-intl";

import { quantityText, satangText } from "../numbers";
import { Lead } from "../parts";
import type { OrderLine } from "./orderApi";
import { itemName } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** The days of an item as we have them now, in words. */
export function useDayWords({ format }: Pick<OrderDesk, "format">) {
  const t = useTranslations("SalesOrders.agreed");
  return ({ deliveries, later }: OrderLine): string => {
    // Two deliveries on one day are read as one.
    const days = new Set(deliveries.map(({ on }) => on));
    if (later === undefined && days.size === 1) {
      const [on] = days;
      return on ? format.weekday(on) : t("noDay");
    }
    if (deliveries.length === 0) return t("noDay");
    return [
      ...deliveries.map(({ quantity, on }) =>
        on
          ? t("some", {
              quantity: quantityText(quantity),
              day: format.weekday(on),
            })
          : t("someNoDay", { quantity: quantityText(quantity) }),
      ),
      ...(later ? [t("someNoDay", { quantity: quantityText(later) })] : []),
    ].join(", ");
  };
}

/** What both sides agree when this is confirmed as it stands. */
export function Agreed({
  desk,
}: {
  readonly desk: Pick<OrderDesk, "order" | "format">;
}) {
  const t = useTranslations("SalesOrders.agreed");
  const { lines, offer } = desk.order;
  const days = useDayWords(desk);
  const missing = offer?.lines.filter(({ price }) => !price).length ?? 0;
  return (
    <section aria-label={t("title")} className="grid gap-1">
      <Lead>{t("title")}</Lead>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {lines.map((line) => {
          const money = offer?.lines.find((one) => one.line === line.no);
          return (
            <li
              key={line.no}
              className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm"
            >
              <div className="min-w-0">
                <p className="font-semibold wrap-anywhere">
                  {itemName(line.text)}
                </p>
                <p className="text-muted tabular-nums">
                  {[
                    money?.paysSatang === undefined
                      ? `${quantityText(line.quantity)} ${line.unit}`
                      : `${quantityText(line.quantity)} ${line.unit} × ${satangText(money.paysSatang)}`,
                    days(line),
                  ].join(" · ")}
                </p>
              </div>
              {money ? (
                <span className="shrink-0 font-semibold tabular-nums">
                  {money.price ? (
                    satangText(money.netSatang)
                  ) : (
                    <span className="font-normal text-warning">
                      {t("noPrice")}
                    </span>
                  )}
                </span>
              ) : null}
            </li>
          );
        })}
        {offer && missing < lines.length ? (
          <li className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
            <span>
              {t("total")}
              {offer.money.offSatang > 0 ? (
                <span className="block text-xs text-muted">
                  {t("less", { baht: satangText(offer.money.offSatang) })}
                </span>
              ) : null}
              {missing > 0 ? (
                <span className="block text-xs text-warning">
                  {t("notWhole", { count: missing })}
                </span>
              ) : null}
            </span>
            <span className="font-semibold tabular-nums">
              {satangText(offer.money.totalSatang)}
            </span>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
