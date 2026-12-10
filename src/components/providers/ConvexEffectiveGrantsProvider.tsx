"use client";

import { useConvexAuth, useQuery_experimental } from "convex/react";
import { useMemo, type ReactNode } from "react";

import { clientRef } from "@/lib/convex/clientRef";
import { api } from "../../../convex/_generated/api";
import {
  EffectiveGrantsProvider,
  type EffectiveGrantsSnapshot,
} from "./EffectiveGrantsContext";

export const effectiveGrantsRef = clientRef(
  api.authorization.roles.getMyEffectiveGrants,
);

/**
 * Feeds `EffectiveGrantsProvider` from `getMyEffectiveGrants`. Until it
 * settles, or when the member may not read it, the snapshot stays `null`
 * and gated actions stay hidden.
 */
export function ConvexEffectiveGrantsProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const state = useQuery_experimental({
    query: effectiveGrantsRef,
    args: !isLoading && isAuthenticated ? {} : "skip",
  });
  const value = useMemo<EffectiveGrantsSnapshot | null>(() => {
    if (state.status !== "success" || !state.data.ok) return null;
    return { ready: true, grantedCodes: state.data.value.grantedCodes };
  }, [state]);
  return (
    <EffectiveGrantsProvider value={value}>{children}</EffectiveGrantsProvider>
  );
}
