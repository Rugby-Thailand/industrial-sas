import { makeFunctionReference, type DefaultFunctionArgs } from "convex/server";
import { v, type Infer } from "convex/values";

import { hrLineCategory } from "./schema";

/**
 * Internal seam between transport (signatures, provider calls) and the core.
 * String references keep the generated API out of internal wiring.
 */

export const hrLineEvent = v.object({
  eventId: v.string(),
  timestamp: v.number(),
  type: v.union(
    v.literal("message"),
    v.literal("postback"),
    v.literal("follow"),
    v.literal("unfollow"),
    v.literal("accountLink"),
  ),
  lineUserId: v.optional(v.string()),
  replyHandle: v.optional(v.string()),
  category: v.optional(hrLineCategory),
  linkResult: v.optional(v.union(v.literal("ok"), v.literal("failed"))),
  nonce: v.optional(v.string()),
});
export type HrLineEvent = Infer<typeof hrLineEvent>;

const ref = <
  Kind extends "query" | "mutation" | "action",
  Args extends DefaultFunctionArgs,
  Result,
>(
  _kind: Kind,
  name: string,
) => makeFunctionReference<Kind, Args, Result>(`hrLine/${name}`);

export const findHrConnection = ref<
  "query",
  { webhookKey: string },
  {
    _id: string;
    botUserId: string;
    verifierCiphertext: string;
    revision: number;
  } | null
>("query", "events:findConnection");

export const acceptHrEvents = ref<
  "mutation",
  {
    connectionId: string;
    revision: number;
    destination: string;
    events: HrLineEvent[];
  },
  { status: "ok" | "stale"; applied: number }
>("mutation", "events:acceptEvents");

export type WorkRef = { orgId: string; workId: string };

export type Claim =
  | { ok: false }
  | {
      ok: true;
      leaseId: string;
      senderCiphertext: string;
      /** An earlier attempt was authorized and its outcome is unknown. */
      dispatched: boolean;
      /** Present once prepared; retries send exactly this. */
      preparedBody?: string;
      /** An unbound reply not yet prepared; see `authorizeLinkIssue`. */
      needsLink?: true;
    };

export const claimWork = ref<"mutation", WorkRef, Claim>(
  "mutation",
  "dispatch:claimWork",
);

export const authorizeLinkIssue = ref<
  "mutation",
  WorkRef & { leaseId: string },
  | { ok: false }
  | { ok: true; issue: false }
  | { ok: true; issue: true; lineUserId: string }
>("mutation", "dispatch:authorizeLinkIssue");

export const prepareWork = ref<
  "mutation",
  WorkRef & { leaseId: string; linkHandle?: string },
  { ok: true; preparedBody: string } | { ok: false }
>("mutation", "dispatch:prepareWork");

export const authorizeDispatch = ref<
  "mutation",
  WorkRef & { leaseId: string },
  | {
      ok: true;
      replyHandle: string;
      preparedBody: string;
      previouslyDispatched: boolean;
    }
  | { ok: false }
>("mutation", "dispatch:authorizeDispatch");

export const finishWork = ref<
  "mutation",
  WorkRef & {
    leaseId: string;
    state: "accepted" | "expired" | "failed" | "uncertain";
  },
  boolean
>("mutation", "dispatch:finishWork");

export const deliverWork = ref<"action", WorkRef, null>(
  "action",
  "worker:deliver",
);

export const saveHrConnection = ref<
  "mutation",
  {
    orgId: string;
    actorId: string;
    botUserId: string;
    basicId: string;
    name: string;
    verifierCiphertext: string;
    senderCiphertext: string;
    webhookKey: string;
  },
  { ok: true } | { ok: false; code: string }
>("mutation", "admin:saveConnection");

export const authorizeHrAdmin = ref<
  "query",
  Record<string, never>,
  { orgId: string; actorId: string } | null
>("query", "admin:authorizeAdmin");
