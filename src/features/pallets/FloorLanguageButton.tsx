"use client";

import { Check, Languages } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useLocaleSwitch } from "@/components/shell/LocaleSwitcher";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { IconButton } from "@/components/ui/IconButton";
import { useFloorLanguage } from "@/i18n/FloorLanguage";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { LANGUAGE_WORDS } from "../../../convex/model/stock/languages";

/**
 * The language of this phone. With Thai and English only, one tap changes it.
 * Otherwise it opens the list, each language in its own letters.
 */
export function FloorLanguageButton() {
  const t = useTranslations("PalletsFloor.today");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const settings = useQuery(
    stockSettingsRefs.get,
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId
      ? { warehouseId: selectedWarehouseId }
      : "skip",
  );
  const locale = useLocale();
  const address = useLocaleSwitch();
  const { language, choose } = useFloorLanguage();
  const others = settings?.ok ? settings.value.rules.floorLanguages : [];
  if (!others.length)
    return (
      // A wider screen has its switch at the top.
      <IconButton
        className="sm:hidden"
        label={t("language")}
        pending={address.isPending}
        keepFocusWhilePending
        onClick={address.choose}
      >
        <Languages aria-hidden="true" />
      </IconButton>
    );
  const now = language ?? locale;
  const row = (id: string, label: string, onSelect: () => void) => ({
    ...{ id, label, lang: id, onSelect },
    ...(id === now ? { icon: Check, current: true } : {}),
  });
  /** What has no words in a language of the floor is Thai, as on the wall. */
  const go = (to: string) => {
    if (to !== locale) address.choose();
  };
  return (
    <ActionMenu
      actions={[
        ...(["th", "en"] as const).map((id) =>
          row(id, id === "th" ? "ไทย" : "English", () => {
            choose(null);
            go(id);
          }),
        ),
        ...others.map((id) =>
          row(id, LANGUAGE_WORDS[id], () => {
            choose(id);
            go("th");
          }),
        ),
      ]}
    >
      <IconButton
        label={t("languages")}
        pending={address.isPending}
        keepFocusWhilePending
      >
        <Languages aria-hidden="true" />
      </IconButton>
    </ActionMenu>
  );
}
