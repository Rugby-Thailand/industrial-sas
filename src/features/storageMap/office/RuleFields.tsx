"use client";

import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { SectionHeader } from "@/components/ui/SectionHeader";
import type { StockRules } from "../../../../convex/model/stock/settings";
import { Choices } from "../parts/Choices";
import { NumberBox } from "../parts/NumberBox";
import { RULE_LIMITS, type NumberRule, type RuleEdit } from "./rules";

const SUGGEST = ["SAME", "FILL", "EMPTY"] as const;
const SHORT = ["KEEP", "BLOCK"] as const;

/** How the warehouse works, by what the rules are about. */
export function RuleFields({
  rules,
  onChange,
  errorOf,
}: {
  readonly rules: Required<RuleEdit>;
  readonly onChange: (part: RuleEdit) => void;
  readonly errorOf: (field: keyof StockRules) => string | undefined;
}) {
  const t = useTranslations("StockOffice.settings");
  const number = (field: NumberRule, unit: string, hint?: string) => {
    const { min, max } = RULE_LIMITS[field];
    return (
      <NumberBox
        label={t(field)}
        unit={unit}
        {...(hint === undefined ? {} : { hint })}
        min={min}
        max={max}
        value={rules[field]}
        onChange={(value) => onChange({ [field]: value })}
        error={errorOf(field)}
      />
    );
  };
  const tick = (field: "scanLabels" | "secondApprover" | "blindCounts") => (
    <CheckboxField
      label={t(field)}
      description={t(`${field}Help`)}
      checked={rules[field] === true}
      onChange={(event) => onChange({ [field]: event.target.checked })}
    />
  );
  return (
    <>
      <Part title={t("putting")}>
        <Choices
          label={t("suggest")}
          value={rules.suggest}
          options={SUGGEST.map((value) => ({
            value,
            label: t(`suggests.${value}`),
            help: t(`suggestHelp.${value}`),
          }))}
          onValueChange={(suggest) => onChange({ suggest })}
        />
        {tick("scanLabels")}
      </Part>
      <Part title={t("goods")}>
        <Choices
          label={t("shortShipments")}
          value={rules.shortShipments}
          options={SHORT.map((value) => ({
            value,
            label: t(`short.${value}`),
            help: t(`shortHelp.${value}`),
          }))}
          onValueChange={(shortShipments) => onChange({ shortShipments })}
        />
        {number(
          "overReceivePercent",
          t("percentMore"),
          t("overReceivePercentHelp"),
        )}
      </Part>
      <Part title={t("counting")}>
        {tick("secondApprover")}
        {tick("blindCounts")}
        {number("countEveryDays", t("days"), t("countEveryDaysHelp"))}
      </Part>
      <Part title={t("warnings")}>
        {number("fullPercent", "%")}
        {number("oldDays", t("days"), t("shared"))}
        {number("expirySoonDays", t("days"))}
      </Part>
    </>
  );
}

function Part({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <SectionHeader id={id} level={3} title={title} />
      {children}
    </section>
  );
}
