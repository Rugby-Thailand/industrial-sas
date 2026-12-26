"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";

import {
  HR_CODES,
  canOpenTarget,
  hasNavigationPermission,
  type StaticDestinationKey,
} from "@/lib/navigation";
import type { PageSearchContext } from "@/lib/search/resolveIntent";

import { AI_SEARCH_PERMISSION_CODES } from "../../../../convex/model/search/access";
import type { SearchResult } from "./results";

/**
 * What the AI can take this member to: HR pages, warehouse and customer
 * pages, or both. It names only areas whose pages the member can open.
 */
export function useAiScope(granted: readonly string[]): string {
  const t = useTranslations("Search");
  const hr = granted.includes(HR_CODES.self);
  const warehouse = AI_SEARCH_PERMISSION_CODES.some(
    (code) => code !== HR_CODES.self && granted.includes(code),
  );
  return t(
    hr && warehouse ? "aiScopeAll" : hr ? "aiScope" : "aiScopeWarehouse",
  );
}

/** Warehouse examples, each offered only when its page can be opened. */
const WAREHOUSE_EXAMPLES: readonly {
  readonly key: StaticDestinationKey;
  readonly text: "exampleScan" | "exampleLocation";
}[] = [
  { key: "planner.jobScan", text: "exampleScan" },
  { key: "planner.storageLocations", text: "exampleLocation" },
];

/**
 * Example requests for the member's grants, offered before anything is
 * typed: HR examples first, then warehouse ones, at most three. Choosing
 * one asks the AI at once, so an example that refers to "this record"
 * appears only while a page has published one.
 */
export function useExampleResults(
  granted: readonly string[],
  context: PageSearchContext | null,
): readonly SearchResult[] {
  const t = useTranslations("Search");
  return useMemo(() => {
    const self = hasNavigationPermission([HR_CODES.self], granted);
    return [
      ...(self ? [t("exampleSelf")] : []),
      ...(context !== null &&
      hasNavigationPermission([HR_CODES.review], granted)
        ? [t("exampleReview")]
        : []),
      ...(canOpenTarget({ key: "hr.settings.holidays" }, granted)
        ? [t("exampleHoliday")]
        : self
          ? [t("exampleProfile")]
          : []),
      ...WAREHOUSE_EXAMPLES.filter(({ key }) =>
        canOpenTarget({ key }, granted),
      ).map(({ text }) => t(text)),
    ]
      .slice(0, 3)
      .map((text, index) => ({
        id: `ask-example-${index}`,
        group: "ASK" as const,
        title: text,
        trail: "",
        target: null,
        ask: text,
      }));
  }, [context, granted, t]);
}
