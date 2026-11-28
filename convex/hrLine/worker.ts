import { v } from "convex/values";

import { internalAction } from "../_generated/server";
import { decryptLineCredential } from "../customerLine/transportCrypto";
import { issueLinkToken, sendReply } from "./provider";
import {
  authorizeDispatch,
  authorizeLinkIssue,
  claimWork,
  finishWork,
  prepareWork,
} from "./references";

/**
 * One queued reply. Every provider attempt is preceded by `authorizeDispatch`
 * with nothing awaited in between; the reply handle and body never change
 * across attempts. LINE's reply API has no retry key, so after an ambiguous
 * attempt a later definite refusal is recorded as `uncertain`.
 */
export const deliver = internalAction({
  args: { orgId: v.string(), workId: v.string() },
  returns: v.null(),
  handler: async (ctx, ref) => {
    const claim = await ctx.runMutation(claimWork, ref);
    if (!claim.ok) return null;
    const work = { ...ref, leaseId: claim.leaseId };
    const finish = (state: "accepted" | "expired" | "failed" | "uncertain") =>
      ctx.runMutation(finishWork, { ...work, state });

    const token = await decryptLineCredential(
      claim.senderCiphertext,
      "access-token",
      process.env.LINE_SECRETS_KEY,
      "hr-line",
    ).catch(() => null);
    if (token === null) {
      await finish(claim.dispatched ? "uncertain" : "failed");
      return null;
    }
    if (claim.preparedBody === undefined) {
      let linkHandle: string | null = null;
      if (claim.needsLink) {
        // Live re-check with nothing awaited before the provider call.
        const issue = await ctx.runMutation(authorizeLinkIssue, work);
        if (!issue.ok) return null;
        if (issue.issue)
          linkHandle = await issueLinkToken(token, issue.lineUserId);
      }
      const prepared = await ctx.runMutation(prepareWork, {
        ...work,
        ...(linkHandle ? { linkHandle } : {}),
      });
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
        await finish("accepted");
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
