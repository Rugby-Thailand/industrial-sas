import { CHAT_AGENTS, CHAT_AGENT_KEYS, type ChatAgentKey } from "./agents";
import type { ChatTopic } from "./topics";

/**
 * Which agent answers an open question (5.3, 5.6, 5.7). The person never
 * picks one: each topic has a first agent, then any other enabled agent that
 * covers it, at that agent's own level. Pure.
 */
export const BRIEF = "brief";
export type OpenTopic = ChatTopic | typeof BRIEF;

export const TOPIC_AGENT: Readonly<Record<ChatTopic, ChatAgentKey>> = {
  today: "warehouse",
  stock: "warehouse",
  arrivingGoods: "warehouse",
  myPurchaseRequests: "purchasing",
  purchaseApprovals: "purchasing",
  myHr: "hr",
  teamLeave: "hr",
};

export type AgentRoute =
  | { readonly ok: true; readonly agent: ChatAgentKey }
  /** Owner brief for someone without Access administration. */
  | { readonly ok: false; readonly reason: "notAdmin" }
  /** No enabled agent covers the topic: Chat turned off (5.7). */
  | { readonly ok: false; readonly reason: "noAgent" };

export function routeAgent(input: {
  readonly topic: OpenTopic;
  readonly enabled: (agent: ChatAgentKey) => boolean;
  /** The member holds Access administration. */
  readonly admin: boolean;
}): AgentRoute {
  const { topic, enabled, admin } = input;
  if (topic === BRIEF) {
    if (!admin) return { ok: false, reason: "notAdmin" };
    return enabled("ownerBrief")
      ? { ok: true, agent: "ownerBrief" }
      : { ok: false, reason: "noAgent" };
  }
  const first = TOPIC_AGENT[topic];
  const candidates = [
    first,
    ...CHAT_AGENT_KEYS.filter((key) => key !== first),
  ].filter(
    (key) =>
      (CHAT_AGENTS[key].topics as readonly ChatTopic[]).includes(topic) &&
      (admin || !CHAT_AGENTS[key].adminOnly),
  );
  const agent = candidates.find(enabled);
  return agent ? { ok: true, agent } : { ok: false, reason: "noAgent" };
}
