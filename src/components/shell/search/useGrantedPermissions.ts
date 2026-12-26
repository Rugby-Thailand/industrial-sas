import { useMemo } from "react";

import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { useCustomerNavigationAccess } from "@/components/providers/CustomerNavigationAccessProvider";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";

import { MODULE_ENTRY_PERMISSION } from "../../../../convex/model/home/quickMenu";

/** The grants used by the sidebar and global search. */
export function useGrantedPermissions(): readonly string[] {
  const workspace = useWorkspace();
  const hr = useHrAccess();
  const usage = useAiUsageAccess();
  const { permissions: customerGrants } = useCustomerNavigationAccess();
  const effective = useEffectiveGrants();
  const storage = workspace.permissionsReady
    ? workspace.navigationPermissions
    : null;
  const hrGrants = hr.status === "READY" ? hr.permissions : null;
  const usageGrants = usage.status === "READY" ? usage.permissions : null;
  const effectiveGrants = effective?.ready ? effective.grantedCodes : null;
  return useMemo(
    () => [
      ...new Set([
        ...(storage === null
          ? []
          : [MODULE_ENTRY_PERMISSION.planner, ...storage]),
        ...customerGrants,
        ...(hrGrants ?? []),
        ...(usageGrants ?? []),
        ...(effectiveGrants ?? []),
      ]),
    ],
    [storage, customerGrants, hrGrants, usageGrants, effectiveGrants],
  );
}
