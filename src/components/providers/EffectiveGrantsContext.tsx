"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import {
  createActionChecker,
  type ActionChecker,
  type EffectiveGrantsInput,
  type PermissionMode,
} from "@/lib/authorization/effectiveGrants";

export interface EffectiveGrantsSnapshot {
  readonly ready: boolean;
  readonly permissionMode: PermissionMode;
  readonly grantedCodes: readonly string[];
  readonly switchedOffKeys: readonly string[];
}

const EffectiveGrantsContext = createContext<EffectiveGrantsSnapshot | null>(
  null,
);

/**
 * Provides organization effective grants (`permissionMode`, `grantedCodes`,
 * `switchedOffKeys`) to descendant screens and navigation components.
 * When absent, callers fall back to their existing feature-specific queries so
 * legacy callers and isolated tests keep working unchanged.
 */
export function EffectiveGrantsProvider({
  value,
  children,
}: {
  readonly value: EffectiveGrantsSnapshot | null;
  readonly children: ReactNode;
}) {
  return (
    <EffectiveGrantsContext.Provider value={value}>
      {children}
    </EffectiveGrantsContext.Provider>
  );
}

export function useEffectiveGrants(): EffectiveGrantsSnapshot | null {
  return useContext(EffectiveGrantsContext);
}

/**
 * Returns a registry-backed `can(featureKey, action)` checker. Uses the
 * nearest `EffectiveGrantsProvider` snapshot when ready; otherwise falls back
 * to `fallback`.
 */
export function useActionChecker(
  fallback: EffectiveGrantsInput,
): ActionChecker {
  const snapshot = useEffectiveGrants();
  const mode = snapshot?.ready
    ? snapshot.permissionMode
    : fallback.permissionMode;
  const grantedCodes = snapshot?.ready
    ? snapshot.grantedCodes
    : fallback.grantedCodes;
  const switchedOffKeys = snapshot?.ready
    ? snapshot.switchedOffKeys
    : fallback.switchedOffKeys;
  return useMemo(
    () =>
      createActionChecker({
        permissionMode: mode,
        grantedCodes,
        switchedOffKeys,
      }),
    [mode, grantedCodes, switchedOffKeys],
  );
}
