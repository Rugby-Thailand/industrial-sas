import type { useTranslations } from "next-intl";

import { CELL_BY_CODE } from "../../../convex/model/authorization/featureRegistry";

/** "View" comes before what a role may do with it. */
const readsFirst = (left: string, right: string) =>
  Number(right.endsWith(".read")) - Number(left.endsWith(".read"));

/** Permission codes in words, a line per part: `Salaries: Read · Approve`. */
export function codeLabels(
  codes: readonly string[],
  t: ReturnType<typeof useTranslations<"Access">>,
): string[] {
  const lines = new Map<string, string[]>();
  for (const code of [...codes].sort(readsFirst)) {
    const cell = CELL_BY_CODE.get(code);
    // A code this version has no words for is still shown, as it is stored.
    if (cell === undefined) {
      lines.set(code, []);
      continue;
    }
    const feature = t(`features.${cell.featureKey}`);
    lines.set(feature, [
      ...(lines.get(feature) ?? []),
      t(`actions.${cell.action as "read"}`),
    ]);
  }
  return [...lines].map(([feature, actions]) =>
    actions.length === 0 ? feature : `${feature}: ${actions.join(" · ")}`,
  );
}
