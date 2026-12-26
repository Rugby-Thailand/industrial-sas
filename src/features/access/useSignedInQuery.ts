"use client";

import { useConvexAuth, type OptionalRestArgsOrSkip } from "convex/react";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";

import { useQuery } from "@/lib/convex/react";

/**
 * `useQuery` that waits for sign-in. After a hard load the page renders
 * before Convex has the sign-in token, and a read sent then is refused with
 * an error that replaces the whole page.
 */
export function useSignedInQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const ready = !isLoading && isAuthenticated;
  // Convex types optional arguments as a conditional rest tuple; this is it.
  return useQuery(
    query,
    ...([ready ? args : "skip"] as OptionalRestArgsOrSkip<Query>),
  );
}
