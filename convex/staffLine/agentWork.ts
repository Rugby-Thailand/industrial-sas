import { v } from "convex/values";

import { internalMutation, type MutationCtx } from "../_generated/server";
import {
  agentTool,
  planAgent,
  recordAgentSpend,
  type AgentCall,
  type AgentScope,
  chatAgentKey,
  chatAgentProvider,
} from "../chat";

import { tenantWriter } from "../lib/staffLineBindings";
import { spendUsdThbRate } from "../lib/usdThbRate";
import { chatTopic } from "../lib/validators";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import { authorized, languageOf, leaseForAgent } from "./dispatch";
import { appOrigin, type Binding } from "./policy";

/**
 * The database side of an agent run (convex/chat/agentRun.ts). Each step
 * holds the work row's lease and re-checks the live binding, so an unlink,
 * a revoked role or a disabled agent stops the run at its next call.
 */

const leaseArgs = {
  orgId: v.string(),
  workId: v.string(),
  leaseId: v.string(),
};

async function scopeOf(
  ctx: MutationCtx,
  args: { orgId: string; workId: string; leaseId: string },
  origin: string,
) {
  const loaded = await authorized(ctx, args);
  if (!loaded || loaded.work.kind !== "ask" || !loaded.work.bindingId)
    return null;
  const { tdb, work } = loaded;
  const binding = await tdb.get<Binding>("staffLineBindings", work.bindingId!);
  const user = binding && (await ctx.db.get("users", binding.userId));
  const org = await ctx.db.get("organizations", work.orgId);
  if (!binding || !user || !org) return null;
  const scope: AgentScope = {
    ctx,
    tdb,
    binding,
    origin,
    language: languageOf(user, work),
    timezone: org.settings.timezone,
    organization: org.name,
    actor: user.displayName,
    member: {
      clerkOrgId: org.clerkOrganizationId,
      clerkUserId: user.clerkUserId,
    },
    now: Date.now(),
  };
  return { scope, tdb, work };
}

const TRY_AGAIN = JSON.stringify([{ type: "tryAgain" }]);

export const plan = internalMutation({
  args: {
    ...leaseArgs,
    topic: v.union(chatTopic, v.literal("brief")),
    question: v.string(),
  },
  returns: v.union(
    v.object({ kind: v.literal("refused") }),
    v.object({
      kind: v.literal("reply"),
      agent: v.union(chatAgentKey, v.literal("yongkit")),
      messages: v.string(),
    }),
    v.object({
      kind: v.literal("run"),
      agent: chatAgentKey,
      provider: chatAgentProvider,
      model: v.string(),
      language: v.union(v.literal("en"), v.literal("th")),
      today: v.string(),
      tools: v.array(v.string()),
      actions: v.array(v.string()),
      skipped: v.array(v.string()),
      context: v.array(
        v.object({
          role: v.union(v.literal("user"), v.literal("assistant")),
          text: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const origin = appOrigin();
    if (!origin)
      return {
        kind: "reply" as const,
        agent: "yongkit" as const,
        messages: TRY_AGAIN,
      };
    const loaded = await scopeOf(ctx, args, origin);
    if (!loaded) return { kind: "refused" as const };
    const { scope, tdb, work } = loaded;
    const result = await planAgent(scope, args.topic, args.question);
    if (result.kind === "reply")
      return {
        kind: "reply" as const,
        agent: result.agent,
        messages: JSON.stringify(result.messages),
      };
    await leaseForAgent(ctx, tdb, work, scope.now);
    return {
      ...result,
      today: businessDate(scope.timezone, scope.now),
      tools: [...result.tools],
      actions: [...result.actions],
      context: [...result.context],
      language: scope.language,
    };
  },
});

export const tool = internalMutation({
  args: {
    ...leaseArgs,
    agent: chatAgentKey,
    call: v.union(
      v.object({
        kind: v.literal("read"),
        tool: v.string(),
        argument: v.string(),
      }),
      v.object({
        kind: v.literal("prepare"),
        action: v.string(),
        target: v.string(),
      }),
    ),
  },
  returns: v.union(
    /** The lease, binding or membership is gone: the run ends at once. */
    v.object({ stopped: v.literal(true) }),
    v.object({
      ok: v.boolean(),
      text: v.string(),
      messages: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const origin = appOrigin();
    const loaded = origin && (await scopeOf(ctx, args, origin));
    if (!loaded) return { stopped: true as const };
    const result = await agentTool(
      loaded.scope,
      args.agent,
      args.call as AgentCall,
    );
    return { ...result, messages: JSON.stringify(result.messages) };
  },
});

/**
 * Provider-reported cost of one model request, whatever became of the run:
 * at the request, or when OpenRouter's cost lookup resolves it later
 * (convex/aiUsage/internal.ts). Returns the budget state after it.
 */
export const spend = internalMutation({
  args: {
    orgId: v.string(),
    agent: chatAgentKey,
    costUsdNano: v.number(),
  },
  returns: v.union(
    v.literal("ok"),
    v.literal("warning"),
    v.literal("reached"),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const orgId = ctx.db.normalizeId("organizations", args.orgId);
    if (orgId === null) return null;
    const now = Date.now();
    const { rate } = await spendUsdThbRate(ctx.db, now);
    return await recordAgentSpend(
      tenantWriter(ctx.db, orgId),
      args.agent,
      args.costUsdNano,
      now,
      rate,
    );
  },
});
