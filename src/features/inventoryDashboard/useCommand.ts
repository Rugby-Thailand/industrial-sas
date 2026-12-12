"use client";

import { useMutation } from "convex/react";
import type { FunctionArgs, FunctionReference } from "convex/server";
import { useRef, useState } from "react";
import type { RefValue } from "@/lib/convex/clientRef";

type CommandRef = FunctionReference<"mutation">;
/** What the dashboard's commands answer inside an allowed outcome. */
type Answer<Ref extends CommandRef> = RefValue<Ref>;

export type CommandResult<Ref extends CommandRef> =
  | {
      readonly status: "saved";
      readonly value: Extract<Answer<Ref>, { ok: true }>;
    }
  | {
      readonly status: "refused";
      readonly code: string;
      readonly value: Extract<Answer<Ref>, { ok: false }>;
    }
  /** Authorization refused it: the grant changed since the page loaded. */
  | { readonly status: "denied" }
  /** No answer arrived; saving again resends the same request. */
  | { readonly status: "failed" };

type Input<Ref extends CommandRef> = Omit<FunctionArgs<Ref>, "requestId">;

/**
 * Runs a customization save with a request ID. When no answer arrived, the
 * next run with the same input reuses the ID, so the server's receipt
 * answers it instead of saving twice.
 */
export function useCommand<Ref extends CommandRef>(ref: Ref) {
  const mutate = useMutation(ref);
  const [pending, setPending] = useState(false);
  const unanswered = useRef<{ key: string; requestId: string } | null>(null);
  async function run(input: Input<Ref>): Promise<CommandResult<Ref>> {
    const key = JSON.stringify(input);
    const requestId =
      unanswered.current?.key === key
        ? unanswered.current.requestId
        : crypto.randomUUID();
    unanswered.current = { key, requestId };
    setPending(true);
    try {
      const outcome = (await mutate({
        ...input,
        requestId,
      } as FunctionArgs<Ref>)) as {
        ok: boolean;
        value?: { ok: boolean; code?: string };
      };
      unanswered.current = null;
      if (!outcome.ok || !outcome.value) return { status: "denied" };
      return outcome.value.ok
        ? { status: "saved", value: outcome.value as never }
        : {
            status: "refused",
            code: outcome.value.code ?? "UNKNOWN",
            value: outcome.value as never,
          };
    } catch {
      return { status: "failed" };
    } finally {
      setPending(false);
    }
  }
  return { run, pending };
}
