import { route, runAgent } from "../chat";
import { intentAction } from "../model/chat/intent";
import { createAiUsagePort } from "../lib/aiUsage";
import { startLoading } from "./reply";
import { v } from "convex/values";

import { internalAction, type ActionCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { AGENT_LIMITS } from "../model/chat/agents";
import type { OpenTopic } from "../model/chat/routing";
import { decryptLineCredential } from "../customerLine";
import { issueLinkToken, sendReply, leaveChat } from "./provider";
import { internal } from "../_generated/api";

/**
 * One queued reply. Every provider attempt is preceded by `authorizeDispatch`
 * with nothing awaited in between; the reply handle and prepared intent stay fixed
 * across attempts. LINE's reply API has no retry key, so after an ambiguous
 * attempt a later definite refusal is recorded as `uncertain`.
 */
export const deliver = internalAction({
  args: { orgId: v.string(), workId: v.string() },
  returns: v.null(),
  handler: async (ctx, ref) => {
    const {
      claimWork,
      finishWork,
      authorizeLinkIssue,
      prepareWork,
      authorizeDispatch,
    } = internal.staffLine.dispatch;
    const claim = await ctx.runMutation(claimWork, ref);
    if (!claim.ok) return null;
    const work = { ...ref, leaseId: claim.leaseId };
    const finish = (
      state: "accepted" | "expired" | "failed" | "uncertain",
      body?: string,
    ) =>
      ctx.runMutation(finishWork, {
        ...work,
        state,
        ...(body ? { body } : {}),
      });

    const token = await decryptLineCredential(
      claim.senderCiphertext,
      "access-token",
      process.env.LINE_SECRETS_KEY,
      "staff-line",
    ).catch(() => null);
    if (token === null) {
      await finish(claim.dispatched ? "uncertain" : "failed");
      return null;
    }
    if (!claim.prepared) {
      let intent;
      let agentReply;
      if (claim.ask) {
        const { question, selection, orgId, actorUserId, lineUserId } =
          claim.ask;
        const usage = createAiUsagePort(ctx, {
          orgId,
          actorUserId,
          operationId: claim.leaseId,
        });
        // The best-effort typing animation never throws; it still lands
        // before the reply, which would otherwise end it.
        const [, result] = await Promise.all([
          startLoading(token, lineUserId),
          route(question, selection, usage).catch(() => null),
        ]);
        if (result?.tool === "open") {
          agentReply = await askAgent(ctx, work, claim.ask, result.topic);
          if (agentReply === null) return null;
        } else if (result) intent = result;
      }
      let linkHandle: string | null = null;
      if (claim.needsLink) {
        // Live re-check with nothing awaited before the provider call.
        const issue = await ctx.runMutation(authorizeLinkIssue, work);
        if (!issue.ok) return null;

        linkHandle = await issueLinkToken(token, issue.lineUserId);
      }
      const args = {
        ...work,
        ...(intent ? { intent } : {}),
        ...(agentReply ? { agentReply } : {}),
        ...(linkHandle ? { linkHandle } : {}),
      };
      const prepared =
        claim.act || intentAction(intent)
          ? // A thrown action rolled back; record it as failed instead.
            await ctx
              .runMutation(prepareWork, args)
              .catch(() =>
                ctx.runMutation(prepareWork, { ...args, failed: true }),
              )
          : await ctx.runMutation(prepareWork, args);
      if (!prepared.ok) return null;
    }

    // authorizeDispatch enforces the persisted attempt budget and time limit
    // and closes the work (uncertain after any dispatch) when either ends.
    for (;;) {
      const authorized = await ctx.runMutation(authorizeDispatch, work);
      if (!authorized.ok) return null;
      const result = await sendReply(
        token,
        authorized.replyHandle,
        authorized.preparedBody,
      );
      const ambiguousBefore = authorized.previouslyDispatched;
      if (result === "accepted") {
        await finish("accepted", authorized.preparedBody);
        return null;
      }
      if (result === "invalid_handle") {
        await finish(ambiguousBefore ? "uncertain" : "expired");
        return null;
      }
      if (result === "rejected") {
        await finish(ambiguousBefore ? "uncertain" : "failed");
        return null;
      }
    }
  },
});

/** LINE's reply window minus the time to prepare and send the reply. */
const SEND_MARGIN_MS = 5_000;

/**
 * An open question (5.3): the routed agent's run, or the reply that stands
 * in for one. Null when the lease or binding was lost.
 */
async function askAgent(
  ctx: ActionCtx,
  work: { orgId: string; workId: string; leaseId: string },
  ask: {
    question: string;
    orgId: Id<"organizations">;
    actorUserId: Id<"users">;
    replyExpiresAt: number;
  },
  topic: OpenTopic,
) {
  const tryAgain = JSON.stringify([{ type: "tryAgain" }]);
  const plan = await ctx
    .runMutation(internal.staffLine.agentWork.plan, {
      ...work,
      topic,
      question: ask.question,
    })
    .catch(() => ({
      kind: "reply" as const,
      agent: "yongkit" as const,
      messages: tryAgain,
    }));
  if (plan.kind === "refused") return null;
  if (plan.kind === "reply")
    return { agent: plan.agent, messages: plan.messages };
  const { kind: _kind, ...run } = plan;
  const outcome = await runAgent(ctx, {
    ...work,
    ...run,
    orgId: ask.orgId,
    actorUserId: ask.actorUserId,
    question: ask.question,
    deadline: Math.min(
      Date.now() + AGENT_LIMITS.runMs,
      ask.replyExpiresAt - SEND_MARGIN_MS,
    ),
  }).catch(() => ({ ok: false as const }));
  return outcome.ok
    ? { agent: plan.agent, text: outcome.text, messages: outcome.messages }
    : {
        agent: plan.agent,
        messages: tryAgain,
      };
}

export const leave = internalAction({
  args: { webhookKey: v.string(), revision: v.number(), chatId: v.string() },
  returns: v.null(),
  handler: async (ctx, { webhookKey, revision, chatId }) => {
    const connection = await ctx.runQuery(
      internal.staffLine.events.findConnection,
      { webhookKey },
    );
    if (!connection?.senderCiphertext || connection.revision !== revision)
      return null;
    const token = await decryptLineCredential(
      connection.senderCiphertext,
      "access-token",
      process.env.LINE_SECRETS_KEY,
      "staff-line",
    ).catch(() => null);
    if (token) await leaveChat(token, chatId);
    return null;
  },
});
