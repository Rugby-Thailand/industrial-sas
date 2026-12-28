"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { TruckSize } from "../../../convex/model/stock/trucks";

/** How trucks, their sizes and their weight are written everywhere. */
export function useTruckWords() {
  const t = useTranslations("PalletsFloor.plan");
  const format = useFormatter();
  const tonnes = (kg: number) =>
    format.number(kg / 1000, { maximumFractionDigits: 1 });
  return {
    /** "Truck 2" of its day. */
    truck: (no: number | null) =>
      no === null ? t("oneTruck") : t("truck", { no }),
    /** The usual sizes have no name of their own: their number of wheels. */
    size: ({ id, name }: Pick<TruckSize, "id" | "name">) =>
      name ?? t("wheels", { wheels: id }),
    weight: (kg: number) => t("tonnes", { tonnes: tonnes(kg) }),
    tonnes,
  };
}
