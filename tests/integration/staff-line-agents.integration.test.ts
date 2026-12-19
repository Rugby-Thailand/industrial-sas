import { describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { STAFF_CHAT_MESSAGE_LIMIT } from "../../convex/lib/actionQuota";
import { recordChatMessage } from "../../convex/lib/chatMessages";
import { decodeProviderUsage } from "../../convex/lib/providerUsage";
import { tenantWriter } from "../../convex/lib/staffLineBindings";
import { TAB_BUTTONS } from "../../convex/model/chat/menuLayout";
import { CHAT_TOPICS } from "../../convex/model/chat/topics";
import {
  ADMIN,
  FX_BODY,
  LINE_A,
  LINE_B,
  NOW,
  api as staffApi,
  fixture,
  type Fixture,
} from "./staff-line-fixture";

/**
 * Agents and budgets (5.3–5.14). Every provider is mocked through fetch:
 * no real AI or LINE call is made.
 */

type Body = Record<string, unknown>;
type Handler = (
  request: Body,
  init?: RequestInit,
) => unknown | Promise<unknown>;

const usage = (cost: number) => ({
  prompt_tokens: 10,
  completion_tokens: 5,
  cost,
});
const classify =
  (topic: string): Handler =>
  () => ({
    choices: [
      {
        message: {
          content: JSON.stringify({
            tool: "open",
            topic,
            argument: "",
            choices: [],
            date: false,
            action: "none",
          }),
        },
      },
    ],
    usage: usage(0.0001),
  });
const calls =
  (...list: { name: string; args: Record<string, string> }[]): Handler =>
  () => ({
    id: "gen-tools",
    model: "openai/gpt-6-mini",
    choices: [
      {
        message: {
          content: null,
          tool_calls: list.map((call, index) => ({
            id: `call-${index}`,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          })),
        },
      },
    ],
    usage: usage(0.002),
  });
const final =
  (text: string): Handler =>
  () => ({
    id: "gen-answer",
    model: "openai/gpt-6-mini",
    choices: [{ message: { content: text } }],
    usage: usage(0.001),
  });

/** Queue provider answers; returns the request bodies sent, in order. */
function stubAi(handlers: Handler[]) {
  vi.stubEnv("OPENROUTER_API_KEY", "mock");
  vi.stubEnv("OPENROUTER_SEARCH_MODEL", "mock-intent");
  const line = fetch;
  const requests: { url: string; body: Body }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        !url.startsWith("https://openrouter.ai/") &&
        !url.startsWith("https://api.openai.com/")
      )
        return line(input, init);
      const body = JSON.parse(String(init?.body)) as Body;
      requests.push({ url, body });
      const next = handlers.shift();
      if (!next) throw new Error("unexpected AI call");
      return Response.json(await next(body, init));
    }),
  );
  return requests;
}

/** Agents start off (5.11); most cases turn all four on first. */
const enableAgents = (f: Fixture) =>
  f.t.run(async (ctx) => {
    for (const agent of await ctx.db.query("chatAgents").collect())
      await ctx.db.patch("chatAgents", agent._id, { enabled: true });
  });
async function linkedA({ agentsOn = true } = {}) {
  const f = await fixture();
  if (agentsOn) await enableAgents(f);
  await f.linkA();
  await f.t.run((ctx) =>
    ctx.db.patch("users", f.world.userA, { preferredLocale: "en" }),
  );
  return f;
}
async function ask(f: Fixture, text: string, lineUserId = LINE_A) {
  const before = f.line.replies.length;
  await f.post([f.text(lineUserId, text)]);
  expect(f.line.replies).toHaveLength(before + 1);
  return f.line.replies.at(-1)!;
}
const toolsOf = (body: Body) =>
  (body.tools as { function: { name: string; parameters: Body } }[]).map(
    (tool) => tool.function,
  );
const toolMessages = (body: Body) =>
  (body.messages as { role: string; content: string }[])
    .filter((message) => message.role === "tool")
    .map((message) => message.content);
const rows = <
  T extends "chatAgentSpend" | "aiUsageEvents" | "chatAgents" | "usdThbRates",
