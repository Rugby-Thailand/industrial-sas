"use client";

import { useFormatter, useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import type { RequirementLine } from "../../../convex/model/customers/requirements";

/** One requirement as a sentence for the person packing or shipping. */
export function useRequirementText() {
  const t = useTranslations("CustomerWork");
  const format = useFormatter();
  return (line: RequirementLine): string => {
    switch (line.kind) {
      case "palletType":
        return t(`requirements.palletType.${line.value}`);
      case "maxStackHeight":
        return t("requirements.maxStackHeight", { metres: line.value / 1000 });
      case "mixedLots":
        return t(`requirements.${line.value ? "mixedLots" : "noMixedLots"}`);
      case "partialDelivery":
        return t(
          `requirements.${line.value ? "partialDelivery" : "noPartialDelivery"}`,
        );
      case "documents":
        return t("requirements.documents", {
          documents: format.list(
            line.value.map((document) => t(`document.${document}`)),
            { type: "conjunction" },
          ),
        });
      case "labelNote":
        return t("requirements.labelNote", { note: line.value });
      case "rule":
        return line.value;
    }
  };
}

/** What to do for this customer, one line each. Nothing without lines. */
export function RequirementLines({
  lines,
  className,
}: {
  readonly lines: readonly RequirementLine[];
  readonly className?: string;
}) {
  const text = useRequirementText();
  if (lines.length === 0) return null;
  return (
    <ul
      className={cn(
        "list-disc space-y-0.5 pl-4 text-sm leading-5 text-text marker:text-muted",
        className,
      )}
    >
      {/* Two rules can say the same, so only the order tells lines apart. */}
      {lines.map((line, index) => (
        <li key={index} className="wrap-anywhere">
          {text(line)}
        </li>
      ))}
    </ul>
  );
}
