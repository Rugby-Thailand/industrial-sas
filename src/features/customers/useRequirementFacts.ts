"use client";

import { useFormatter, useTranslations } from "next-intl";
import {
  RULE_SCOPES,
  type CustomerRequirements,
} from "../../../convex/model/customers/requirements";

export interface RequirementFact {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}

/** Requirements as labelled facts, for the card and the old-and-new review. */
export function useRequirementFacts() {
  const t = useTranslations("CustomerProfile.requirements");
  const work = useTranslations("CustomerWork");
  const format = useFormatter();
  return (
    requirements: CustomerRequirements | null | undefined,
  ): readonly RequirementFact[] => {
    if (!requirements) return [];
    const { palletType, maxStackHeightMm, documents, labelNote, rules } =
      requirements;
    const allowed = (value: boolean | undefined) =>
      value === undefined ? undefined : t(value ? "allowed" : "notAllowed");
    const facts: readonly (readonly [string, string, string | undefined])[] = [
      ["palletType", t("pallet"), palletType && t(`palletType.${palletType}`)],
      [
        "maxStackHeightMm",
        t("stackHeight"),
        maxStackHeightMm === undefined
          ? undefined
          : t("metres", { metres: maxStackHeightMm / 1000 }),
      ],
      ["mixedLots", t("mixedLots"), allowed(requirements.mixedLotsAllowed)],
      [
        "partialDelivery",
        t("partialDelivery"),
        allowed(requirements.partialDeliveryAllowed),
      ],
      [
        "documents",
        t("documents"),
        documents?.length
          ? format.list(documents.map((entry) => work(`document.${entry}`)))
          : undefined,
      ],
      ["labelNote", t("label"), labelNote],
      ...RULE_SCOPES.map(
        (scope) =>
          [
            `rules.${scope}`,
            t(`scope.${scope}`),
            rules
              .filter((rule) => rule.appliesTo === scope)
              .map((rule) => rule.text)
              .join("\n") || undefined,
          ] as const,
      ),
    ];
    return facts.flatMap(([id, label, value]) =>
      value ? [{ id, label, value }] : [],
    );
  };
}
