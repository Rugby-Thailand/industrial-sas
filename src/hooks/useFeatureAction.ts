"use client";

import {
  useActionChecker,
  useEffectiveGrants,
} from "@/components/providers/EffectiveGrantsContext";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import type {
  ActionChecker,
  EffectiveAction,
} from "@/lib/authorization/effectiveGrants";

/**
 * Workspace-backed action checker. Uses `EffectiveGrantsProvider` when
 * mounted and ready; otherwise falls back to `useWorkspace()` navigation
 * permissions in `"legacy"` mode so existing callers and tests stay unchanged.
 */
export function useWorkspaceActionChecker(): {
  readonly ready: boolean;
  readonly can: ActionChecker;
} {
  const { permissionsReady, navigationPermissions } = useWorkspace();
  const effective = useEffectiveGrants();
  const ready = effective ? effective.ready : permissionsReady;
  const can = useActionChecker({
    permissionMode: "legacy",
    grantedCodes: permissionsReady ? navigationPermissions : [],
  });
  return { ready, can };
}

/** Convenience boolean for a single `(featureKey, action)` affordance. */
export function useWorkspaceFeatureAction(
  featureKey: string,
  action: EffectiveAction,
  extraKey?: string,
): boolean {
  const { ready, can } = useWorkspaceActionChecker();
  return ready && can(featureKey, action, extraKey);
}
