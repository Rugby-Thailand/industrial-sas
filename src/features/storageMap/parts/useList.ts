"use client";

import { useLocale } from "next-intl";
import { useMemo } from "react";

/** Writes names after each other, as in "A, B and C". */
export function useList() {
  const locale = useLocale();
  return useMemo(() => {
    const joined = new Intl.ListFormat(locale);
    // Thai joins without a space, which glues the "and" to Latin names.
    return (texts: readonly string[]) =>
      joined
        .formatToParts(texts)
        .map(({ type, value }) =>
          type === "literal"
            ? value.replace(/^\s*([\p{L}\p{M}]+)\s*$/u, " $1 ")
            : value,
        )
        .join("");
  }, [locale]);
}
