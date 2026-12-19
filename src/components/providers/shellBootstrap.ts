"use client";

import { useQuery_experimental, type UseQueryResult } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { useMemo } from "react";

import { clientRef } from "@/lib/convex/clientRef";
import { api } from "../../../convex/_generated/api";

/**
 * The shell's start-up reads (`session/bootstrap:current`): the storage
 * workspace, HR display access, AI usage access and effective grants.
 *
 * Each provider asks for its own section. The Convex client shares one
 * subscription between identical query and arguments, so the four providers
 * make one server call. Each section answers in the shape of its former
 * standalone query: pending, an error carrying the same failure code, or the
 * `{ ok }` outcome, so providers keep their loading, refusal and retry rules.
 */
export const shellBootstrapRef = clientRef(api.session.bootstrap.current);

type Bootstrap = FunctionReturnType<typeof shellBootstrapRef>;
type Sections = Extract<Bootstrap, { ok: true }>["value"];
export type ShellSectionName = keyof Sections;
type Denial = Extract<Bootstrap, { ok: false }>;
type SectionAnswer<Name extends ShellSectionName> = Exclude<
  Sections[Name],
  { failure: unknown }
>;
/** The section in the shape its standalone query returned. */
export type ShellSectionOutcome<Name extends ShellSectionName> =
  SectionAnswer<Name> | Denial;

export function useShellSection<Name extends ShellSectionName>(
  name: Name,
  args: { readonly refreshKey?: number } | "skip",
): UseQueryResult<ShellSectionOutcome<Name>> {
  const state = useQuery_experimental({ query: shellBootstrapRef, args });
  const data = state.status === "success" ? state.data : undefined;
  const error = state.status === "error" ? state.error : undefined;
  return useMemo((): UseQueryResult<ShellSectionOutcome<Name>> => {
    if (error !== undefined) return { status: "error", error };
    if (data === undefined) return { status: "pending" };
    // Refused by the Home gate, which every section gate is part of.
    if (!data.ok) return { status: "success", data };
    const section = data.value[name];
    if ("failure" in section)
      return {
        status: "error",
        error: new ConvexError({ ...section.failure }),
      };
    return {
      status: "success",
      data: section as ShellSectionOutcome<Name>,
    };
  }, [data, error, name]);
}
