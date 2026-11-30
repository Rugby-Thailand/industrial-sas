import { makeFunctionReference } from "convex/server";
import { v, type Infer } from "convex/values";

import { internalAction } from "../_generated/server";
import type { SendOutcome, StatusOutcome } from "../model/procurement/dispatch";
import type { statusAnswer, sendOutcome } from "./dispatch";
import {
  supplierTransport,
  type SupplierOrderMessage,
} from "./dispatchTransport";

/*
 * The dispatch worker: one claimed attempt or one status check per run. It
 * makes no decisions; the claim and settle mutations do. An action is never
 * retried automatically, so an attempt that stops midway is recovered by its
 * lease expiry, not by sending again.
 */

const claimReference = makeFunctionReference<
  "mutation",
  { dispatchId: string; queuedVersion: number },
  {
    leaseId: string;
    version: number;
    leaseExpiresAt: number;
    message: SupplierOrderMessage;
  } | null
>("procurement/dispatch:claim");
const settleReference = makeFunctionReference<
  "mutation",
  {
    dispatchId: string;
    leaseId: string;
    version: number;
    outcome: Infer<typeof sendOutcome>;
  },
  null
>("procurement/dispatch:settle");
const readCheckReference = makeFunctionReference<
  "query",
  { dispatchId: string; checkId: string },
  { idempotencyKey: string; attemptId: string } | null
>("procurement/dispatch:readCheck");
const settleCheckReference = makeFunctionReference<
  "mutation",
  {
    dispatchId: string;
    checkId: string;
    outcome: Infer<typeof statusAnswer>;
  },
  null
>("procurement/dispatch:settleCheck");

/** A thrown or malformed answer may still have been accepted. */
function sendResult(value: unknown): SendOutcome {
  const outcome = value as Partial<SendOutcome> | null;
  if (outcome?.kind === "ACCEPTED")
    return typeof outcome.providerMessageId === "string"
      ? { kind: "ACCEPTED", providerMessageId: outcome.providerMessageId }
      : { kind: "ACCEPTED" };
  if (
    (outcome?.kind === "FAILED" || outcome?.kind === "UNKNOWN") &&
    typeof outcome.code === "string"
  )
    return { kind: outcome.kind, code: outcome.code };
  return { kind: "UNKNOWN", code: "PROVIDER_ERROR" };
}

function statusResult(value: unknown): StatusOutcome {
  const outcome = value as Partial<StatusOutcome> | null;
  if (outcome?.kind === "ACCEPTED")
    return typeof outcome.providerMessageId === "string"
      ? { kind: "ACCEPTED", providerMessageId: outcome.providerMessageId }
      : { kind: "ACCEPTED" };
  if (outcome?.kind === "NOT_FOUND" || outcome?.kind === "NOT_ACCEPTED")
    return { kind: outcome.kind };
  return {
    kind: "UNKNOWN",
    code:
      outcome?.kind === "UNKNOWN" && typeof outcome.code === "string"
        ? outcome.code
        : "PROVIDER_ERROR",
  };
}

export const deliver = internalAction({
  args: { dispatchId: v.string(), queuedVersion: v.number() },
  returns: v.null(),
  handler: async (ctx, { dispatchId, queuedVersion }) => {
    const claimed = await ctx.runMutation(claimReference, {
      dispatchId,
      queuedVersion,
    });
    if (claimed === null) return null;
    const outcome: SendOutcome =
      Date.now() >= claimed.leaseExpiresAt
        ? { kind: "FAILED", code: "LEASE_EXPIRED_BEFORE_SEND" }
        : await supplierTransport()
            .send(claimed.message)
            .then(sendResult, () => ({
              kind: "UNKNOWN" as const,
              code: "TRANSPORT_ERROR",
            }));
    await ctx.runMutation(settleReference, {
      dispatchId,
      leaseId: claimed.leaseId,
      version: claimed.version,
      outcome,
    });
    return null;
  },
});

export const checkStatus = internalAction({
  args: { dispatchId: v.string(), checkId: v.string() },
  returns: v.null(),
  handler: async (ctx, { dispatchId, checkId }) => {
    const check = await ctx.runQuery(readCheckReference, {
      dispatchId,
      checkId,
    });
    if (check === null) return null;
    const outcome = await supplierTransport()
      .status(check)
      .then(statusResult, () => ({
        kind: "UNKNOWN" as const,
        code: "TRANSPORT_ERROR",
      }));
    await ctx.runMutation(settleCheckReference, {
      dispatchId,
      checkId,
      outcome,
    });
    return null;
  },
});
