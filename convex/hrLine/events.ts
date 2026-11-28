import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { actorHoldsAll } from "../customerLine/policy";
import {
  bindingLive,
  employeeBinding,
  fenceOf,
  revokeBinding,
  senderBinding,
  tenantWriter,
  type Tdb,
} from "./bindings";
import {
  connectionLive,
  employeeEligible,
  LIMITS,
  SELF_ACCESS,
  sha256,
  WEBHOOK_KEY,
  type Attempt,
  type Connection,
} from "./policy";
import { deliverWork, hrLineEvent, type HrLineEvent } from "./references";
import type { hrLineCategory } from "./schema";

export const findConnection = internalQuery({
  args: { webhookKey: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("hrLineConnections"),
      botUserId: v.string(),
      verifierCiphertext: v.string(),
      revision: v.number(),
    }),
  ),
  handler: async (ctx, { webhookKey }) => {
    if (!WEBHOOK_KEY.test(webhookKey)) return null;
    const route = await ctx.db
      .query("hrLineRoutes")
      .withIndex("by_webhookKey", (q) => q.eq("webhookKey", webhookKey))
      .unique();
    if (route === null) return null;
    const [connection, organization] = await Promise.all([
      ctx.db.get("hrLineConnections", route.connectionId),
      ctx.db.get("organizations", route.ownerOrganizationId),
    ]);
    if (
      connection === null ||
      organization?.status !== "ACTIVE" ||
      connection.orgId !== route.ownerOrganizationId ||
      connection.webhookKey !== webhookKey ||
      connection.botUserId !== route.botUserId ||
      connection.state !== "active" ||
      connection.sealedVerifier === undefined
    )
      return null;
    return {
      _id: connection._id,
      botUserId: connection.botUserId,
      verifierCiphertext: connection.sealedVerifier,
      revision: connection.revision,
    };
  },
});

interface Scope {
  readonly ctx: MutationCtx;
  readonly tdb: Tdb;
  readonly connection: Connection;
  readonly organization: Doc<"organizations">;
  readonly now: number;
}

async function enqueue(
  { ctx, tdb, connection }: Scope,
  fields: {
    kind: "unbound" | "bound" | "link_result";
    event: HrLineEvent;
    lineUserId: string;
    replyHandle: string;
    bindingId?: Id<"hrLineBindings">;
    bindingGeneration?: number;
    category?: typeof hrLineCategory.type;
  },
) {
  const { event, ...rest } = fields;
  const workId = await tdb.insert("hrLineWork", {
    ...rest,
    eventId: event.eventId,
    connectionId: connection._id,
    acceptedRevision: connection.revision,
    receivedAt: event.timestamp,
    replyExpiresAt: event.timestamp + LIMITS.replyWindowMs,
    state: "queued",
    attempts: 0,
    dispatched: false,
  });
  const ref = { orgId: connection.orgId, workId };
  // Each lease schedules its own recovery (dispatch.ts); the sweep closes
  // work whose first run never claimed it.
  for (const delay of [0, LIMITS.sweepDelayMs])
    await ctx.scheduler.runAfter(delay, deliverWork, ref);
}

async function latestAttempt(
  tdb: Tdb,
  connectionId: Id<"hrLineConnections">,
  lineUserId: string,
) {
  const [latest] = await tdb
    .byIndex<Attempt>(
      "hrLineLinkAttempts",
      "by_orgId_connectionId_lineUserId_seq",
      [
        { field: "connectionId", value: connectionId },
        { field: "lineUserId", value: lineUserId },
      ],
    )
    .take(1, "desc");
  return latest ?? null;
}

