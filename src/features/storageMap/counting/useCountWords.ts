"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import type { CountPage } from "@/lib/convex/stockApi";
import { useWords } from "../parts/useWords";

export type CountCard = Omit<CountPage, "lines" | "more" | "approval">;

/** What a count is about and how it ended, the same on every page. */
export function useCountWords() {
  const t = useTranslations("StockCounting.words");
  const words = useWords();
  return useMemo(() => {
    const result = (missing: number, found: number) =>
      missing || found
        ? words.line(
            missing > 0 && t("missing", { count: missing }),
            found > 0 && t("found", { count: found }),
          )
        : t("asListed");
    return {
      name: ({ kind, name = "" }: CountCard["scope"]) =>
        t(`scope.${kind}`, { name }),
      /** What is missing and what was found, in one line. */
      result,
      progress: ({ counted, places }: Pick<CountCard, "counted" | "places">) =>
        t("progress", { counted, places }),
    };
  }, [t, words]);
}
