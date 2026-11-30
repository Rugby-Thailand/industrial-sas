import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { useCustomerNavigationAccess } from "@/components/providers/CustomerNavigationAccessProvider";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useGrantedPermissions } from "@/components/shell/search/GlobalSearchProvider";
import { usePurchasingAccess } from "@/features/purchasing/PurchasingGate";
import {
  hasNavigationPermission,
  PURCHASING_NAVIGATION,
  PURCHASING_SETTINGS_ITEM,
  ROUTES,
  visibleDesktopNavigation,
  type NavigationSection,
} from "@/lib/navigation";
import { HOME_ELIGIBILITY_PERMISSIONS } from "../../../convex/model/home/quickMenu";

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
  const purchasingItems = PURCHASING_NAVIGATION.items.filter((item) =>
    hasNavigationPermission(
      item.permissionCodes,
      purchasingGrants,
      item.permissionMode,
    ),
  );
  const settingsOnly =
    purchasingItems.length === 0 &&
    hasNavigationPermission(
      PURCHASING_SETTINGS_ITEM.permissionCodes,
      purchasingGrants,
      PURCHASING_SETTINGS_ITEM.permissionMode,
    );
  const standard = visibleDesktopNavigation(granted);
  const customers = standard.flatMap((section) =>
    section.items.filter((item) => item.href === ROUTES.customers),
  );
  const sections: NavigationSection[] = [
    { labelKey: "customers", items: customers },
    {
      labelKey: PURCHASING_NAVIGATION.labelKey,
      items: settingsOnly ? [PURCHASING_SETTINGS_ITEM] : purchasingItems,
    },
    ...standard.map((section) => ({
      ...section,
      items: section.items.filter((item) => item.href !== ROUTES.customers),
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
