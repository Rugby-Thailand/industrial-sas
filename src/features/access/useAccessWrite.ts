"use client";

import { useMutation } from "convex/react";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";

import type { api } from "../../../convex/_generated/api";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import {
  FormattedRefusal,
  readDenialReason,
} from "@/lib/authorization/refusalMessage";

/** Every Access write answers the same envelope around a role outcome. */
type Envelope = FunctionReturnType<typeof api.authorization.roles.createRole>;
type Applied = Extract<Extract<Envelope, { ok: true }>["value"], { ok: true }>;
type AccessWriteRef = FunctionReference<
  "mutation",
  "public",
  { requestId: string },
  Envelope
>;

/**
 * One Access write: a request ID per payload (reused on retry), pending and
 * error state, and a refusal formatted with its request ID. `complete` closes
 * the foreground after a successful write so the next Back leaves the page.
 */
export function useAccessWrite<Ref extends AccessWriteRef>(
  ref: Ref,
  scope: string,
) {
  const mutate = useMutation(ref as AccessWriteRef);
  const format = useRefusalFormatter();
  const operation = useAsyncOperation({
    scope: `access:${scope}`,
    describeError: (reason) => format({ reason, requestId: "" }),
  });
  const refused = (reason: string, requestId: string) =>
    new FormattedRefusal(format({ reason, requestId }), reason);
  const send = (
    args: Omit<FunctionArgs<Ref>, "requestId">,
    onApplied: (value: Applied) => void,
  ) =>
    operation.run(
      async (): Promise<Applied> => {
        const requestId = operation.request(JSON.stringify(args), "ephemeral");
        const outcome = await mutate({ ...args, requestId });
        if (!outcome.ok)
          throw refused(readDenialReason(outcome.denial), outcome.requestId);
        if (!outcome.value.ok)
          throw refused(outcome.value.code, outcome.requestId);
        return outcome.value;
      },
      (value) => {
        operation.clearRequests();
        onApplied(value);
      },
    );
  return { ...operation, send };
}
