"use client";

import { useConvexAuth, useQuery } from "convex/react";

import {
  staffLineRefs,
  type StaffLineContext,
} from "@/lib/convex/staffLineApi";

/**
 * The member's Staff LINE context, or null when My LINE is hidden: the
 * organization lacks Staff LINE (the read is refused) or the member has no
 * chat topic. Undefined while loading.
 */
export function useMyLine(): StaffLineContext | null | undefined {
  const { isAuthenticated } = useConvexAuth();
  const outcome = useQuery(
    staffLineRefs.context,
    isAuthenticated ? {} : "skip",
  );
  if (outcome === undefined) return undefined;
  return outcome.ok && outcome.value.topics.length > 0 ? outcome.value : null;
}
