import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { useCustomerNavigationAccess } from "@/components/providers/CustomerNavigationAccessProvider";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useGrantedPermissions } from "@/components/shell/search/GlobalSearchProvider";
import { usePurchasingAccess } from "@/features/purchasing/PurchasingGate";
import {
  hasNavigationPermission,
  PURCHASING_NAVIGATION,
  visibleDesktopNavigation,
  type NavigationSection,
} from "@/lib/navigation";

/**
 * The member's permitted menu, as the sidebar shows it, and whether it is
 * final. Warehouse, customer, HR, Purchasing and AI usage grants settle independently.
 */
export function useVisibleNavigation(): {
  readonly sections: readonly NavigationSection[];
  readonly settled: boolean;
} {
  const workspace = useWorkspace();
  const hr = useHrAccess();
  const usage = useAiUsageAccess();
  const customer = useCustomerNavigationAccess();
  const purchasing = usePurchasingAccess(workspace.authenticated);
  const standard = visibleDesktopNavigation(useGrantedPermissions());
  const purchasingItems = purchasing?.ok
    ? PURCHASING_NAVIGATION.items.filter((item) =>
        hasNavigationPermission(
          item.permissionCodes,
          purchasing.value.permissions,
          item.permissionMode,
        ),
      )
    : [];
  const sections =
    purchasingItems.length > 0
      ? [...standard, { ...PURCHASING_NAVIGATION, items: purchasingItems }]
      : standard;
  const settled =
    (workspace.permissionsReady || workspace.denied || workspace.failed) &&
    !customer.loading &&
    hr.status !== "LOADING" &&
    usage.status !== "LOADING" &&
    (!workspace.authenticated || purchasing !== undefined);
  return { sections, settled };
}
