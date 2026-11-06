"use client";

import { useTranslations } from "next-intl";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";

/** Reference material follows both result sections; it owns no task or data. */
export function StorageCatalogueGuidance() {
  const t = useTranslations("StorageLayouts");
  return (
    <CollapsibleSection label={t("layoutActions.vocab.title")}>
      <div className="max-w-prose space-y-4 text-sm leading-relaxed text-muted">
        <div className="space-y-1">
          <p className="font-medium text-text">{t("planningNotice")}</p>
          <p>
            {t.rich("planningNoticeBody", {
              activate: (text) => (
                <span className="whitespace-nowrap">{text}</span>
              ),
            })}
          </p>
        </div>
        <div className="space-y-2">
          <p className="font-medium text-text">
            {t("layoutActions.vocab.path")}
          </p>
          <p>{t("layoutActions.vocab.spot")}</p>
          <p>{t("layoutActions.vocab.positions")}</p>
          <p>{t("layoutActions.vocab.unavailable")}</p>
        </div>
      </div>
    </CollapsibleSection>
  );
}
