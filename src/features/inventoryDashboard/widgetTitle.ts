"use client";

import { useTranslations } from "next-intl";
import type { DashboardSettingsValues } from "../../../convex/model/dashboard/settings";
import type { WidgetKey } from "./widgets/registry";

type DaysSetting = "soonDays" | "oldStockDays";

/**
 * The message each card shows as its title, and the setting its `{days}`
 * names, so Customize and Add widget call a widget what its card does.
 */
const TITLES: Record<WidgetKey, readonly [string, DaysSetting?]> = {
  doNow: ["doNow.title"],
  lateTile: ["tiles.late"],
  soonTile: ["tiles.soon", "soonDays"],
  howLate: ["howLate.title"],
  lateList: ["lateList.title"],
  shipSoon: ["shipSoon.title", "soonDays"],
  lateByCustomer: ["lateByCustomer.title"],
  longerThanUsual: ["longer.title"],
  jobsInStock: ["stock.inStock"],
  oldStock: ["stock.oldTitle", "oldStockDays"],
  stockAge: ["stock.ageTitle"],
  byCustomer: ["stock.byCustomerTitle"],
  spaceUsed: ["space.usedTitle"],
  fullZones: ["space.fullTitle"],
  zoneList: ["space.listTitle"],
  spaceMap: ["spaceMap.title"],
  spaceInsights: ["spaceInsights.title"],
  onTime: ["stats.onTimeTitle"],
  daysInStock: ["stats.daysInStockTitle"],
  deliveryPerformance: ["stats.performanceTitle"],
  flow: ["stats.flowTitle"],
  palletFlow: ["stats.palletFlowTitle"],
  oldStockShare: ["stats.oldShareTitle"],
  daysInStockByCustomer: ["stats.byCustomerTitle"],
  dataQuality: ["quality.title"],
};

/** A widget's name as its card shows it, with this warehouse's settings. */
export function useWidgetTitle(settings: DashboardSettingsValues) {
  const t = useTranslations("InventoryDashboard");
  return (key: WidgetKey) => {
    const [message, days] = TITLES[key];
    return t(message, {
      days: days === undefined ? 0 : settings[days],
      pct: settings.zoneFullPct,
    });
  };
}