>(
  f: Fixture,
  table: T,
) => f.t.run((ctx) => ctx.db.query(table).collect());
const setAgent = (
  f: Fixture,
  key: "warehouse" | "hr" | "purchasing" | "ownerBrief",
  fields: Partial<{
    enabled: boolean;
    provider: "openrouter" | "openai";
    model: string;
    budgetThb: number;
  }>,
) =>
  f.t.withIdentity(ADMIN).mutation(api.staffLine.agents.updateAgent, {
    key,
    enabled: true,
    provider: "openrouter",
    model: "openai/gpt-6-mini",
    budgetThb: 800,
    ...fields,
  });

const agentsView = async (f: Fixture) => {
  const outcome = await f.t
    .withIdentity(ADMIN)
    .query(api.staffLine.agents.agents, {});
  if (!outcome.ok) throw new Error("DENIED");
  return outcome.value;
};
const spend = (f: Fixture, costUsdNano: number) =>
  f.t.mutation(internal.staffLine.agentWork.spend, {
    orgId: f.world.orgA,
    agent: "hr",
    costUsdNano,
  });
const storeRate = (f: Fixture, rate: number, fetchedAt: number) =>
  f.t.run(async (ctx) => {
    for (const row of await ctx.db.query("usdThbRates").collect())
      await ctx.db.delete("usdThbRates", row._id);
    await ctx.db.insert("usdThbRates", {
      rate,
      date: new Date(fetchedAt).toISOString().slice(0, 10),
      fetchedAt,
    });
  });
const scheduledRefreshes = (f: Fixture) =>
  f.t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      (job) => job.name.includes("usdThbRate"),
    ),
  );

