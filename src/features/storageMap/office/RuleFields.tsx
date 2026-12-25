"use client";

import {
  ClipboardCheck,
  EyeOff,
  Forklift,
  QrCode,
  TriangleAlert,
  Truck,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Disclosure } from "@/components/ui/Disclosure";
import type { StockRules } from "../../../../convex/model/stock/settings";
import { Choices, Toggles } from "../parts/Choices";
import { INLINE } from "../parts/fields";
import { NumberBox } from "../parts/NumberBox";
import { RULE_LIMITS, type NumberRule, type RuleEdit } from "./rules";

const SUGGEST = ["SAME", "FILL", "EMPTY"] as const;
const SHORT = ["KEEP", "BLOCK"] as const;

/** How the warehouse works, by what the rules are about. */
export function RuleFields({
  rules,
  onChange,
  errorOf,
  disabled,
}: {
  readonly rules: Required<RuleEdit>;
  readonly onChange: (part: RuleEdit) => void;
  readonly errorOf: (field: keyof StockRules) => string | undefined;
  readonly disabled: boolean;
}) {
  const t = useTranslations("StockOffice.settings");
  const number = (field: NumberRule, unit: string) => {
    const { min, max } = RULE_LIMITS[field];
    return (
      <NumberBox
        className={INLINE}
        label={t(field)}
        unit={unit}
        min={min}
        max={max}
        value={rules[field]}
        onChange={(value) => onChange({ [field]: value })}
        error={errorOf(field)}
      />
    );
  };
  const toggle = (
    field: "scanLabels" | "secondApprover" | "blindCounts",
    icon: LucideIcon,
  ) => ({
    label: t(field),
    icon,
    help: t(`${field}Help`),
    on: rules[field] === true,
    onChange: (on: boolean) => onChange({ [field]: on }),
  });
  const part = (
    icon: LucideIcon,
    title: string,
    now: string,
    fields: readonly (keyof StockRules)[],
    children: ReactNode,
  ) => (
    <Disclosure
      level={3}
      icon={icon}
      label={title}
      badge={now}
      // What cannot be saved is in sight.
      {...(fields.some((field) => errorOf(field) !== undefined) && {
        open: true,
      })}
    >
      <fieldset disabled={disabled} className="space-y-3">
        <legend className="sr-only">{title}</legend>
        {children}
      </fieldset>
    </Disclosure>
  );
  return (
    <div className="space-y-2">
      {part(
        Forklift,
        t("putting"),
        t(`suggests.${rules.suggest ?? "SAME"}`),
        ["suggest", "scanLabels"],
        <>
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
          <Toggles
            hideLabel
            label={t("scanLabels")}
            options={[toggle("scanLabels", QrCode)]}
          />
        </>,
      )}
      {part(
        Truck,
        t("goods"),
        t(`short.${rules.shortShipments ?? "KEEP"}`),
        ["shortShipments", "overReceivePercent"],
        <>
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
          {number("overReceivePercent", "%")}
        </>,
      )}
      {part(
        ClipboardCheck,
        t("counting"),
        `${rules.countEveryDays ?? "–"} ${t("days")}`,
        ["secondApprover", "blindCounts", "countEveryDays"],
        <>
          <Toggles
            hideLabel
            label={t("counting")}
            options={[
              toggle("secondApprover", UserCheck),
              toggle("blindCounts", EyeOff),
            ]}
          />
          {number("countEveryDays", t("days"))}
        </>,
      )}
      {part(
        TriangleAlert,
        t("warnings"),
        `${rules.fullPercent ?? "–"}% · ${rules.oldDays ?? "–"} · ${rules.expirySoonDays ?? "–"} ${t("days")}`,
        ["fullPercent", "oldDays", "expirySoonDays"],
        <>
          {number("fullPercent", "%")}
          {number("oldDays", t("days"))}
          {number("expirySoonDays", t("days"))}
        </>,
      )}
    </div>
  );
}
