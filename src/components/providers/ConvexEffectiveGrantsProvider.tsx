"use client";

import { useConvexAuth } from "convex/react";
import { useMemo, type ReactNode } from "react";

import {
  EffectiveGrantsProvider,
  type EffectiveGrantsSnapshot,
} from "./EffectiveGrantsContext";
import { useShellSection } from "./shellBootstrap";

/**
 * Feeds `EffectiveGrantsProvider` from the shell bootstrap's grants. Until it
 * settles, or when the member may not read it, the snapshot stays `null`
 * and gated actions stay hidden.
 */
export function ConvexEffectiveGrantsProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const state = useShellSection(
    "effectiveGrants",
    !isLoading && isAuthenticated ? {} : "skip",
  );
  const value = useMemo<EffectiveGrantsSnapshot | null>(() => {
    if (state.status !== "success" || !state.data.ok) return null;
    return { ready: true, grantedCodes: state.data.value.grantedCodes };
  }, [state]);
  return (
    <EffectiveGrantsProvider value={value}>{children}</EffectiveGrantsProvider>
  );
}
