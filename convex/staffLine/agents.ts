import { v } from "convex/values";

import {
  agentConfigs,
  chatAgentKey,
  chatAgentProvider,
  saveAgent,
  spendRow,
} from "../chat";

import { hasOpenAiPrice } from "../lib/providerUsage";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import {
  AGENT_LIMITS,
  CHAT_AGENT_KEYS,
  budgetState,
  isModelId,
  spendMonth,
  validBudget,
} from "../model/chat/agents";
import { adminGate, readGate } from "./policy";

/**
 * Staff LINE → Agents (5.11, 5.13): each agent's switch, provider, model,
 * monthly budget and this month's spend, with the USD/THB rate new spend is
 * priced at (its date, or null for the fallback). Amounts only; no chat text.
 */
export const agents = queryWithOrg({
  args: {},
  ...readGate,
  target: { table: "chatAgents" },
  returns: v.object({
    month: v.string(),
    usdThbRate: v.number(),
    rateDate: v.union(v.string(), v.null()),
    agents: v.array(
      v.object({
        key: chatAgentKey,
        enabled: v.boolean(),
        provider: chatAgentProvider,
        model: v.string(),
        budgetThb: v.number(),
        spentSatang: v.number(),
        costUsdNano: v.number(),
        state: v.union(
          v.literal("ok"),
          v.literal("warning"),
          v.literal("reached"),
        ),
        warnedAt: v.union(v.number(), v.null()),
        reachedAt: v.union(v.number(), v.null()),
      }),
    ),
  }),
  handler: async (ctx) => {
    // eslint-disable-next-line convex/no-clock-in-query -- Only picks this month's spend. The exchange rate below reads the clock too, so the answer would not be cached anyway.
    const month = spendMonth(Date.now());
    const configs = await agentConfigs(ctx.tenantDb);
    const rows = await Promise.all(
      CHAT_AGENT_KEYS.map(async (key) => {
        const config = configs[key];
        const spend = await spendRow(ctx.tenantDb, key, month);
        const spentSatang = spend?.spentSatang ?? 0;
        return {
          ...config,
          spentSatang,
          costUsdNano: spend?.costUsdNano ?? 0,
          state: budgetState(spentSatang, config.budgetThb),
          warnedAt: spend?.warnedAt ?? null,
          reachedAt: spend?.reachedAt ?? null,
        };
      }),
    );
    const { rate, date } = await ctx.usdThbRate();
    return { month, usdThbRate: rate, rateDate: date, agents: rows };
  },
});

export const updateAgent = mutationWithOrg({
  args: {
    key: chatAgentKey,
    enabled: v.boolean(),
    provider: chatAgentProvider,
    model: v.string(),
    budgetThb: v.number(),
  },
  ...adminGate,
  target: { table: "chatAgents" },
  returns: v.union(
    v.object({ saved: v.literal(true) }),
    v.object({
      saved: v.literal(false),
      code: v.union(v.literal("MODEL_INVALID"), v.literal("BUDGET_INVALID")),
    }),
  ),
  handler: async (ctx, args) => {
    const model = args.model.trim();
    if (
      model.length > AGENT_LIMITS.modelMax ||
      !isModelId(model) ||
      // Without a price the monthly budget couldn't count its spend.
      (args.provider === "openai" && !hasOpenAiPrice(model))
    )
      return { saved: false as const, code: "MODEL_INVALID" as const };
    if (!validBudget(args.budgetThb))
      return { saved: false as const, code: "BUDGET_INVALID" as const };
    await saveAgent(
      ctx.tenantDb,
      { ...args, model },
      ctx.tenant.actor._id,
      Date.now(),
    );
    return { saved: true as const };
  },
});