describe("Staff LINE agents", () => {
  it("seeds four agents, all off, when Staff LINE is enabled", async () => {
    const f = await fixture();
    const agents = await rows(f, "chatAgents");
    expect(agents.map((agent) => [agent.key, agent.budgetThb]).sort()).toEqual([
      ["hr", 800],
      ["ownerBrief", 1500],
      ["purchasing", 800],
      ["warehouse", 800],
    ]);
    expect(agents.every((agent) => !agent.enabled)).toBe(true);
    await f.t.mutation(staffApi.enableForOrganization, {
      orgId: f.world.orgA,
    });
    expect(await rows(f, "chatAgents")).toHaveLength(4);
  });

  it("answers an open question through the topic's agent, with only its tools", async () => {
    const f = await linkedA();
    const requests = stubAi([
      classify("stock"),
      calls({ name: "read", args: { tool: "stock.find", argument: "FG-1" } }),
      final("There is no FG-1 in stock."),
    ]);
    const reply = await ask(f, "Compare FG-1 with last week?");
    const body = JSON.stringify(reply);
    expect(body).toContain("There is no FG-1 in stock.");
    expect(body).toContain("Warehouse · Yongkit");
    expect(body).toContain("No matching items");
    expect(requests).toHaveLength(3);
    const agentRequest = requests[1]!.body;
    expect(agentRequest).toMatchObject({
      reasoning: { effort: "low" },
      max_completion_tokens: 1200,
    });
    expect(agentRequest).not.toHaveProperty("store");
    const [read, ...others] = toolsOf(agentRequest);
    expect(others).toEqual([]);
    const allowed = (
      read!.parameters.properties as { tool: { enum: string[] } }
    ).tool.enum;
    expect(allowed.length).toBeGreaterThan(0);
    expect(
      allowed.every((tool) =>
        /^(today\.|stock\.|waiting\.arriving)/.test(tool),
      ),
    ).toBe(true);
    expect(JSON.stringify(agentRequest)).not.toContain(LINE_A);
    expect(JSON.stringify(agentRequest)).toMatch(/Today is 2026-11-\d\d/);
    // Both steps of the run share one sticky cache key and an unchanged
    // prefix: same tools, earlier messages resent byte for byte, then appended.
    const followUp = requests[2]!.body;
    const key = agentRequest.session_id;
    expect(key).toMatch(/^staff-agent:\S+$/);
    expect(String(key).length).toBeLessThanOrEqual(64);
    expect(JSON.stringify(key)).not.toContain(LINE_A);
    expect(agentRequest.prompt_cache_key).toBe(key);
    expect(followUp).toMatchObject({ session_id: key, prompt_cache_key: key });
    expect(followUp.tools).toEqual(agentRequest.tools);
    const firstMessages = agentRequest.messages as unknown[];
    expect(
      (followUp.messages as unknown[]).slice(0, firstMessages.length),
    ).toEqual(firstMessages);
    // Provider-reported cost per agent: $0.002 + $0.001.
    const [spend] = await rows(f, "chatAgentSpend");
    expect(spend).toMatchObject({
      agent: "warehouse",
      month: "2026-11",
      costUsdNano: 3_000_000,
    });
    const events = await rows(f, "aiUsageEvents");
    expect(
      events
        .filter((event) => event.feature === "STAFF_CHAT")
        .map((event) => [event.agent, event.actorUserId, event.status]),
    ).toEqual([
      ["warehouse", f.world.userA, "SUCCEEDED"],
      ["warehouse", f.world.userA, "SUCCEEDED"],
    ]);
    const summaries = await f.t.run((ctx) =>
      ctx.db.query("aiUsageDailySummaries").collect(),
    );
    expect(
      summaries.find((summary) => summary.feature === "STAFF_CHAT"),
    ).toMatchObject({ agent: "warehouse", actorUserId: f.world.userA });
    const texts = await f.t.run((ctx) =>
      ctx.db.query("chatMessages").collect(),
    );
    expect(texts.at(-1)).toMatchObject({ direction: "out" });
    expect(texts.at(-1)!.text).toContain("There is no FG-1 in stock.");
  });

  it("starts the typing animation alongside routing, before the reply", async () => {
    const f = await linkedA();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    stubAi([
      (body) => {
        events.push("route");
        // Routing that waited for the animation would never get here.
        release();
        return classify("stock")(body);
      },
      final("Stock is steady."),
    ]);
    const inner = fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        if (String(input).endsWith("/v2/bot/chat/loading/start")) {
          await gate;
          events.push("loading");
        }
        if (String(input).endsWith("/v2/bot/message/reply"))
          events.push("reply");
        return inner(input, init);
      }),
    );
    await ask(f, "Explain the stock trend");
    expect(events).toEqual(["route", "loading", "reply"]);
  });

  it("gives the agent the last 30 minutes of the person's messages", async () => {
    const f = await linkedA();
    const space = Object.values(TAB_BUTTONS)
      .flat()
      .find((button) => button.id === "stock.space")!.question.en;
    stubAi([]);
    await ask(f, "Old question?");
    vi.advanceTimersByTime(31 * 60_000);
    await ask(f, space);
    const requests = stubAi([classify("stock"), final("Done.")]);
    await ask(f, "And how does that compare?");
    const sent = JSON.stringify(requests[1]!.body.messages);
    expect(sent).toContain(space);
    expect(sent).not.toContain("Old question?");
    expect(sent.match(/And how does that compare\?/g)).toHaveLength(1);
  });

  it("leaves a message that arrived later out of an earlier question's context", async () => {
    const f = await linkedA();
    const requests = stubAi([classify("stock"), final("Done.")]);
    await f.deliver([f.text(LINE_A, "Explain the stock trend")]);
    // A second message arrives before the first question's run starts.
    const [binding] = await f.bindings();
    await f.t.run((ctx) =>
      recordChatMessage(tenantWriter(ctx.db, f.world.orgA), {
        bindingId: binding!._id,
        direction: "in",
        text: "Why is FG-1 low?",
      }),
    );
    await f.drain();
    const asked = (
      requests[1]!.body.messages as { role: string; content: string }[]
    )
      .filter((message) => message.role === "user")
      .map((message) => message.content);
    expect(asked).toEqual(["Explain the stock trend"]);
  });

  it("refuses a tool call above the agent's level or outside its topics", async () => {
    const f = await linkedA();
    const requests = stubAi([
      classify("today"),
      calls(
        {
          name: "prepare_confirm",
          args: { action: "pr.approve", target: "x1" },
        },
        { name: "read", args: { tool: "myHr.clock", argument: "" } },
      ),
      final("I can only read warehouse topics."),
    ]);
    const reply = JSON.stringify(
      await ask(f, "Approve the request and clock me in"),
    );
    expect(reply).toContain("I can only read warehouse topics.");
    expect(toolMessages(requests[2]!.body)).toEqual([
      "Refused: This assistant can't prepare that change.",
      "Refused: This assistant can't read that topic.",
    ]);
    expect(
      await f.t.run((ctx) => ctx.db.query("chatConfirmTokens").collect()),
    ).toEqual([]);
  });

  it("offers the topic's read tools while every agent is still off", async () => {
    const f = await linkedA({ agentsOn: false });
    const requests = stubAi([classify("stock")]);
    const reply = JSON.stringify(await ask(f, "Why is stock low?"));
    expect(requests).toHaveLength(1);
    expect(reply).toContain("What would you like to check?");
    expect(reply).not.toContain("Chat is off for");
    expect(await rows(f, "chatAgentSpend")).toEqual([]);
  });

  it("checks rights again on every tool call", async () => {
    const f = await fixture();
    await enableAgents(f);
    await f.bindDirectly(LINE_B, f.membershipB);
    const orgId = f.world.orgA,
      roleId = f.auth.rolesA.get("CHAT")!;
    await f.t.run((ctx) =>
      ctx.db.insert("rolePermissions", {
        orgId,
        roleId,
        permissionCode: CHAT_TOPICS.stock.ask,
      }),
    );
    const requests = stubAi([
      classify("today"),
      async (body) => {
        // The role loses Today in chat while the run is under way.
        await f.t.run((ctx) =>
          ctx.db.insert("roleChatLevels", {
            orgId,
            roleId,
            topic: "today",
            level: "off",
          }),
        );
        return calls({
          name: "read",
          args: { tool: "today.attention", argument: "" },
        })(body);
      },
      final("You no longer have Today."),
    ]);
    await ask(f, "What needs attention and why?", LINE_B);
    expect(toolMessages(requests[2]!.body)[0]).toMatch(/^Refused: No access/);
  });

  it("refuses the Owner brief to someone without Access administration", async () => {
    const f = await fixture();
    await f.bindDirectly(LINE_B, f.membershipB);
    const requests = stubAi([classify("brief")]);
    const reply = JSON.stringify(await ask(f, "Brief me on today", LINE_B));
    expect(requests).toHaveLength(1);
    expect(reply).toMatch(/No access|ไม่มีสิทธิ์/);
  });

  it("gives the Owner brief to an administrator and names skipped topics", async () => {
    const f = await linkedA();
    const requests = stubAi([classify("brief"), final("All quiet today.")]);
    const reply = JSON.stringify(await ask(f, "What needs my attention?"));
    expect(reply).toContain("Owner · Yongkit");
    expect(reply).toContain("All quiet today.");
    // Procurement is not enabled for this organization.
    expect(reply).toContain("Skipped, no access: Purchase approvals");
    expect(JSON.stringify(requests[1]!.body)).toContain(
      "You may not read: Purchase approvals",
    );
  });

  it("hands a topic to another enabled agent, else its read tools", async () => {
    const f = await linkedA();
    await setAgent(f, "warehouse", { enabled: false });
    let requests = stubAi([classify("today"), final("Owner brief here.")]);
    const fallback = JSON.stringify(await ask(f, "Summarise today for me"));
    expect(fallback).toContain("Owner · Yongkit");
    expect(requests).toHaveLength(2);
    requests = stubAi([classify("stock")]);
    const off = JSON.stringify(await ask(f, "Why is stock low?"));
    expect(requests).toHaveLength(1);
    expect(off).toContain("What would you like to check?");
  });

  it("refuses an OpenAI model the budget can't price", async () => {
    const f = await linkedA();
    expect(
      await setAgent(f, "hr", { provider: "openai", model: "gpt-6.3-astra" }),
    ).toMatchObject({ value: { saved: false, code: "MODEL_INVALID" } });
    expect(
      await setAgent(f, "hr", {
        provider: "openai",
        model: "gpt-6-luna-2026-11-01",
      }),
    ).toMatchObject({ value: { saved: true } });
  });

  it("ends a run without another request once a cost can't be counted", async () => {
    const f = await linkedA();
    const requests = stubAi([
      classify("stock"),
      (body) => {
        const response = calls({
          name: "read",
          args: { tool: "stock.find", argument: "FG-1" },
        })(body) as { usage: Record<string, unknown> };
        delete response.usage.cost;
        return response;
      },
      final("Never sent."),
    ]);
    const reply = JSON.stringify(await ask(f, "Explain the stock trend"));
    expect(requests).toHaveLength(2);
    expect(reply).toContain("Couldn't answer just now");

    // OpenRouter's cost lookup finds the cost later: it still counts.
    const spent = async () =>
      (await rows(f, "chatAgentSpend")).find((row) => row.agent === "warehouse")
        ?.costUsdNano ?? 0;
    const before = await spent();
    const unknown = (await rows(f, "aiUsageEvents")).find(
      (event) =>
        event.agent === "warehouse" && event.billingStatus === "UNKNOWN",
    )!;
    const decoded = decodeProviderUsage(
      { data: { id: unknown.providerGenerationId, total_cost: 0.003 } },
      "GENERATION_LOOKUP",
    );
    if (!decoded.ok) throw new Error(decoded.error.code);
    await f.t.mutation(internal.aiUsage.internal.finish, {
      orgId: f.world.orgA,
      operationId: unknown.operationId,
      attemptNo: unknown.attemptNo,
      result: { ...decoded.value, status: unknown.status },
    });
    await f.step(1);
    expect((await spent()) - before).toBe(3_000_000);
  });

  it("stops a run once a request reaches the monthly budget", async () => {
    const f = await linkedA();
    // 100 THB per USD: a tool step (0.002 USD) is 20 satang of 100.
    await storeRate(f, 100, Date.now());
    await setAgent(f, "warehouse", { budgetThb: 1 });
    await f.t.mutation(internal.staffLine.agentWork.spend, {
      orgId: f.world.orgA,
      agent: "warehouse",
      costUsdNano: 9_000_000,
    });
    const requests = stubAi([
      classify("stock"),
      calls({ name: "read", args: { tool: "stock.find", argument: "FG-1" } }),
      final("Never sent."),
    ]);
    const reply = JSON.stringify(await ask(f, "Explain the stock trend"));
    expect(requests).toHaveLength(2);
    expect(reply).toContain("Couldn't answer just now");
    expect(
      (await rows(f, "chatAgentSpend")).find(
        (row) => row.agent === "warehouse",
      ),
    ).toMatchObject({ spentSatang: 110, reachedAt: expect.any(Number) });
  });

  it("ends a run without another request once its lease is lost", async () => {
    const f = await linkedA();
    const requests = stubAi([
      classify("stock"),
      async (body) => {
        await f.t.run(async (ctx) => {
          for (const work of await ctx.db.query("staffLineWork").collect())
            await ctx.db.patch("staffLineWork", work._id, { leaseId: "lost" });
        });
        return calls({
          name: "read",
          args: { tool: "stock.find", argument: "FG-1" },
        })(body);
      },
      final("Never sent."),
    ]);
    const before = f.line.replies.length;
    await f.post([f.text(LINE_A, "Explain the stock trend")]);
    expect(requests).toHaveLength(2);
    expect(f.line.replies).toHaveLength(before);
  });

  it("answers Monthly limit reached once an agent used its budget", async () => {
    const f = await linkedA();
    await f.t.run((ctx) =>
      ctx.db.insert("chatAgentSpend", {
        orgId: f.world.orgA,
        agent: "warehouse",
        month: "2026-11",
        costUsdNano: 1,
        spentSatang: 80_000,
      }),
    );
    const requests = stubAi([classify("stock")]);
    const reply = JSON.stringify(await ask(f, "Why is stock low?"));
    expect(requests).toHaveLength(1);
    expect(reply).toContain("Monthly chat limit reached");
    expect(reply).toContain("2026-12-01");
  });

  it("marks 80% and 100% of the budget for the admin notice", async () => {
    const f = await linkedA();
    // 100 THB per USD from the stored daily rate: 100,000 nano-USD is one satang.
    await storeRate(f, 100, Date.now());
    await setAgent(f, "hr", { budgetThb: 1 });
    const state = async () =>
      (await agentsView(f)).agents.find((agent) => agent.key === "hr")!.state;
    await spend(f, 7_900_000);
    expect(await state()).toBe("ok");
    expect((await rows(f, "chatAgentSpend"))[0]!.warnedAt).toBeUndefined();
    await spend(f, 100_000);
    expect(await state()).toBe("warning");
    expect((await rows(f, "chatAgentSpend"))[0]).toMatchObject({
      spentSatang: 80,
      warnedAt: Date.now(),
    });
    expect(await spend(f, 2_000_000)).toBe("reached");
    expect(await state()).toBe("reached");
    expect((await rows(f, "chatAgentSpend"))[0]).toMatchObject({
      spentSatang: 100,
      reachedAt: Date.now(),
    });
  });

  it("stops a run at 45 seconds with Try again and never pushes", async () => {
    const f = await linkedA();
    const requests = stubAi([
      classify("stock"),
      (body) => {
        vi.setSystemTime(Date.now() + 46_000);
        return calls({
          name: "read",
          args: { tool: "stock.find", argument: "FG-1" },
        })(body);
      },
    ]);
    const reply = JSON.stringify(await ask(f, "Explain the stock trend"));
    expect(requests).toHaveLength(2);
    expect(reply).toContain("Couldn't answer just now");
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) => String(url).includes("/message/push")),
    ).toBe(false);
  });

  it("gives up on one model request after 15 seconds", async () => {
    const f = await linkedA();
    const requests = stubAi([
      classify("stock"),
      (_body, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
          vi.advanceTimersByTime(15_000);
        }),
    ]);
    const reply = JSON.stringify(await ask(f, "Explain the stock trend"));
    expect(requests).toHaveLength(2);
    expect(reply).toContain("Couldn't answer just now");
  });

  it("asks OpenAI for low reasoning effort without storing the chat", async () => {
    const f = await linkedA();
    await setAgent(f, "warehouse", { provider: "openai", model: "gpt-6-luna" });
    vi.stubEnv("OPENAI_API_KEY", "mock");
    const requests = stubAi([
      classify("stock"),
      () => ({
        model: "gpt-6-luna",
        choices: [{ message: { content: "Stock is steady." } }],
        usage: {
          prompt_tokens: 3_000,
          completion_tokens: 100,
          prompt_tokens_details: { cached_tokens: 2_048 },
        },
      }),
    ]);
    const reply = JSON.stringify(await ask(f, "Explain the stock trend"));
    expect(reply).toContain("Stock is steady.");
    expect(requests[1]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: {
        reasoning_effort: "low",
        store: false,
        max_completion_tokens: 1200,
      },
    });
    expect(requests[1]!.body).not.toHaveProperty("reasoning");
    expect(requests[1]!.body).not.toHaveProperty("provider");
    expect(requests[1]!.body).not.toHaveProperty("session_id");
    expect(requests[1]!.body.prompt_cache_key).toMatch(/^staff-agent:\S+$/);
    // Cached input at $0.01/M, the rest at $0.10/M, output at $0.50/M:
    // 2,048 × 0.01 + 952 × 0.1 + 100 × 0.5 = 165.68 micro-USD.
    const event = (await rows(f, "aiUsageEvents")).find(
      (row) => row.feature === "STAFF_CHAT",
    );
    expect(event).toMatchObject({
      cachedInputUnitCount: 2_048,
      costUsdNano: 165_680,
      billingStatus: "ESTIMATED",
    });
    const [spend] = await rows(f, "chatAgentSpend");
    expect(spend).toMatchObject({ agent: "warehouse", costUsdNano: 165_680 });
  });

  it("leaves reasoning to a model outside the OpenAI reasoning families", async () => {
    const f = await linkedA();
    await setAgent(f, "warehouse", {
      model: "meta-llama/llama-3.3-70b-instruct",
    });
    const requests = stubAi([classify("stock"), final("Stock is steady.")]);
    const reply = JSON.stringify(await ask(f, "Explain the stock trend"));
    expect(reply).toContain("Stock is steady.");
    expect(requests[1]!.body).toMatchObject({
      max_completion_tokens: 1200,
      // Agents route only to providers that don't collect prompts.
      provider: { data_collection: "deny" },
    });
    expect(requests[1]!.body).not.toHaveProperty("reasoning");
    expect(requests[1]!.body).not.toHaveProperty("reasoning_effort");
  });

  it("answers Couldn't answer when the agent's provider has no key", async () => {
    const f = await linkedA();
    await setAgent(f, "warehouse", { provider: "openai", model: "gpt-6-luna" });
    const requests = stubAi([classify("stock")]);
    const reply = JSON.stringify(await ask(f, "Explain the stock trend"));
    expect(requests).toHaveLength(1);
    expect(reply).toContain("Couldn't answer just now");
  });

  it("answers Slow down after 30 messages in 10 minutes", async () => {
    const f = await linkedA();
    const windowStart = NOW - (NOW % STAFF_CHAT_MESSAGE_LIMIT.windowMs);
    await f.t.run((ctx) =>
      ctx.db.insert("actionQuotas", {
        orgId: f.world.orgA,
        actorUserId: f.world.userA,
        key: STAFF_CHAT_MESSAGE_LIMIT.key,
        windowStart,
        count: STAFF_CHAT_MESSAGE_LIMIT.limit,
      }),
    );
    const before = await f.t.run((ctx) =>
      ctx.db.query("chatMessages").collect(),
    );
    const requests = stubAi([]);
    const reply = JSON.stringify(await ask(f, "Why is stock low?"));
    expect(reply).toContain("Too many messages");
    expect(requests).toHaveLength(0);
    expect(
      await f.t.run((ctx) => ctx.db.query("chatMessages").collect()),
    ).toHaveLength(before.length + 1);
    const [quota] = await f.t.run((ctx) =>
      ctx.db.query("actionQuotas").collect(),
    );
    expect(quota!.count).toBe(STAFF_CHAT_MESSAGE_LIMIT.limit);
  });

  it("counts every message toward the limit", async () => {
    const f = await linkedA();
    stubAi([]);
    const space = Object.values(TAB_BUTTONS)
      .flat()
      .find((button) => button.id === "stock.space")!.question.en;
    await ask(f, space);
    await ask(f, space);
    const [quota] = await f.t.run((ctx) =>
      ctx.db.query("actionQuotas").collect(),
    );
    expect(quota).toMatchObject({
      key: STAFF_CHAT_MESSAGE_LIMIT.key,
      count: 2,
    });
  });
});

