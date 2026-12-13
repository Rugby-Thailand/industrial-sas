import type {
  DefaultFunctionArgs,
  RegisteredMutation,
  RegisteredQuery,
  UserIdentity,
} from "convex/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { tenantHandler } from "./tenantRegistry";

interface Member {
  readonly clerkUserId: string;
  readonly clerkOrgId: string;
}

/**
 * Server-only. Import the named export from its defining module. The caller
 * must resolve the binding and validate inputs before entering this transaction.
 * Never accept a member or a function selector from a client.
 */
export function runAsMember<Args extends DefaultFunctionArgs, Result>(
  ctx: QueryCtx | MutationCtx,
  ref: RegisteredQuery<"public", Args, Result>,
  args: NoInfer<Args>,
  member: Member,
): Promise<Result>;
export function runAsMember<Args extends DefaultFunctionArgs, Result>(
  ctx: MutationCtx,
  ref: RegisteredMutation<"public", Args, Result>,
  args: NoInfer<Args>,
  member: Member,
): Promise<Result>;
export async function runAsMember(
  ctx: QueryCtx | MutationCtx,
  ref: { isQuery: true } | { isMutation: true },
  args: DefaultFunctionArgs,
  member: Member,
) {
  if ("isMutation" in ref && !("scheduler" in ctx))
    throw new Error("A tenant mutation requires a mutation context");

  const identity: UserIdentity = {
    subject: member.clerkUserId,
    org_id: member.clerkOrgId,
    issuer: "line-member",
    tokenIdentifier: `line-member|${member.clerkUserId}`,
  };
  return tenantHandler(ref)(
    ctx,
    {
      auth: { getUserIdentity: async () => identity },
      channel: "LINE",
    },
    args,
  );
}
