"use client";

import { useTranslations } from "next-intl";

import { DescriptionList } from "@/components/ui/DescriptionList";
import { SectionCard } from "@/components/ui/SectionCard";
import { Tag } from "@/components/ui/Tag";

const PLACES = {
  console: [
    ["webhook", true],
    ["redelivery", true],
    ["groups", true],
  ],
  manager: [
    ["chat", false],
    ["greeting", false],
    ["auto", false],
  ],
} as const;

/** What has to be set at LINE itself. The app cannot see it. */
export function InLineSection() {
  const t = useTranslations("CustomerLine.settings.inLine");
  return (
    <SectionCard title={t("title")}>
      <p className="text-sm text-muted">{t("hint")}</p>
      {(["console", "manager"] as const).map((place) => (
        <section key={place} className="grid gap-1.5">
          <h3 className="text-xs font-semibold text-muted">{t(place)}</h3>
          <DescriptionList
            layout="lines"
            items={PLACES[place].map(([name, on]) => ({
              id: name,
              label: t(name),
              value: <Tag tone="neutral">{t(on ? "on" : "off")}</Tag>,
            }))}
          />
        </section>
      ))}
    </SectionCard>
  );
}
