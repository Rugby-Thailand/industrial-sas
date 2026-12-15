import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { internal } from "../_generated/api";
import { doAccess, staffEnabled, eligibleMember } from "../authorization";
import { isRetryKey } from "../customerLine";
import {
  fenceOf,
  kickMenuSync,
  latestForLine,
  queueMenuSync,
  reachability,
  revokeBinding,
  senderBinding,
  tenantReader,
  tenantWriter,
  userBinding,
  type Tdb,
} from "../lib/staffLineBindings";
import {
  connectionLive,
  LIMITS,
  sha256,
  type Attempt,
  type Connection,
  type Work,
} from "./policy";
import { staffLineEvent, type StaffLineEvent } from "./eventShape";
import { awaitReason, pendingReason, sealTap } from "../chat";
import { recordChatMessage } from "../lib/chatMessages";
import {
  STAFF_CHAT_MESSAGE_LIMIT,
  consumeActionQuota,
} from "../lib/actionQuota";
import { CHAT_ACTIONS, parseAct, reasonOf } from "../model/chat/actions";

export const findConnection = internalQuery({
  args: { webhookKey: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("staffLineConnections"),
      botUserId: v.string(),
      verifierCiphertext: v.string(),
      senderCiphertext: v.optional(v.string()),
      revision: v.number(),
    }),
  ),
  handler: async (ctx, { webhookKey }) => {
    if (!isRetryKey(webhookKey)) return null;
    const route = await ctx.db
      .query("staffLineRoutes")
      .withIndex("by_webhookKey", (q) => q.eq("webhookKey", webhookKey))
      .unique();
    if (route === null) return null;
    const [connection, organization] = await Promise.all([
      ctx.db.get("staffLineConnections", route.connectionId),
      ctx.db.get("organizations", route.ownerOrganizationId),
    ]);
    if (
      connection === null ||
      organization?.status !== "ACTIVE" ||
      connection.orgId !== route.ownerOrganizationId ||
      connection.webhookKey !== webhookKey ||
      connection.botUserId !== route.botUserId ||
      connection.state !== "active" ||
      !(await staffEnabled(tenantReader(ctx.db, connection.orgId))) ||
      connection.sealedVerifier === undefined
    )
      return null;
    return {
      _id: connection._id,
      botUserId: connection.botUserId,
      verifierCiphertext: connection.sealedVerifier,
      revision: connection.revision,
      ...(connection.sealedSender === undefined
        ? {}
        : { senderCiphertext: connection.sealedSender }),
    };
  },
});

interface Scope {
  readonly ctx: MutationCtx;
  readonly tdb: Tdb;
  readonly connection: Connection;
  readonly now: number;
}

async function enqueue(
  { ctx, tdb, connection, now }: Scope,
  fields: {
    kind: Work["kind"];
    event: StaffLineEvent;
    lineUserId: string;
    replyHandle: string;
    bindingId?: Id<"staffLineBindings">;
    bindingGeneration?: number;
    slowDownUntil?: number;
    /** The linked person's Yongkit language, if known. */
    locale?: "th" | "en" | undefined;
  },
) {
  const { event, locale, ...rest } = fields;
  const limited = rest.slowDownUntil !== undefined;
  const workId = (await tdb.insert("staffLineWork", {
    ...rest,
    ...(rest.kind === "ask" && !limited
      ? {
          question: event.question,
          quoteHandle: event.quoteToken,
          selection: event.selection,
        }
      : {}),
    ...(rest.kind === "act"
      ? event.act
        ? { act: await sealTap(event.act) }
        : { question: event.question }
      : {}),
    // Typed Thai, or plain English words, answer in kind; codes, single
    // words, stickers and taps keep the person's language, else Thai.
    language: event.languageHint ?? locale ?? "th",
    eventId: event.eventId,
    connectionId: connection._id,
    acceptedRevision: connection.revision,
    receivedAt: event.timestamp,
    replyExpiresAt: event.timestamp + LIMITS.replyWindowMs,
    state: "queued",
    attempts: 0,
    dispatched: false,
  })) as Id<"staffLineWork">;
  // The person's typed words, kept 30 days for chat context (5.9, 5.15).
  if (
    rest.bindingId &&
    event.question &&
    !limited &&
    (rest.kind === "ask" || rest.kind === "act")
  )
    await recordChatMessage(tdb, {
      bindingId: rest.bindingId,
      direction: "in",
      text: event.question,
      workId,
      now,
    });
  const ref = { orgId: connection.orgId, workId };
  // Each lease schedules its own recovery (dispatch.ts); the sweep closes
  // work whose first run never claimed it.
  for (const delay of [0, LIMITS.sweepDelayMs])
    await ctx.scheduler.runAfter(delay, internal.staffLine.worker.deliver, ref);
}

