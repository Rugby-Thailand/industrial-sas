"use client";

import { useConvexAuth, useQuery } from "@/lib/convex/react";

import {
  staffLineRefs,
  type StaffLineContext,
} from "@/lib/convex/staffLineApi";

/**
 * The member's Staff LINE context, or null when the organization lacks Staff
 * LINE (the read is refused). Undefined while loading.
 */
export function useMyLineContext(): StaffLineContext | null | undefined {
  const { isAuthenticated } = useConvexAuth();
  const outcome = useQuery(
    staffLineRefs.context,
    isAuthenticated ? {} : "skip",
  );
  if (outcome === undefined) return undefined;
  return outcome.ok ? outcome.value : null;
}

/**
 * The member's Staff LINE context, or null when My LINE is hidden: the
 * organization lacks Staff LINE or the member has no chat topic.
 * Undefined while loading.
 */
export function useMyLine(): StaffLineContext | null | undefined {
  const context = useMyLineContext();
  return context && context.topics.length === 0 ? null : context;
}
