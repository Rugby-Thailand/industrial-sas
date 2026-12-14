import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import {
  latestForLine,
  reachability,
  senderBinding,
  tenantWriter,
  type Tdb,
} from "../lib/staffLineBindings";
import { act, answer, chatAgentKey, revealCards, typedAct } from "../chat";
import { intentAction, type Intent } from "../model/chat/intent";
import { askIntent } from "./schema";
import {
  askAccess,
  doAccess,
  eligibleMember,
  staffEnabled,
} from "../authorization";
import {
  appOrigin,
  base64url,
  connectionLive,
  LIMITS,
  linkUrl,
  sha256,
  type Binding,
  type Attempt,
  type Connection,
  type Work,
} from "./policy";
import { countAcceptedReply } from "./replyCounts";
import { agentReplyBody, readableText, replyBody } from "./reply";
import { timezoneOffsetMinutes } from "../model/hr/calendar";
import type { MessageInput } from "../model/chat/messages";
import { recordChatMessage } from "../lib/chatMessages";

/**
 * Reply transport. The worker leases a work row, prepares a reply
 * intent, and before every provider attempt calls `authorizeDispatch`, which
 * re-checks live identity and records the attempt. Revocations and
 * `authorizeDispatch` are serialized transactions: a revoke committed first
 * means no request; committed after means that one attempt was sent.
 */

type Terminal =
  "accepted" | "expired" | "failed" | "uncertain" | "stale" | "cancelled";
const TERMINAL = new Set<Work["state"]>([
  "accepted",
  "expired",
  "failed",
  "uncertain",
  "stale",
  "cancelled",
]);

const workRef = { orgId: v.string(), workId: v.string() };

async function load(ctx: MutationCtx, args: { orgId: string; workId: string }) {
  const orgId = ctx.db.normalizeId("organizations", args.orgId);
  const workId = ctx.db.normalizeId("staffLineWork", args.workId);
  if (orgId === null || workId === null) return null;
  const tdb = tenantWriter(ctx.db, orgId);
  const work = await tdb.get<Work>("staffLineWork", workId).catch(() => null);
  if (work === null || TERMINAL.has(work.state)) return null;
  const organization = await ctx.db.get("organizations", orgId);
  const connection = await tdb.get<Connection>(
    "staffLineConnections",
    work.connectionId,
  );
  if (
    !connectionLive(connection, work.acceptedRevision) ||
    !connection.enabled ||
    organization?.status !== "ACTIVE" ||
    !(await staffEnabled(tdb))
  ) {
    await terminate(tdb, work, "stale");
    return null;
  }
  return { tdb, work, connection };
}

async function terminate(tdb: Tdb, work: Work, state: Terminal) {
  // After any authorized attempt the outcome can no longer be ruled out.
  const final: Terminal =
    work.dispatched && state !== "accepted" && state !== "uncertain"
      ? "uncertain"
      : state;
  await tdb.patch("staffLineWork", work._id, {
    state: final,
    finishedAt: Date.now(),
    leaseId: undefined,
    leaseExpiresAt: undefined,
    replyHandle: undefined,
    intent: undefined,
    question: undefined,
    selection: undefined,
    quoteHandle: undefined,
    act: undefined,
    reply: undefined,
  });
}

/**
 * Every lease written schedules its own recovery in the same transaction, so
 * a worker that dies holding any lease (first, resumed or extended) is always
 * followed by a run that reclaims or closes the work after it expires.
 */
async function lease(
  ctx: MutationCtx,
  tdb: Tdb,
  work: Work,
  fields: Partial<Pick<Work, "state" | "leaseId" | "dispatched" | "attempts">>,
  now: number,
  // Loading, inference and usage finalization can together exceed an ordinary lease.
  ms = work.kind === "ask" && !work.prepared ? 25_000 : LIMITS.leaseMs,
) {
  const leaseExpiresAt = now + ms;
  await tdb.patch("staffLineWork", work._id, { ...fields, leaseExpiresAt });
  await ctx.scheduler.runAt(
    leaseExpiresAt + LIMITS.recoveryGraceMs,
    internal.staffLine.worker.deliver,
    {
      orgId: work.orgId,
      workId: work._id,
    },
  );
}

/**
 * An agent run (45 s at most) outlasts an ordinary lease. Only questions
 * that reach a run get it, so others keep their earlier recovery; LINE's
 * reply window still ends first.
 */
export const leaseForAgent = (
  ctx: MutationCtx,
  tdb: Tdb,
  work: Work,
  now: number,
) => lease(ctx, tdb, work, {}, now, 55_000);

