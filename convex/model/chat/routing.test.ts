import { describe, expect, it } from "vitest";

import { CHAT_AGENTS, CHAT_AGENT_KEYS, type ChatAgentKey } from "./agents";
import { BRIEF, TOPIC_AGENT, routeAgent } from "./routing";
import { CHAT_TOPIC_KEYS } from "./topics";

const all = () => true;
const without =
  (...off: ChatAgentKey[]) =>
  (agent: ChatAgentKey) =>
    !off.includes(agent);

describe("Staff LINE agent routing", () => {
  it("sends every topic to its own agent, which covers it", () => {
    expect(TOPIC_AGENT).toEqual({
      today: "warehouse",
      stock: "warehouse",
      arrivingGoods: "warehouse",
      myPurchaseRequests: "purchasing",
      purchaseApprovals: "purchasing",
      myHr: "hr",
      teamLeave: "hr",
    });
    for (const topic of CHAT_TOPIC_KEYS) {
      const agent = TOPIC_AGENT[topic];
      expect(CHAT_AGENTS[agent].topics).toContain(topic);
      for (const admin of [true, false])
        expect(routeAgent({ topic, enabled: all, admin })).toEqual({
          ok: true,
          agent,
        });
    }
  });

  it("falls back to another enabled agent that covers the topic", () => {
    expect(
      routeAgent({ topic: "teamLeave", enabled: without("hr"), admin: true }),
    ).toEqual({ ok: true, agent: "ownerBrief" });
    expect(
      routeAgent({
        topic: "purchaseApprovals",
        enabled: without("purchasing"),
        admin: true,
      }),
    ).toEqual({ ok: true, agent: "ownerBrief" });
    expect(
      routeAgent({
        topic: "today",
        enabled: without("warehouse"),
        admin: true,
      }),
    ).toEqual({ ok: true, agent: "ownerBrief" });
  });

  it("never falls back to Owner brief for someone without Access administration", () => {
    expect(
      routeAgent({ topic: "teamLeave", enabled: without("hr"), admin: false }),
    ).toEqual({ ok: false, reason: "noAgent" });
  });

  it("answers Chat turned off when no enabled agent covers the topic", () => {
    expect(
      routeAgent({
        topic: "stock",
        enabled: without("warehouse"),
        admin: true,
      }),
    ).toEqual({ ok: false, reason: "noAgent" });
    for (const topic of CHAT_TOPIC_KEYS)
      expect(routeAgent({ topic, enabled: () => false, admin: true })).toEqual({
        ok: false,
        reason: "noAgent",
      });
  });

  it("gives the Owner brief only to Access administration holders", () => {
    expect(routeAgent({ topic: BRIEF, enabled: all, admin: true })).toEqual({
      ok: true,
      agent: "ownerBrief",
    });
    expect(routeAgent({ topic: BRIEF, enabled: all, admin: false })).toEqual({
      ok: false,
      reason: "notAdmin",
    });
    expect(
      routeAgent({ topic: BRIEF, enabled: without("ownerBrief"), admin: true }),
    ).toEqual({ ok: false, reason: "noAgent" });
  });

  it("keeps the agents' top levels and admin rule from the expectations", () => {
    expect(
      Object.fromEntries(
        CHAT_AGENT_KEYS.map((key) => [
          key,
          [
            CHAT_AGENTS[key].level,
            CHAT_AGENTS[key].adminOnly,
            CHAT_AGENTS[key].budgetThb,
          ],
        ]),
      ),
    ).toEqual({
      ownerBrief: ["ask", true, 1500],
      warehouse: ["ask", false, 800],
      purchasing: ["askAndDo", false, 800],
      hr: ["askAndDo", false, 800],
    });
  });
});