/** §8.2 steps 5–6: the callback only executes what confirmLink recorded. */
async function onAccountLink(scope: Scope, event: HrLineEvent) {
  const { ctx, tdb, connection, organization, now } = scope;
  const nonceHash = await sha256(event.nonce!);
  const attempt = await tdb
    .byIndex<Attempt>("hrLineLinkAttempts", "by_orgId_nonceHash", [
      { field: "nonceHash", value: nonceHash },
    ])
    .unique();
  if (attempt === null || attempt.state !== "confirmed") return;
  const fail = () =>
    tdb.patch("hrLineLinkAttempts", attempt._id, {
      state: "failed",
      finishedAt: now,
    });
  if (event.linkResult !== "ok") return await fail();

  const { employeeId, userId, fenceGeneration } = attempt;
  if (
    employeeId === undefined ||
    userId === undefined ||
    fenceGeneration === undefined ||
    attempt.expiresAt <= now ||
    attempt.connectionId !== connection._id ||
    attempt.connectionRevision !== connection.revision ||
    event.lineUserId !== attempt.lineUserId
  )
    return await fail();
  const latest = await latestAttempt(tdb, connection._id, attempt.lineUserId);
  if (latest?._id !== attempt._id) return await fail();
  if ((await fenceOf(tdb, employeeId)) !== fenceGeneration) return await fail();
  const employee = await tdb.get<Doc<"hrEmployees">>("hrEmployees", employeeId);
  if (!employeeEligible(employee, userId, organization, now))
    return await fail();
  if (!(await actorHoldsAll(ctx.db, organization._id, userId, [SELF_ACCESS])))
    return await fail();

  // Conflicts must be exactly what the user saw and agreed to replace.
  if ((await senderBinding(tdb, connection._id, attempt.lineUserId)) !== null)
    return await fail();
  const current = await employeeBinding(tdb, connection._id, employeeId);
  const agreed = attempt.replace;
  if (
    (current === null) !== (agreed === undefined) ||
    (current !== null &&
      (current._id !== agreed!.bindingId ||
        current.generation !== agreed!.generation))
  )
    return await fail();
  if (current !== null) await revokeBinding(tdb, current, "REPLACED", now);

  const generation = await fenceOf(tdb, employeeId);
  const bindingId = (await tdb.insert("hrLineBindings", {
    connectionId: connection._id,
    lineUserId: attempt.lineUserId,
    employeeId,
    userId,
    generation,
    state: "active",
    reachable: true,
    reachabilityAt: event.timestamp,
    linkedAt: now,
  })) as Id<"hrLineBindings">;
  await tdb.patch("hrLineLinkAttempts", attempt._id, {
    state: "consumed",
    finishedAt: now,
  });
  if (event.replyHandle)
    await enqueue(scope, {
      kind: "link_result",
      event,
      lineUserId: attempt.lineUserId,
      replyHandle: event.replyHandle,
      bindingId,
      bindingGeneration: generation,
      category: "MENU",
    });
}

async function onReachability(scope: Scope, event: HrLineEvent) {
  const binding = await senderBinding(
    scope.tdb,
    scope.connection._id,
    event.lineUserId!,
  );
  if (binding === null || event.timestamp <= binding.reachabilityAt) return;
  await scope.tdb.patch("hrLineBindings", binding._id, {
    reachable: event.type === "follow",
    reachabilityAt: event.timestamp,
  });
}

async function onRequest(scope: Scope, event: HrLineEvent) {
  const { ctx, tdb, connection, organization, now } = scope;
  const lineUserId = event.lineUserId!;
  let binding = await senderBinding(tdb, connection._id, lineUserId);
  if (
    binding !== null &&
    (await bindingLive(
      tdb,
      organization,
      {
        connectionId: connection._id,
        bindingId: binding._id,
        generation: binding.generation,
      },
      now,
      ctx.db,
    )) === null
  ) {
    // Offboarded, inactive, reassigned or no longer a member: close LINE.
    await revokeBinding(tdb, binding, "INELIGIBLE", now);
    binding = null;
  }
  await enqueue(scope, {
    kind: binding === null ? "unbound" : "bound",
    event,
    lineUserId,
    replyHandle: event.replyHandle!,
    ...(binding === null
      ? {}
      : { bindingId: binding._id, bindingGeneration: binding.generation }),
    ...(event.category === undefined ? {} : { category: event.category }),
  });
}

export const acceptEvents = internalMutation({
  args: {
    connectionId: v.string(),
    revision: v.number(),
    destination: v.string(),
    events: v.array(hrLineEvent),
  },
  returns: v.object({
    status: v.union(v.literal("ok"), v.literal("stale")),
    applied: v.number(),
  }),
  handler: async (ctx, args) => {
    const stale = { status: "stale" as const, applied: 0 };
    const connectionId = ctx.db.normalizeId(
      "hrLineConnections",
      args.connectionId,
    );
    if (connectionId === null || args.events.length > LIMITS.events)
      return stale;
    const connection = await ctx.db.get("hrLineConnections", connectionId);
    const organization =
      connection && (await ctx.db.get("organizations", connection.orgId));
    if (
      !connectionLive(connection, args.revision) ||
      connection.botUserId !== args.destination ||
      organization?.status !== "ACTIVE"
    )
      return stale;
    const tdb = tenantWriter(ctx.db, connection.orgId);
    const scope: Scope = {
      ctx,
      tdb,
      connection,
      organization,
      now: Date.now(),
    };
    let applied = 0;
    for (const event of args.events) {
      const seen = await tdb
        .byIndex("hrLineEvents", "by_orgId_connectionId_eventId", [
          { field: "connectionId", value: connection._id },
          { field: "eventId", value: event.eventId },
        ])
        .first();
      if (seen !== null) continue;
      await tdb.insert("hrLineEvents", {
        connectionId: connection._id,
        eventId: event.eventId,
        receivedAt: scope.now,
      });
      applied += 1;
      if (event.type === "accountLink") await onAccountLink(scope, event);
      else if (!event.lineUserId) continue;
      else if (event.type === "follow" || event.type === "unfollow")
        await onReachability(scope, event);
      else if (event.replyHandle) await onRequest(scope, event);
    }
    return { status: "ok" as const, applied };
  },
});
