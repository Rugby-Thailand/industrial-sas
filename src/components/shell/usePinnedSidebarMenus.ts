import { useAuth } from "@clerk/nextjs";
import { useQuery_experimental } from "convex/react";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { clientRef } from "@/lib/convex/clientRef";
import { namedFor } from "@/lib/entryNames";
import { isSwitchedOff } from "@/lib/navigation";
import { quickMenuTile } from "@/lib/quickMenuCatalog";
import { api } from "../../../convex/_generated/api";
import {
  isQuickMenuKey,
  quickMenuReadArgs,
  sameClerkScope,
} from "../../../convex/model/home/quickMenu";

const currentRef = clientRef(api.workspace.quickMenus.current);
const SIDEBAR_PIN_LIMIT = 3;

export function usePinnedSidebarMenus(eligible: boolean) {
  const { isLoaded, userId, orgId } = useAuth();
  const { authenticated } = useWorkspace();
  const granted = useGrantedPermissions();
  const scope =
    isLoaded && userId && orgId && authenticated && eligible
      ? { clerkUserId: userId, clerkOrgId: orgId }
      : null;
  const current = useQuery_experimental({
    query: currentRef,
    args: scope ? quickMenuReadArgs(scope) : "skip",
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
      .filter((key) => !isSwitchedOff(key, granted))
      .slice(0, SIDEBAR_PIN_LIMIT)
      .map((key) => namedFor(quickMenuTile(key), granted)),
    settled,
  };
}
