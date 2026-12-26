import { useContext } from "react";

import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { useCustomerNavigationAccess } from "@/components/providers/CustomerNavigationAccessProvider";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { EntryCounts, StandsInForTime } from "@/components/shell/entryCounts";
import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { usePurchasingAccess } from "@/features/purchasing/PurchasingGate";
import { usePathname } from "@/i18n/navigation";
import { namedFor } from "@/lib/entryNames";
import {
  DESKTOP_NAVIGATION,
  hasNavigationPermission,
  isActivePath,
  PURCHASING_NAVIGATION,
  PURCHASING_SETTINGS_ITEM,
  ROUTES,
  visibleDesktopNavigation,
  type NavigationItem,
  type NavigationSection,
} from "@/lib/navigation";
import { HOME_ELIGIBILITY_PERMISSIONS } from "../../../convex/model/home/quickMenu";

const APPROVALS = "hr.approvals";
const TEAM = "hr.team";

/**
 * Approvals and Team today belong to whoever reviews a team or HR's requests.
 * Somebody who stands in for one, or is named on a flow, needs no permission
 * of their own: they get Approvals while something waits and while they are on
 * its page, and Team today while they look after somebody else's team.
 */
function withEntries(
  sections: readonly NavigationSection[],
  keys: readonly string[],
): readonly NavigationSection[] {
  if (keys.length === 0) return sections;
  const isEntry = (item: NavigationItem) => keys.includes(item.key);
  const hr = DESKTOP_NAVIGATION.find((section) => section.items.some(isEntry));
  return sections.map((section) =>
    section.labelKey === hr?.labelKey
      ? {
          ...section,
          items: hr.items.filter(
            (item) => isEntry(item) || section.items.includes(item),
          ),
        }
      : section,
  );
}

/**
 * The member's permitted menu, as the sidebar shows it, and whether it is
 * final. Warehouse, customer, HR, Purchasing and AI usage grants settle independently.
 */
export function useVisibleNavigation(): {
  readonly sections: readonly NavigationSection[];
  readonly showHome: boolean;
  readonly settled: boolean;
} {
  const workspace = useWorkspace();
  const hr = useHrAccess();
  const usage = useAiUsageAccess();
  const customer = useCustomerNavigationAccess();
  const purchasing = usePurchasingAccess(workspace.authenticated);
  const granted = useGrantedPermissions();
  const purchasingGrants = purchasing?.ok ? purchasing.value.permissions : [];
  const purchasingItems = [
    ...PURCHASING_NAVIGATION.items,
    PURCHASING_SETTINGS_ITEM,
  ].filter((item) =>
    hasNavigationPermission(
      item.permissionCodes,
      purchasingGrants,
      item.permissionMode,
    ),
  );
  const waiting = useContext(EntryCounts)[APPROVALS] ?? 0;
  const pathname = usePathname();
  const standsIn = useContext(StandsInForTime) === true;
  const standard = withEntries(visibleDesktopNavigation(granted), [
    ...(waiting > 0 || isActivePath(pathname, ROUTES.hrApprovals)
      ? [APPROVALS]
      : []),
    ...(standsIn ? [TEAM] : []),
  ]);
  // Customers are a module of their own in the menu.
  const ofCustomers = (item: NavigationItem) =>
    isActivePath(item.href, ROUTES.customers);
  const customers = standard.flatMap((section) =>
    section.items.filter(ofCustomers),
  );
  const named = (item: NavigationItem) => namedFor(item, granted);
  const sections: NavigationSection[] = [
    { labelKey: "customers", items: customers },
    {
      labelKey: PURCHASING_NAVIGATION.labelKey,
      items: purchasingItems,
    },
    ...standard.map((section) => ({
      ...section,
      items: section.items.filter((item) => !ofCustomers(item)).map(named),
    })),
  ];
  const showHome = HOME_ELIGIBILITY_PERMISSIONS.some(
    (code) => granted.includes(code) || purchasingGrants.includes(code),
  );
  const settled =
    (workspace.permissionsReady || workspace.denied || workspace.failed) &&
    !customer.loading &&
    hr.status !== "LOADING" &&
    usage.status !== "LOADING" &&
    (!workspace.authenticated || purchasing !== undefined);
  return {
    sections: sections.filter((section) => section.items.length > 0),
    showHome,
    settled,
  };
}
