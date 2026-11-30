import { useAuth } from "@clerk/nextjs";
import { useQuery_experimental } from "convex/react";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { quickMenuTile } from "@/features/dashboard/quickMenuCatalog";
import { sameClerkScope } from "@/features/dashboard/quickMenuStore";
import { clientRef } from "@/lib/convex/clientRef";
import { api } from "../../../convex/_generated/api";
import { isQuickMenuKey } from "../../../convex/model/home/quickMenu";

const currentRef = clientRef(api.workspace.quickMenus.current);
const SIDEBAR_PIN_LIMIT = 3;

export function usePinnedSidebarMenus(eligible: boolean) {
  const { isLoaded, userId, orgId } = useAuth();
  const { authenticated } = useWorkspace();
  const scope =
    isLoaded && userId && orgId && authenticated && eligible
      ? { clerkUserId: userId, clerkOrgId: orgId }
      : null;
  const current = useQuery_experimental({
    query: currentRef,
    args: scope
      ? { expectedClerkScope: scope, includePurchasing: true }
      : "skip",
  });
  const settled = scope === null || current.status !== "pending";
  if (
    !scope ||
    current.status !== "success" ||
    !current.data.ok ||
    !sameClerkScope(current.data.value.clerkScope, scope)
  )
    return { items: [], settled };
  return {
    items: current.data.value.pinnedKeys
      .filter(isQuickMenuKey)
      .slice(0, SIDEBAR_PIN_LIMIT)
      .map(quickMenuTile),
    settled,
  };
}
