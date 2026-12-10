"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface EffectiveGrantsSnapshot {
  readonly ready: boolean;
  readonly grantedCodes: readonly string[];
}

const EffectiveGrantsContext = createContext<EffectiveGrantsSnapshot | null>(
  null,
);

/**
 * Provides the member's effective grants (`grantedCodes`) to descendant
 * screens and navigation components. Read them through `useCan`.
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
