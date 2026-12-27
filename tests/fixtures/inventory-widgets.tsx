// First: the dashboard mocks, before any app module loads.
import { flushQueries, READ, TODAY } from "./inventory-ui";
import type { ComponentType } from "react";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import type { DashboardContext } from "@/features/inventoryDashboard/dashboardApi";
import {
  NO_FILTERS,
  type DashboardFilterState,
} from "@/features/inventoryDashboard/dashboardState";
import { pagePeriod } from "@/features/inventoryDashboard/period";
import type { WidgetProps } from "@/features/inventoryDashboard/widgets/parts";
import {
  WIDGETS,
  type WidgetKey,
} from "@/features/inventoryDashboard/widgets/registry";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../convex/model/dashboard/settings";
import { renderWithIntl } from "./intl-render";

/** What a card reads with: warehouse A on `TODAY`, default settings. */
export function dashboardContext(
  filters: DashboardFilterState = NO_FILTERS,
): DashboardContext {
  return {
    warehouseId: "warehouse-a",
    today: TODAY,
    timezone: "Asia/Bangkok",
    filters,
    page: pagePeriod(null, TODAY, 25),
    settings: DEFAULT_DASHBOARD_SETTINGS,
    hasPlacements: true,
    hasPalletJobs: false,
  };
}

/**
 * One card at full width, for a member with `grants` (dashboard Read);
 * `readWith` draws it again with another context (a new day, new filters).
 */
export async function renderWidget(
  key: WidgetKey,
  Widget: ComponentType<WidgetProps>,
  {
    ctx = dashboardContext(),
    grants = [READ],
  }: { ctx?: DashboardContext; grants?: readonly string[] } = {},
) {
  const card = (context: DashboardContext) => (
    <EffectiveGrantsProvider value={{ ready: true, grantedCodes: grants }}>
      <div className="grid grid-cols-2">
        <Widget ctx={context} size="full" definition={WIDGETS[key]} />
      </div>
    </EffectiveGrantsProvider>
  );
  const result = renderWithIntl(card(ctx), {
    finishedGoodsWorkflow: "inventoryDashboard",
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  await flushQueries();
  return {
    ...result,
    readWith: async (next: DashboardContext) => {
      result.rerender(card(next));
      await flushQueries();
    },
  };
}
