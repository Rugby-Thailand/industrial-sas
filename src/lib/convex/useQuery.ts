"use client";

import {
  useQuery as useLiveQuery,
  useQuery_experimental as useLiveQueryState,
  type OptionalRestArgsOrSkip,
  type UseQueryResult,
} from "convex/react";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReference_future,
  FunctionReturnType,
} from "convex/server";
import type { Value } from "convex/values";
import { useKeepQueryWarm } from "./queryKeepAlive";

type QueryReference =
  FunctionReference<"query"> | FunctionReference_future<"query">;

/**
 * Convex `useQuery`, kept warm for a short while after the reader unmounts so
 * Back to a page seen moments ago shows its data at once. Results are the
 * same live subscription Convex returns; see `QueryKeepAlive`.
 */
export function useQuery<Query extends QueryReference>(
  query: Query,
  ...args: OptionalRestArgsOrSkip<Query>
): FunctionReturnType<Query> | undefined {
  useKeepQueryWarm(query, args[0] as Record<string, Value> | "skip");
  return useLiveQuery(query, ...args);
}

/** Convex `useQuery_experimental`, kept warm like {@link useQuery}. */
export function useQuery_experimental<
  Query extends QueryReference,
  ThrowOnError extends boolean = false,
>(options: {
  query: Query;
  args: FunctionArgs<Query> | "skip";
  throwOnError?: ThrowOnError;
}): UseQueryResult<FunctionReturnType<Query>, ThrowOnError> {
  useKeepQueryWarm(
    options.query,
    options.args as Record<string, Value> | "skip",
  );
  return useLiveQueryState(options);
}
