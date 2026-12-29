"use client";

import { useLocale, useTranslations } from "next-intl";

import { dateFormat, intlLocale } from "@/lib/dateFormat";

import type { FileWords } from "./readableFile";

/** The words of a time file in the language of the page. */
export function useFileWords(): FileWords {
  const t = useTranslations("Hr.timeSheet.file");
  const types = useTranslations("Hr.leave.types");
  const weekday = dateFormat(intlLocale(useLocale()), {
    weekday: "short",
    timeZone: "UTC",
  });
  // A code that is newer than this page is better than an empty cell.
  const word = (key: string, code: string) =>
    t.has(key as never) ? t(key as never) : code;
  return {
    column: (code) => word(`column.${code}`, code),
    value: (kind, code) =>
      kind === "leaveType"
        ? types.has(code as never)
          ? types(code as never)
          : code
        : word(`${kind}.${code}`, code),
    // 1 January 2024 was a Monday.
    weekday: (day) => weekday.format(Date.UTC(2024, 0, day)),
  };
}