/** The callback only executes what confirmLink recorded. */
async function onAccountLink(scope: Scope, event: StaffLineEvent) {
  const { ctx, tdb, connection, now } = scope;
  const nonceHash = await sha256(event.nonce!);
  const attempt = await tdb
    .byIndex<Attempt>("staffLineLinkAttempts", "by_orgId_nonceHash", [
      { field: "nonceHash", value: nonceHash },
    ])
    .unique();
  if (attempt === null || attempt.state !== "confirmed") return;
  const fail = () =>
    tdb.patch("staffLineLinkAttempts", attempt._id, {
      state: "failed",
      finishedAt: now,
    });
  if (event.linkResult !== "ok") return await fail();

  const { membershipId, userId, fenceGeneration } = attempt;
  if (
    membershipId === undefined ||
    userId === undefined ||
    fenceGeneration === undefined ||
    attempt.expiresAt <= now ||
    attempt.connectionId !== connection._id ||
    attempt.connectionRevision !== connection.revision ||
    event.lineUserId !== attempt.lineUserId
  )
    return await fail();
  const latest = await latestForLine(tdb, connection._id, attempt.lineUserId);
  if (latest?._id !== attempt._id) return await fail();
  if ((await fenceOf(tdb, membershipId)) !== fenceGeneration)
    return await fail();
  const user = await ctx.db.get("users", userId);
  if (
    user?.status !== "ACTIVE" ||
    !(await eligibleMember(tdb, membershipId, userId, now))
  )
    return await fail();
  const reachable = await reachability(tdb, connection._id, attempt.lineUserId);
  if (reachable?.reachable === false) return await fail();

  // Conflicts must be exactly what the user saw and agreed to replace.
  if ((await senderBinding(tdb, attempt.lineUserId)) !== null)
    return await fail();
  const current = await userBinding(tdb, userId);
  const agreed = attempt.replace;
  if (
    (current === null) !== (agreed === undefined) ||
    (current !== null &&
      (current._id !== agreed!.bindingId ||
        current.generation !== agreed!.generation))
  )
    return await fail();
  if (current !== null) await revokeBinding(tdb, current, "REPLACED", now);

  const generation = await fenceOf(tdb, membershipId);
  const bindingId = (await tdb.insert("staffLineBindings", {
    connectionId: connection._id,
    lineUserId: attempt.lineUserId,
    membershipId,
    userId,
    generation,
    state: "active",
    reachable: true,
    reachabilityAt: reachable?.timestamp ?? event.timestamp,
    linkedAt: now,
  })) as Id<"staffLineBindings">;
  await tdb.patch("staffLineLinkAttempts", attempt._id, {
    state: "consumed",
    finishedAt: now,
  });
  await queueMenuSync(tdb, bindingId);
  if (event.replyHandle)
    await enqueue(scope, {
      kind: "link_result",
      event,
      lineUserId: attempt.lineUserId,
      replyHandle: event.replyHandle,
      bindingId,
      bindingGeneration: generation,
      locale: user.preferredLocale,
    });
}

async function onReachability(scope: Scope, event: StaffLineEvent) {
  const { tdb, connection } = scope;
  const lineUserId = event.lineUserId!;
  const previous = await reachability(tdb, connection._id, lineUserId);
  const found = await senderBinding(tdb, lineUserId);
  const binding = found?.connectionId === connection._id ? found : null;
  const timestamp = event.timestamp;
  const reachable = event.type === "follow";
  const last = previous?.timestamp ?? binding?.reachabilityAt ?? 0;
  if (timestamp < last || (timestamp === last && reachable)) return;
  if (previous)
    await tdb.patch("staffLineReachability", previous._id, {
      timestamp,
      reachable,
    });
  else
    await tdb.insert("staffLineReachability", {
      connectionId: connection._id,
      lineUserId,
      timestamp,
      reachable,
    });
  if (binding) {
    await tdb.patch("staffLineBindings", binding._id, {
      reachable,
      reachabilityAt: timestamp,
    });
    // Unblocking brings the member's menu back (2.14).
    if (reachable) await queueMenuSync(tdb, binding._id);
  }
}

