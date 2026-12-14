import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  askAccess,
  doAccess,
  holdsAccessAdministration,
} from "../authorization";
import type { Tdb } from "../lib/staffLineBindings";
import {
  CHAT_ACTIONS,
  CHAT_ACTION_KEYS,
  doData,
  isChatAction,
  parseAct,
  type ChatAction,
} from "../model/chat/actions";
import {
  CHAT_AGENTS,
  CHAT_AGENT_KEYS,
  DEFAULT_AGENT_MODEL,
  budgetState,
  type BudgetState,
  resetDate,
  satangOf,
  spendMonth,
  type AgentProvider,
  type ChatAgentKey,
} from "../model/chat/agents";
import { isHandoff, isTool, tools, type Tool } from "../model/chat/intent";
import type { MessageInput } from "../model/chat/messages";
import { routeAgent, type OpenTopic } from "../model/chat/routing";
import type { ChatTopic } from "../model/chat/topics";
import { act } from "./confirm";
import { chatContext, type ContextMessage } from "./context";
import { answer } from "./tools/answer";

/**
 * Staff LINE agents (5.3–5.14). An agent reads only through the topic read
 * tools and prepares only confirm cards, as the linked member, capped at
 * the agent's top level; every call checks rights again. Saving stays with
 * the person's Confirm tap (convex/chat/confirm.ts).
 */

type Agent = Doc<"chatAgents">;
type Spend = Doc<"chatAgentSpend">;
type Binding = Doc<"staffLineBindings">;
export interface AgentConfig {
  readonly key: ChatAgentKey;
  readonly enabled: boolean;
  readonly provider: AgentProvider;
  readonly model: string;
  readonly budgetThb: number;
}

/** Agents start off; an admin turns each on in the Agents tab. */
const defaults = (key: ChatAgentKey): AgentConfig => ({
  key,
  enabled: false,
  provider: "openrouter",
  model: DEFAULT_AGENT_MODEL.openrouter,
  budgetThb: CHAT_AGENTS[key].budgetThb,
});

const agentRow = (tdb: Tdb, key: ChatAgentKey) =>
  tdb
    .byIndex<Agent>("chatAgents", "by_orgId_key", [
      { field: "key", value: key },
    ])
    .unique();

