"use client";

import { useTranslations } from "next-intl";
import type { DashboardSettingsValues } from "../../../../convex/model/dashboard/settings";
import type { WidgetDefinition } from "./registry";

/**
 * A widget's title from its registry entry, filled with this warehouse's
 * settings: the card and Customize both name a widget this way.
 */
export function useWidgetTitle(settings: DashboardSettingsValues) {
  const t = useTranslations("InventoryDashboard");
  return ({ title, titleValues = {} }: WidgetDefinition) =>
    t(
      title,
      Object.fromEntries(
        Object.entries(titleValues).map(([name, field]) => [
          name,
          settings[field],
        ]),
      ),
    );
}