describe("Staff LINE USD/THB rate", () => {
  it("fetches a first rate when Staff LINE is enabled, once", async () => {
    const f = await fixture();
    expect(await scheduledRefreshes(f)).toHaveLength(1);
    await f.drain();
    expect(await rows(f, "usdThbRates")).toMatchObject([
      { rate: 33.5, date: "2026-11-27", fetchedAt: expect.any(Number) },
    ]);
    await f.t.mutation(staffApi.enableForOrganization, {
      orgId: f.world.orgA,
    });
    expect(await scheduledRefreshes(f)).toHaveLength(1);
  });

  it("stores the daily rate and keeps the stored row when a fetch fails", async () => {
    const f = await fixture();
    const refresh = () => f.t.action(internal.chat.usdThbRate.refresh, {});
    expect(await refresh()).toBe(true);
    const [stored] = await rows(f, "usdThbRates");
    for (const fx of [
      { ...FX_BODY, quote: "EUR" },
      { ...FX_BODY, rate: 5000 },
      { ...FX_BODY, date: "27/11/2026" },
      "not json",
      503,
      new Error("network down"),
    ]) {
      f.line.fx = fx;
      vi.advanceTimersByTime(86_400_000);
      expect(await refresh()).toBe(false);
      expect(await rows(f, "usdThbRates")).toEqual([stored]);
    }
    f.line.fx = { ...FX_BODY, date: "2026-12-04", rate: 34.25 };
    expect(await refresh()).toBe(true);
    expect(await rows(f, "usdThbRates")).toMatchObject([
      { _id: stored!._id, rate: 34.25, date: "2026-12-04" },
    ]);
  });

  it("prices spend at the stored rate, else STAFF_CHAT_USD_THB_RATE", async () => {
    const f = await fixture();
    vi.stubEnv("STAFF_CHAT_USD_THB_RATE", "40");
    const spent = async () =>
      (await rows(f, "chatAgentSpend"))[0]?.spentSatang ?? 0;
    // $1 at the fallback while no rate is stored.
    expect(await agentsView(f)).toMatchObject({
      usdThbRate: 40,
      rateDate: null,
    });
    await spend(f, 1_000_000_000);
    expect(await spent()).toBe(4_000);
    await storeRate(f, 33.5, Date.now());
    expect(await agentsView(f)).toMatchObject({
      usdThbRate: 33.5,
      rateDate: "2026-11-30",
    });
    await spend(f, 1_000_000_000);
    expect(await spent()).toBe(7_350);
    // Fetched more than 7 days ago: the fallback again.
    await storeRate(f, 33.5, Date.now() - 8 * 86_400_000);
    expect(await agentsView(f)).toMatchObject({
      usdThbRate: 40,
      rateDate: null,
    });
    await spend(f, 1_000_000_000);
    expect(await spent()).toBe(11_350);
    expect((await rows(f, "chatAgentSpend"))[0]!.costUsdNano).toBe(
      3_000_000_000,
    );
  });
});