/** Every agent, from its row or, before seeding, its starting settings. */
export async function agentConfigs(
  tdb: Tdb,
): Promise<Record<ChatAgentKey, AgentConfig>> {
  const entries = await Promise.all(
    CHAT_AGENT_KEYS.map(async (key) => {
      const row = await agentRow(tdb, key);
      const config: AgentConfig = row
        ? {
            key,
            enabled: row.enabled,
            provider: row.provider,
            model: row.model,
            budgetThb: row.budgetThb,
          }
        : defaults(key);
      return [key, config] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<ChatAgentKey, AgentConfig>;
}

/** Seeds the four agents when Staff LINE is enabled; keeps existing rows. */
export async function seedAgents(tdb: Tdb) {
  for (const key of CHAT_AGENT_KEYS)
    if ((await agentRow(tdb, key)) === null) {
      const { enabled, provider, model, budgetThb } = defaults(key);
      await tdb.insert("chatAgents", {
        key,
        enabled,
        provider,
        model,
        budgetThb,
      });
    }
}

export async function saveAgent(
  tdb: Tdb,
  config: AgentConfig,
  actor: Id<"users">,
  now: number,
) {
  const { key, ...fields } = config;
  const row = await agentRow(tdb, key);
  const stamped = { ...fields, updatedAt: now, updatedByUserId: actor };
  if (row) await tdb.patch("chatAgents", row._id, stamped);
  else await tdb.insert("chatAgents", { key, ...stamped });
}

export const spendRow = (tdb: Tdb, agent: ChatAgentKey, month: string) =>
  tdb
    .byIndex<Spend>("chatAgentSpend", "by_orgId_agent_month", [
      { field: "agent", value: agent },
      { field: "month", value: month },
    ])
    .unique();

/**
 * Add one provider-reported cost to this month's spend; the first time it
 * reaches 80% or 100% of the budget is kept for the admin notice (5.13).
 * `usdThbRate` is the rate convex/lib/usdThbRate.ts gives at `now`. Returns
 * the budget state after the cost, so a run stops once it is reached.
 */
export async function recordAgentSpend(
  tdb: Tdb,
  agent: ChatAgentKey,
  costUsdNano: number,
  now: number,
  usdThbRate: number,
): Promise<BudgetState> {
  const month = spendMonth(now);
  const row = await spendRow(tdb, agent, month);
  const { budgetThb } = (await agentConfigs(tdb))[agent];
  if (!Number.isSafeInteger(costUsdNano) || costUsdNano <= 0)
    return budgetState(row?.spentSatang ?? 0, budgetThb);
  const costTotal = (row?.costUsdNano ?? 0) + costUsdNano;
  const spentSatang =
    (row?.spentSatang ?? 0) + satangOf(costUsdNano, usdThbRate);
  const state = budgetState(spentSatang, budgetThb);
  const marks = {
    ...(state !== "ok" && !row?.warnedAt ? { warnedAt: now } : {}),
    ...(state === "reached" && !row?.reachedAt ? { reachedAt: now } : {}),
  };
  if (row)
    await tdb.patch("chatAgentSpend", row._id, {
      costUsdNano: costTotal,
      spentSatang,
      ...marks,
    });
  else
    await tdb.insert("chatAgentSpend", {
      agent,
      month,
      costUsdNano: costTotal,
      spentSatang,
      ...marks,
    });
  return state;
}

export interface AgentScope {
  readonly ctx: MutationCtx;
  readonly tdb: Tdb;
  readonly binding: Binding;
  readonly origin: string;
  readonly language: "en" | "th";
  readonly timezone: string;
  readonly organization: string;
  readonly actor: string;
  readonly member: { clerkUserId: string; clerkOrgId: string };
  readonly now: number;
}

const TOPIC_NAMES: Record<ChatTopic, Record<"en" | "th", string>> = {
  today: { en: "Inventory dashboard", th: "แดชบอร์ดคลังสินค้า" },
  stock: { en: "Buildings", th: "อาคาร" },
  myPurchaseRequests: { en: "My purchase requests", th: "คำขอซื้อของฉัน" },
  purchaseApprovals: { en: "Purchase approvals", th: "อนุมัติคำขอซื้อ" },
  arrivingGoods: { en: "Purchase receiving", th: "รับสินค้า" },
  myHr: { en: "HR self-service", th: "บริการตนเอง HR" },
  teamLeave: { en: "HR team review", th: "ตรวจทานทีม HR" },
};

export type AgentPlan =
  | {
      readonly kind: "reply";
      readonly agent: ChatAgentKey | "yongkit";
      readonly messages: MessageInput[];
    }
  | {
      readonly kind: "run";
      readonly agent: ChatAgentKey;
      readonly provider: AgentProvider;
      readonly model: string;
      readonly tools: Tool[];
      readonly actions: ChatAction[];
      readonly skipped: string[];
      readonly context: ContextMessage[];
    };

/**
 * Who answers an open question and with what (5.3–5.7, 5.12): the routed
 * agent, the topics this member may use through it, the person's recent
 * messages, or the reply that stands in for a run.
 */
export async function planAgent(
  scope: AgentScope,
  topic: OpenTopic,
  workId: Id<"staffLineWork">,
): Promise<AgentPlan> {
  const { tdb, binding, language, origin, now } = scope;
  const home = origin + "/" + language;
  const configs = await agentConfigs(tdb);
  const admin = await holdsAccessAdministration(tdb, binding.membershipId);
  const route = routeAgent({
    topic,
    admin,
    enabled: (key) => configs[key].enabled,
  });
  if (!route.ok && route.reason === "noAgent") {
    // No agent covers it yet: offer the topic's own read tools (5.7).
    const access = await askAccess(tdb, binding.membershipId);
    const wanted: readonly ChatTopic[] =
      topic === "brief" ? CHAT_AGENTS.ownerBrief.topics : [topic];
    const choices = (Object.keys(tools) as Tool[])
      .filter(
        (tool) =>
          !isHandoff(tool) &&
          wanted.includes(tools[tool]) &&
          access(tools[tool]).allowed,
      )
      .slice(0, 4);
    if (choices.length)
      return {
        kind: "reply",
        ...(await answer({
          ctx: scope.ctx,
          member: scope.member,
          origin,
          language,
          timezone: scope.timezone,
          intent: { tool: "clarify", choices, date: false },
          access,
        })),
      };
  }
  if (!route.ok)
    return route.reason === "notAdmin"
      ? {
          kind: "reply",
          agent: "yongkit",
          messages: [
            {
              type: "noAccess",
              lock: "webRight",
              topic: CHAT_AGENTS.ownerBrief.name[language],
              agent: CHAT_AGENTS.ownerBrief.name[language],
            },
          ],
        }
      : {
          kind: "reply",
          agent: "yongkit",
          messages: [
            {
              type: "chatTurnedOff",
              organization: scope.organization,
              url: home,
            },
          ],
        };
  const agent = route.agent;
  const spec = CHAT_AGENTS[agent];
  const ask = await askAccess(tdb, binding.membershipId, spec.level);
  const canDo = await doAccess(tdb, binding.membershipId, spec.level);
  const topics = spec.topics.filter((key) => ask(key).allowed);
  const skipped = spec.topics.filter((key) => !ask(key).allowed);
  const refused = topic === "brief" ? !topics.length : skipped.includes(topic);
  if (refused) {
    const key = topic === "brief" ? spec.topics[0] : topic;
    const gate = ask(key);
    return {
      kind: "reply",
      agent,
      messages: [
        {
          type: "noAccess",
          lock: gate.lock ?? "webRight",
          topic: TOPIC_NAMES[key][language],
          agent: spec.name[language],
        },
      ],
    };
  }
  const config = configs[agent];
  const spend = await spendRow(tdb, agent, spendMonth(now));
  if (budgetState(spend?.spentSatang ?? 0, config.budgetThb) === "reached")
    return {
      kind: "reply",
      agent,
      messages: [
        { type: "monthlyLimitReached", date: resetDate(now), url: home },
      ],
    };
  return {
    kind: "run",
    agent,
    provider: config.provider,
    model: config.model,
    tools: (Object.keys(tools) as Tool[]).filter((tool) =>
      (topics as readonly ChatTopic[]).includes(tools[tool]),
    ),
    actions: CHAT_ACTION_KEYS.filter(
      (action) =>
        !CHAT_ACTIONS[action].reason &&
        (topics as readonly ChatTopic[]).includes(CHAT_ACTIONS[action].topic) &&
        canDo(CHAT_ACTIONS[action].topic).allowed,
    ),
    skipped:
      topic === "brief" ? skipped.map((key) => TOPIC_NAMES[key][language]) : [],
    context: await chatContext(tdb, binding._id, now, workId),
  };
}

export type AgentCall =
  | { readonly kind: "read"; readonly tool: string; readonly argument: string }
  | {
      readonly kind: "prepare";
      readonly action: string;
      readonly target: string;
    };

export interface AgentToolResult {
  readonly ok: boolean;
  /** What the model reads: titles and lines, never card codes. */
  readonly text: string;
  readonly messages: MessageInput[];
}

/** The model's view of one reply message. */
function describe(message: MessageInput): string {
  switch (message.type) {
    case "answer": {
      const actions = (message.actions ?? [])
        .map((button) => parseAct(button.data))
        .flatMap((parsed) =>
          parsed?.kind === "do"
            ? [`${parsed.action} target=${parsed.target}`]
            : [],
        );
      return [
        `${message.title}: ${message.lines.join("; ")}`,
        ...(actions.length ? [`  actions: ${actions.join(", ")}`] : []),
      ].join("\n");
    }
    case "confirm":
      return `Confirm card shown: ${message.action}. Nothing is saved until the person taps Confirm.`;
    case "noAccess":
      return `No access to ${message.topic}.`;
    case "notSaved":
      return `Can't ${message.action}: ${message.reason}`;
    case "clarify":
      return `Needs more detail: ${message.question}`;
    case "openInYongkit":
      return `${message.action}: only in Yongkit on the web.`;
    default:
      return message.type;
  }
}

const refusal = (text: string): AgentToolResult => ({
  ok: false,
  text,
  messages: [],
});

/**
 * One tool call of a run. Rights are read again on every call, so a role
 * change or a disabled agent applies at once (5.4, 5.9).
 */
export async function agentTool(
  scope: AgentScope,
  agent: ChatAgentKey,
  call: AgentCall,
): Promise<AgentToolResult> {
  const { tdb, binding, language, origin } = scope;
  const spec = CHAT_AGENTS[agent];
  const config = (await agentConfigs(tdb))[agent];
  if (!config.enabled) return refusal("This assistant is turned off.");
  if (
    spec.adminOnly &&
    !(await holdsAccessAdministration(tdb, binding.membershipId))
  )
    return refusal("No access.");
  const topics: readonly ChatTopic[] = spec.topics;
  if (call.kind === "read") {
    if (!isTool(call.tool)) return refusal("Unknown tool.");
    if (!topics.includes(tools[call.tool]))
      return refusal("This assistant can't read that topic.");
    const ask = await askAccess(tdb, binding.membershipId, spec.level);
    const canDo = await doAccess(tdb, binding.membershipId, spec.level);
    // Never past the agent's own topics, even where answer() reads more.
    const outside = { allowed: false, level: "off", lock: "agent" } as const;
    const reply = await answer({
      ctx: scope.ctx,
      member: scope.member,
      origin,
      language,
      timezone: scope.timezone,
      intent: { tool: call.tool, argument: call.argument.slice(0, 100) },
      access: (topic) => (topics.includes(topic) ? ask(topic) : outside),
      canDo: (topic) => (topics.includes(topic) ? canDo(topic) : outside),
    });
    const ok = !reply.messages.some((message) => message.type === "noAccess");
    return {
      ok,
      text: reply.messages.map(describe).join("\n"),
      messages: reply.messages,
    };
  }
  const { action, target } = call;
  if (!isChatAction(action)) return refusal("Unknown action.");
  const chosen = CHAT_ACTIONS[action];
  // Above the agent's level, outside its topics, or needing a typed reason.
  if (
    spec.level !== "askAndDo" ||
    !topics.includes(chosen.topic) ||
    chosen.reason
  )
    return refusal("This assistant can't prepare that change.");
  const reply = await act({
    ctx: scope.ctx,
    tdb,
    binding,
    origin,
    language,
    actor: scope.actor,
    member: scope.member,
    data: doData(action, target),
    access: await doAccess(tdb, binding.membershipId, spec.level),
  });
  return {
    ok: reply.messages.some((message) => message.type === "confirm"),
    text: reply.messages.map(describe).join("\n"),
    messages: reply.messages,
  };
}
