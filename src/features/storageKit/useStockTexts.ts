"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useMemo } from "react";
import { useList } from "./useList";

type Values = Readonly<Record<string, string | number>>;
interface Sentences {
  (key: never, values?: Values): string;
  has(key: never): boolean;
}

/** Days come as "2027-03-31"; people read them in their own language. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
} as const;

/**
 * The server answers with codes and keys. Their sentences are kept with the
 * part of the stock that made them: `StockPallets`, `StockFlows`, `StockCounts`.
 */
export function useStockTexts() {
  const palletTexts = useTranslations("StockPallets") as unknown as Sentences;
  const flowTexts = useTranslations("StockFlows") as unknown as Sentences;
  const countTexts = useTranslations("StockCounts") as unknown as Sentences;
  /** A step and its state have the words of the settings page. */
  const stepTexts = useTranslations(
    "PalletsOffice.steps",
  ) as unknown as Sentences;
  const format = useFormatter();
  const list = useList();
  const [pallets, flows, counts] = useMemo(() => {
    /** For goods counted in several units, or in one without a name. */
    const pieces = palletTexts("unit" as never);
    const readable = (texts: Sentences): Sentences =>
      Object.assign(
        (key: never, values: Values = {}) =>
          texts(
            key,
            Object.fromEntries(
              Object.entries({
                ...values,
                unit: values.unit || pieces,
              }).map(([name, value]) => [
                name,
                typeof value === "string" && ISO_DAY.test(value)
                  ? format.dateTime(new Date(`${value}T00:00:00Z`), DAY)
                  : value,
              ]),
            ),
          ),
        { has: (key: never) => texts.has(key) },
      );
    return [readable(palletTexts), readable(flowTexts), readable(countTexts)];
  }, [palletTexts, flowTexts, countTexts, format]);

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
      // One step of the floor: its name and state, and no sentence around them.
      if (text.key === "counts.step") {
        const step = `rules.${text.values.rule}` as never;
        const state = `states.${text.values.state}` as never;
        // A newer version may have written a step that is not known here.
        return stepTexts.has(step) && stepTexts.has(state)
          ? `${stepTexts(step)}: ${stepTexts(state)}`
          : pallets("events.changed" as never);
      }
      const [part, ...name] = text.key.split(".");
      const texts =
        part === "flows" ? flows : part === "counts" ? counts : pallets;
      const key = `events.${name.join(".")}` as never;
      const sentence = texts.has(key)
        ? texts(key, text.values)
        : pallets("events.changed" as never);
      // Somebody checked the number when storing it: that is kept in sight.
      return text.values.counted === undefined
        ? sentence
        : `${sentence} · ${pallets("events.countedNote" as never, text.values)}`;
    },
    [pallets, flows, counts, stepTexts],
  );
  /**
   * A reason from a list, such as `DAMAGED`, or what somebody typed. An
   * approved count can have several: `THROWN_AWAY,USED_INSIDE`.
   */
  const reasonText = useCallback(
    (reason: string) => {
      const keys = reason.split(",").map((code) => `reasons.${code}` as never);
      return /^[A-Z_,]+$/.test(reason) && keys.every((key) => pallets.has(key))
        ? list(keys.map((key) => pallets(key)))
        : reason;
    },
    [pallets, list],
  );
  return { errorText, eventText, reasonText };
}