/** The work a linked person's message or postback needs, if any. */
async function requestKind(
  { ctx, tdb, now }: Scope,
  binding: NonNullable<Awaited<ReturnType<typeof senderBinding>>>,
  event: StaffLineEvent,
): Promise<Work["kind"] | null> {
  if (event.content === "other") return "text_only";
  if (event.act) {
    const parsed = parseAct(event.act);
    // Return and Reject open the keyboard and wait here for the typed
    // reason; the act reply asks for it (4.10). The latest tap wins, and a
    // tap without the right waits for nothing.
    const spec = parsed?.kind === "do" ? CHAT_ACTIONS[parsed.action] : null;
    if (
      parsed?.kind === "do" &&
      spec?.reason &&
      (await doAccess(tdb, binding.membershipId))(spec.topic).allowed
    )
      await awaitReason(ctx, tdb, binding, parsed, now);
    return "act";
  }
  if (
    event.question &&
    reasonOf(event.question) !== null &&
    (await pendingReason(tdb, binding, now))
  )
    return "act";
  return event.question || event.selection ? "ask" : null;
}

async function onRequest(scope: Scope, event: StaffLineEvent) {
  const { tdb, connection } = scope;
  const lineUserId = event.lineUserId!;
  const found = await senderBinding(tdb, lineUserId);
  // Ignore bindings from a replaced bot while paginated release is finishing.
  const binding = found?.connectionId === connection._id ? found : null;
  if (binding) {
    if (!binding.reachable) return;
    const locale = (await scope.ctx.db.get("users", binding.userId))
      ?.preferredLocale;
    // Every message and tap counts toward the member's limit (5.10).
    const quota = await consumeActionQuota(
      tdb,
      binding.userId,
      STAFF_CHAT_MESSAGE_LIMIT,
      scope.now,
    );
    if (!quota.allowed)
      return await enqueue(scope, {
        kind: "ask",
        event,
        lineUserId,
        replyHandle: event.replyHandle!,
        bindingId: binding._id,
        bindingGeneration: binding.generation,
        slowDownUntil: scope.now + quota.retryAfterMs,
        locale,
      });
    const kind = await requestKind(scope, binding, event);
    if (kind)
      await enqueue(scope, {
        kind,
        event,
        lineUserId,
        replyHandle: event.replyHandle!,
        bindingId: binding._id,
        bindingGeneration: binding.generation,
        locale,
      });
    return;
  }
  if (
    (await reachability(tdb, connection._id, lineUserId))?.reachable === false
  )
    return;
  await enqueue(scope, {
    kind: "unbound",
    event,
    lineUserId,
    replyHandle: event.replyHandle!,
  });
}

export const acceptEvents = internalMutation({
  args: {
    connectionId: v.string(),
    revision: v.number(),
    destination: v.string(),
    events: v.array(staffLineEvent),
  },
  returns: v.object({
    status: v.union(v.literal("ok"), v.literal("stale")),
    applied: v.number(),
  }),
  handler: async (ctx, args) => {
    const stale = { status: "stale" as const, applied: 0 };
    const connectionId = ctx.db.normalizeId(
      "staffLineConnections",
      args.connectionId,
    );
    if (connectionId === null || args.events.length > LIMITS.events)
      return stale;
    const connection = await ctx.db.get("staffLineConnections", connectionId);
    const organization =
      connection && (await ctx.db.get("organizations", connection.orgId));
    if (
      !connectionLive(connection, args.revision) ||
      connection.botUserId !== args.destination ||
      organization?.status !== "ACTIVE" ||
      !(await staffEnabled(tenantReader(ctx.db, connection.orgId)))
    )
      return stale;
    const tdb = tenantWriter(ctx.db, connection.orgId);
    const scope: Scope = { ctx, tdb, connection, now: Date.now() };
    let applied = 0;
    for (const event of args.events) {
      const seen = await tdb
        .byIndex("staffLineEvents", "by_orgId_connectionId_eventId", [
          { field: "connectionId", value: connection._id },
          { field: "eventId", value: event.eventId },
        ])
        .first();
      if (seen !== null) continue;
      await tdb.insert("staffLineEvents", {
        connectionId: connection._id,
        eventId: event.eventId,
        receivedAt: scope.now,
      });
      applied += 1;
      if (event.type === "leave" && event.chatId)
        await ctx.scheduler.runAfter(0, internal.staffLine.worker.leave, {
          webhookKey: connection.webhookKey,
          revision: connection.revision,
          chatId: event.chatId,
        });
      else if (event.type === "accountLink" && connection.enabled)
        await onAccountLink(scope, event);
      else if (!event.lineUserId) continue;
      else if (event.type === "follow" || event.type === "unfollow")
        await onReachability(scope, event);
      else if (connection.enabled && event.replyHandle)
        await onRequest(scope, event);
    }
    await kickMenuSync(ctx.scheduler, tdb);
    return { status: "ok" as const, applied };
  },
});
