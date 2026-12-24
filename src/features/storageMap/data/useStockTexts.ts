"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";

type Values = Readonly<Record<string, string | number>>;
interface Sentences {
  (key: never, values?: Values): string;
  has(key: never): boolean;
}

/**
 * The server answers with codes and keys. Their sentences are kept with the
 * part of the stock that made them: `StockPallets`, `StockFlows`, `StockCounts`.
 */
export function useStockTexts() {
  const pallets = useTranslations("StockPallets") as unknown as Sentences;
  const flows = useTranslations("StockFlows") as unknown as Sentences;
  const counts = useTranslations("StockCounts") as unknown as Sentences;

  /** Why something was refused, such as `PLACE_BEING_COUNTED`. */
  const errorText = useCallback(
    (code: string, values: Values = {}) => {
      const key = `errors.${code}` as never;
      const known = [pallets, flows, counts].find((texts) => texts.has(key));
      return known
        ? known(key, values)
        : pallets("errors.UNKNOWN" as never, values);
    },
    [pallets, flows, counts],
  );
  /** What happened, from a history entry: `pallets.placed` and its values. */
  const eventText = useCallback(
    (text: { readonly key: string; readonly values: Values }) => {
      const [part, ...name] = text.key.split(".");
      const texts =
        part === "flows" ? flows : part === "counts" ? counts : pallets;
      const key = `events.${name.join(".")}` as never;
      return texts.has(key)
        ? texts(key, text.values)
        : pallets("events.changed" as never);
    },
    [pallets, flows, counts],
  );
  return { errorText, eventText };
}