const holds = (work: Work, leaseId: string, now: number) =>
  work.leaseId === leaseId &&
  (work.leaseExpiresAt ?? 0) > now &&
  (work.state === "leased" || work.state === "dispatching");

export const claimWork = internalMutation({
  args: workRef,
  returns: v.union(
    v.object({ ok: v.literal(false) }),
    v.object({
      ok: v.literal(true),
      leaseId: v.string(),
      senderCiphertext: v.string(),
      dispatched: v.boolean(),
      prepared: v.boolean(),
      needsLink: v.boolean(),
      act: v.boolean(),
      ask: v.optional(
        v.object({
          question: v.string(),
          selection: v.optional(v.string()),
          lineUserId: v.string(),
          orgId: v.id("organizations"),
          actorUserId: v.id("users"),
          replyExpiresAt: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const loaded = await load(ctx, args);
    if (loaded === null) return { ok: false as const };
    const { tdb, work, connection } = loaded;
    const now = Date.now();
    if (work.state !== "queued" && (work.leaseExpiresAt ?? 0) > now)
      return { ok: false as const };
    if (now >= work.replyExpiresAt) {
      await terminate(tdb, work, "expired");
      return { ok: false as const };
    }
    if (work.attempts >= LIMITS.dispatchAttempts) {
      await terminate(tdb, work, "failed");
      return { ok: false as const };
    }
    let ask;
    if (work.kind === "ask" || work.kind === "act") {
      const binding =
        work.bindingId &&
        (await tdb.get<Binding>("staffLineBindings", work.bindingId));
      if (!binding || !(await liveBinding(ctx, tdb, work, binding, now))) {
        await terminate(tdb, work, "cancelled");
        return { ok: false as const };
      }
      if (work.kind === "ask" && work.slowDownUntil === undefined)
        ask = {
          question: work.question ?? "",
          ...(work.selection ? { selection: work.selection } : {}),
          lineUserId: work.lineUserId,
          orgId: work.orgId,
          actorUserId: binding.userId,
          replyExpiresAt: work.replyExpiresAt,
        };
    }
    const leaseId = crypto.randomUUID();
    await lease(ctx, tdb, work, { state: "leased", leaseId }, now);
    return {
      ok: true as const,
      leaseId,
      senderCiphertext: connection.sealedSender!,
      dispatched: work.dispatched,
      prepared: !!work.prepared,
      needsLink: work.kind === "unbound",
      act: work.kind === "act",
      ...(ask ? { ask } : {}),
    };
  },
});

async function newerUnbound(tdb: Tdb, work: Work) {
  const recent = await tdb
    .byIndex<Work>(
      "staffLineWork",
      "by_orgId_connectionId_lineUserId_receivedAt",
      [
        { field: "connectionId", value: work.connectionId },
        { field: "lineUserId", value: work.lineUserId },
      ],
    )
    .take(1, "desc");
  return recent.some(
    (other) =>
      other._id !== work._id &&
      other.kind === "unbound" &&
      (other.receivedAt > work.receivedAt ||
        (other.receivedAt === work.receivedAt &&
          other._creationTime > work._creationTime)),
  );
}

async function issueAttempt(
  tdb: Tdb,
  work: Work,
  linkHandle: string,
  now: number,
): Promise<{ ref: string; attemptId: Id<"staffLineLinkAttempts"> }> {
  const previous = await latestForLine(tdb, work.connectionId, work.lineUserId);
  if (previous?.state === "issued" || previous?.state === "confirmed")
    await tdb.patch("staffLineLinkAttempts", previous._id, {
      state: "superseded",
      finishedAt: now,
    });
  const ref = await linkRef(work);
  const attemptId = (await tdb.insert("staffLineLinkAttempts", {
    refHash: await sha256(ref),
    connectionId: work.connectionId,
    connectionRevision: work.acceptedRevision,
    lineUserId: work.lineUserId,
    seq: (previous?.seq ?? 0) + 1,
    state: "issued",
    linkHandle,
    expiresAt: now + LIMITS.linkAttemptMs,
    createdAt: now,
  })) as Id<"staffLineLinkAttempts">;
  return { ref, attemptId };
}

// Recompute the same opaque 128-bit ref after a worker crash. Neither a
// link reply's body nor a plaintext ref is ever persisted.
async function linkRef(work: Work) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(process.env.LINE_SECRETS_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode("staff-line:ref:" + work._id + ":" + work.replyHandle),
  );
  return base64url(new Uint8Array(signed, 0, 16));
}

const leaseArgs = { ...workRef, leaseId: v.string() };
const refused = { ok: false as const };
async function liveBinding(
  ctx: MutationCtx,
  tdb: Tdb,
  work: Work,
  binding: Binding,
  now: number,
) {
  return (
    binding?.state === "active" &&
    binding.reachable &&
    binding.connectionId === work.connectionId &&
    binding.generation === work.bindingGeneration &&
    (await ctx.db.get("users", binding.userId))?.status === "ACTIVE" &&
    (await eligibleMember(tdb, binding.membershipId, binding.userId, now))
  );
}
export async function authorized(
  ctx: MutationCtx,
  args: { orgId: string; workId: string; leaseId: string },
) {
  const loaded = await load(ctx, args);
  const now = Date.now();
  if (!loaded || !holds(loaded.work, args.leaseId, now)) return null;
  const { tdb, work } = loaded;
  if (now >= work.replyExpiresAt || work.attempts >= LIMITS.dispatchAttempts) {
    await terminate(
      tdb,
      work,
      now >= work.replyExpiresAt ? "expired" : "failed",
    );
    return null;
  }
  if (work.kind === "unbound") {
    if (
      !(await senderBinding(tdb, work.lineUserId)) &&
      !(await newerUnbound(tdb, work)) &&
      (await reachability(tdb, work.connectionId, work.lineUserId))
        ?.reachable !== false
    )
      return loaded;
  } else if (work.bindingId) {
    const binding = await tdb.get<Binding>("staffLineBindings", work.bindingId);
    if (binding && (await liveBinding(ctx, tdb, work, binding, now)))
      return loaded;
  }
  await terminate(tdb, work, "cancelled");
  return null;
}

export const authorizeLinkIssue = internalMutation({
  args: leaseArgs,
  returns: v.union(
    v.object({ ok: v.literal(false) }),
    v.object({
      ok: v.literal(true),
      issue: v.literal(true),
      lineUserId: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const loaded = await authorized(ctx, args);
    if (!loaded || loaded.work.kind !== "unbound" || loaded.work.prepared)
      return refused;
    return {
      ok: true as const,
      issue: true as const,
      lineUserId: loaded.work.lineUserId,
    };
  },
});
export const prepareWork = internalMutation({
  args: {
    ...leaseArgs,
    linkHandle: v.optional(v.string()),
    intent: v.optional(askIntent),
    /**
     * Act work or a typed action that threw: its writes rolled back. Act
     * answers Try again; a typed action lists its records instead.
     */
    failed: v.optional(v.boolean()),
    /** An open question's answer (5.3): agent text and catalogue messages. */
    agentReply: v.optional(
      v.object({
        agent: v.union(chatAgentKey, v.literal("yongkit")),
        text: v.optional(v.string()),
        messages: v.string(),
      }),
    ),
  },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, args) => {
    const loaded = await authorized(ctx, args);
    if (!loaded) return refused;
    const { tdb, work } = loaded;
    if (work.prepared) return { ok: true };
    if (work.kind === "act") {
      // The action and its token run in this one transaction, exactly once.
      const reply = args.failed ? undefined : await actReply(ctx, tdb, work);
      await tdb.patch("staffLineWork", work._id, {
        prepared: true,
        reply,
        act: undefined,
        question: undefined,
      });
      return { ok: true };
    }
    let linkAttemptId;
    if (work.kind === "unbound") {
      if (!args.linkHandle || !appOrigin()) {
        await terminate(tdb, work, "failed");
        return refused;
      }
      linkAttemptId = (
        await issueAttempt(tdb, work, args.linkHandle, Date.now())
      ).attemptId;
    }
    // An open question's agent answer, or a typed approve, return or reject
    // that runs once here, like a tap (4.11).
    const reply =
      work.kind !== "ask"
        ? undefined
        : args.agentReply
          ? await agentReply(ctx, tdb, work, args.agentReply)
          : !args.failed && intentAction(args.intent)
            ? await typedReply(ctx, tdb, work, args.intent!)
            : undefined;
    await tdb.patch("staffLineWork", work._id, {
      prepared: true,
      ...(work.kind === "ask"
        ? {
            intent: args.agentReply ? undefined : args.intent,
            reply,
            question: undefined,
            selection: undefined,
          }
        : {}),
      linkAttemptId,
    });
    return { ok: true };
  },
});

/** The agent's prepared reply body, in the person's language. */
async function agentReply(
  ctx: MutationCtx,
  tdb: Tdb,
  work: Work,
  reply: {
    agent: Parameters<typeof agentReplyBody>[3];
    text?: string;
    messages: string;
  },
) {
  const binding =
    work.bindingId &&
    (await tdb.get<Binding>("staffLineBindings", work.bindingId));
  const user = binding ? await ctx.db.get("users", binding.userId) : null;
  let messages: MessageInput[] = [];
  try {
    messages = JSON.parse(reply.messages) as MessageInput[];
  } catch {
    /* Internal callers only; an unreadable list sends the text alone. */
  }
  return agentReplyBody(
    reply.text,
    messages,
    languageOf(user, work),
    reply.agent,
  );
}

/** HH:MM in the organization's time zone. */
function clockTime(at: number, timezone: string | undefined) {
  const offset = timezone ? timezoneOffsetMinutes(timezone) : null;
  return new Date(at + (offset?.ok ? offset.value : 420) * 60_000)
    .toISOString()
    .slice(11, 16);
}

/** The person's Yongkit language, else the language of their message. */
export const languageOf = (
  user: { preferredLocale?: "th" | "en" } | null,
  work: Work,
) => user?.preferredLocale ?? work.language;

/**
 * "No longer linked" answers the first message after this LINE lost its
 * binding on this connection; later messages get "Link your account".
 */
async function unlinkedSince(tdb: Tdb, work: Work, attempt: Attempt) {
  const [revoked] = await tdb
    .byIndex<Binding>("staffLineBindings", "by_orgId_lineUserId_state", [
      { field: "lineUserId", value: work.lineUserId },
      { field: "state", value: "revoked" },
    ])
    .take(1, "desc");
  if (revoked?.connectionId !== work.connectionId || !revoked.revokedAt)
    return false;
  const previous = await tdb
    .byIndex<Attempt>(
      "staffLineLinkAttempts",
      "by_orgId_connectionId_lineUserId_seq",
      [
        { field: "connectionId", value: work.connectionId },
        { field: "lineUserId", value: work.lineUserId },
        { field: "seq", value: attempt.seq - 1 },
      ],
    )
    .unique();
  return !previous || previous.createdAt <= revoked.revokedAt;
}

/** Runs an action button, Confirm, Cancel or typed reason; the reply body. */
async function actReply(ctx: MutationCtx, tdb: Tdb, work: Work) {
  const binding =
    work.bindingId &&
    (await tdb.get<Binding>("staffLineBindings", work.bindingId));
  const user = binding ? await ctx.db.get("users", binding.userId) : null;
  const org = await ctx.db.get("organizations", work.orgId);
  const origin = appOrigin();
  if (!binding || !user || !org || !origin) return undefined;
  const language = languageOf(user, work);
  const result = await act({
    ctx,
    tdb,
    binding,
    origin,
    language,
    actor: user.displayName,
    member: {
      clerkOrgId: org.clerkOrganizationId,
      clerkUserId: user.clerkUserId,
    },
    data: work.act,
    question: work.question,
    access: await doAccess(tdb, binding.membershipId),
  });
  return replyBody(result.messages, language, result.agent);
}

/** A typed action naming one record: the tap's reply, or none to list them. */
async function typedReply(
  ctx: MutationCtx,
  tdb: Tdb,
  work: Work,
  intent: Intent,
) {
  const binding =
    work.bindingId &&
    (await tdb.get<Binding>("staffLineBindings", work.bindingId));
  const user = binding ? await ctx.db.get("users", binding.userId) : null;
  const org = await ctx.db.get("organizations", work.orgId);
  const origin = appOrigin();
  if (!binding || !user || !org || !origin) return undefined;
  const language = languageOf(user, work);
  const result = await typedAct({
    ctx,
    tdb,
    binding,
    origin,
    language,
    actor: user.displayName,
    member: {
      clerkOrgId: org.clerkOrganizationId,
      clerkUserId: user.clerkUserId,
    },
    intent,
    timezone: org.settings.timezone,
    askAccess: await askAccess(tdb, binding.membershipId),
    access: await doAccess(tdb, binding.membershipId),
  });
  return result
    ? replyBody(result.messages, language, result.agent, work.quoteHandle)
    : undefined;
}

/** Ask rechecks read permissions and current data on every attempt. */
async function messageBody(
  ctx: MutationCtx,
  tdb: Tdb,
  work: Work,
  link?: { url: string; attempt: Attempt },
): Promise<string> {
  if (link) {
    const noLonger = await unlinkedSince(tdb, work, link.attempt);
    return replyBody(
      [
        noLonger
          ? { type: "noLongerLinked", linkUrl: link.url }
          : { type: "linkYourAccount", linkUrl: link.url },
      ],
      work.language,
    );
  }
  const binding =
    work.bindingId &&
    (await tdb.get<Binding>("staffLineBindings", work.bindingId));
  const user = binding ? await ctx.db.get("users", binding.userId) : null;
  const language = languageOf(user, work);
  if (work.kind === "ask" && work.slowDownUntil !== undefined) {
    const org = await ctx.db.get("organizations", work.orgId);
    return replyBody(
      [
        {
          type: "slowDown",
          time: clockTime(work.slowDownUntil, org?.settings.timezone),
        },
      ],
      language,
    );
  }
  if (work.kind === "ask") {
    if (work.reply) return work.reply;
    const origin = appOrigin();
    const org = await ctx.db.get("organizations", work.orgId);
    if (work.intent && binding && user && org && origin) {
      try {
        const result = await answer({
          ctx,
          origin,
          language,
          timezone: org.settings.timezone,
          access: await askAccess(tdb, binding.membershipId),
          canDo: await doAccess(tdb, binding.membershipId),
          member: {
            clerkOrgId: org.clerkOrganizationId,
            clerkUserId: user.clerkUserId,
          },
          intent: work.intent,
        });
        return replyBody(
          result.messages,
          language,
          result.agent,
          work.quoteHandle,
        );
      } catch {
        /* Never log question or response data. */
      }
    }
    return replyBody([{ type: "tryAgain" }], language);
  }
  if (work.kind === "act")
    return work.reply ?? replyBody([{ type: "tryAgain" }], language);
  if (work.kind === "text_only")
    return replyBody([{ type: "textOnly" }], language);
  const organization = await ctx.db.get("organizations", work.orgId);
  return replyBody(
    [
      {
        type: "linked",
        name: user?.displayName ?? "",
        organization: organization?.name ?? "",
      },
    ],
    language,
  );
}

export const authorizeDispatch = internalMutation({
  args: leaseArgs,
  returns: v.union(
    v.object({ ok: v.literal(false) }),
    v.object({
      ok: v.literal(true),
      replyHandle: v.string(),
      preparedBody: v.string(),
      previouslyDispatched: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const loaded = await authorized(ctx, args);
    if (!loaded) return refused;
    const { tdb, work } = loaded;
    if (!work.prepared || !work.replyHandle) return refused;
    let link;
    if (work.kind === "unbound") {
      const attempt =
        work.linkAttemptId &&
        (await tdb.get<Attempt>("staffLineLinkAttempts", work.linkAttemptId));
      const origin = appOrigin();
      const ref = await linkRef(work);
      if (
        !origin ||
        attempt?.state !== "issued" ||
        attempt.expiresAt <= Date.now() ||
        attempt.refHash !== (await sha256(ref))
      ) {
        await terminate(tdb, work, "cancelled");
        return refused;
      }
      link = { url: linkUrl(origin, ref), attempt };
    }
    const preparedBody = await revealCards(
      await messageBody(ctx, tdb, work, link),
    );
    await lease(
      ctx,
      tdb,
      work,
      { state: "dispatching", dispatched: true, attempts: work.attempts + 1 },
      Date.now(),
    );
    return {
      ok: true as const,
      replyHandle: work.replyHandle,
      preparedBody,
      previouslyDispatched: work.dispatched,
    };
  },
});

export const finishWork = internalMutation({
  args: {
    ...workRef,
    leaseId: v.string(),
    state: v.union(
      v.literal("accepted"),
      v.literal("expired"),
      v.literal("failed"),
      v.literal("uncertain"),
    ),
    /** The body LINE accepted, kept as readable text for chat context. */
    body: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const loaded = await load(ctx, args);
    if (loaded === null || loaded.work.leaseId !== args.leaseId) return false;
    const { tdb, work } = loaded;
    // The worker already decided whether an earlier attempt was ambiguous.
    const now = Date.now();
    if (args.state === "accepted") {
      await countAcceptedReply(tdb, work.connectionId, now);
      const text = args.body && readableText(args.body);
      if (
        text &&
        work.bindingId &&
        (work.kind === "ask" || work.kind === "act")
      )
        await recordChatMessage(tdb, {
          bindingId: work.bindingId,
          direction: "out",
          text,
          now,
        });
    }
    await tdb.patch("staffLineWork", work._id, {
      state: args.state,
      finishedAt: now,
      leaseId: undefined,
      leaseExpiresAt: undefined,
      replyHandle: undefined,
      intent: undefined,
      question: undefined,
      selection: undefined,
      quoteHandle: undefined,
      act: undefined,
      reply: undefined,
    });
    return true;
  },
});
