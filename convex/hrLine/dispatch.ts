import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { bindingLive, senderBinding, tenantWriter, type Tdb } from "./bindings";
import {
  categoryCard,
  disabledCard,
  linkedCard,
  menuCard,
  MENU_TARGETS,
  replyBody,
  unboundCard,
  type Button,
} from "./cards";
import {
  appOrigin,
  connectionLive,
  handoffUrl,
  LIMITS,
  linkUrl,
  localeOf,
  randomToken,
  sha256,
  type Attempt,
  type Connection,
  type Target,
  type Work,
} from "./policy";
import { deliverWork } from "./references";

/**
 * Reply transport (§8.5). The worker leases a work row, prepares one fixed
 * body, and before every provider attempt calls `authorizeDispatch`, which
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
  const workId = ctx.db.normalizeId("hrLineWork", args.workId);
  if (orgId === null || workId === null) return null;
  const tdb = tenantWriter(ctx.db, orgId);
  const work = await tdb.get<Work>("hrLineWork", workId).catch(() => null);
  if (work === null || TERMINAL.has(work.state)) return null;
  const organization = await ctx.db.get("organizations", orgId);
  return { tdb, work, organization };
}

async function terminate(tdb: Tdb, work: Work, state: Terminal) {
  // After any authorized attempt the outcome can no longer be ruled out.
  const final: Terminal =
    work.dispatched && state !== "accepted" && state !== "uncertain"
      ? "uncertain"
      : state;
  await tdb.patch("hrLineWork", work._id, {
    state: final,
    finishedAt: Date.now(),
    leaseId: undefined,
    leaseExpiresAt: undefined,
    replyHandle: undefined,
    preparedBody: undefined,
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
) {
  const leaseExpiresAt = now + LIMITS.leaseMs;
  await tdb.patch("hrLineWork", work._id, { ...fields, leaseExpiresAt });
  await ctx.scheduler.runAt(
    leaseExpiresAt + LIMITS.recoveryGraceMs,
    deliverWork,
    {
      orgId: work.orgId,
      workId: work._id,
    },
  );
}

const holds = (work: Work, leaseId: string, now: number) =>
  work.leaseId === leaseId &&
  (work.leaseExpiresAt ?? 0) > now &&
  (work.state === "leased" || work.state === "dispatching");

export const claimWork = internalMutation({
  args: workRef,
  returns: v.any(),
  handler: async (ctx, args) => {
    const loaded = await load(ctx, args);
    if (loaded === null) return { ok: false };
    const { tdb, work } = loaded;
    const now = Date.now();
    if (work.state !== "queued" && (work.leaseExpiresAt ?? 0) > now)
      return { ok: false };
    if (now >= work.replyExpiresAt) {
      await terminate(tdb, work, "expired");
      return { ok: false };
    }
    const connection = await tdb.get<Connection>(
      "hrLineConnections",
      work.connectionId,
    );
    if (!connectionLive(connection, work.acceptedRevision)) {
      await terminate(tdb, work, "stale");
      return { ok: false };
    }
    if (work.attempts >= LIMITS.dispatchAttempts) {
      await terminate(tdb, work, "failed");
      return { ok: false };
    }
    const leaseId = crypto.randomUUID();
    await lease(ctx, tdb, work, { state: "leased", leaseId }, now);
    return {
      ok: true,
      leaseId,
      senderCiphertext: connection.sealedSender,
      dispatched: work.dispatched,
      ...(work.preparedBody === undefined
        ? {}
        : { preparedBody: work.preparedBody }),
      ...(work.preparedBody === undefined && work.kind === "unbound"
        ? { needsLink: true }
        : {}),
    };
  },
});

async function newerUnbound(tdb: Tdb, work: Work) {
  const recent = await tdb
    .byIndex<Work>(
      "hrLineWork",
      "by_orgId_connectionId_lineUserId_receivedAt",
      [
        { field: "connectionId", value: work.connectionId },
        { field: "lineUserId", value: work.lineUserId },
      ],
    )
    .take(5, "desc");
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
): Promise<{ ref: string; attemptId: Id<"hrLineLinkAttempts"> }> {
  const previous = await tdb
    .byIndex<Attempt>(
      "hrLineLinkAttempts",
      "by_orgId_connectionId_lineUserId_seq",
      [
        { field: "connectionId", value: work.connectionId },
        { field: "lineUserId", value: work.lineUserId },
      ],
    )
    .take(5, "desc");
  for (const attempt of previous)
    if (attempt.state === "issued" || attempt.state === "confirmed")
      await tdb.patch("hrLineLinkAttempts", attempt._id, {
        state: "superseded",
        finishedAt: now,
      });
  const ref = randomToken();
  const attemptId = (await tdb.insert("hrLineLinkAttempts", {
    refHash: await sha256(ref),
    connectionId: work.connectionId,
    connectionRevision: work.acceptedRevision,
    lineUserId: work.lineUserId,
    seq: (previous[0]?.seq ?? 0) + 1,
    state: "issued",
    linkHandle,
    expiresAt: now + LIMITS.linkAttemptMs,
    createdAt: now,
  })) as Id<"hrLineLinkAttempts">;
  return { ref, attemptId };
}

/**
 * Re-checked immediately before asking LINE for a link token: the lease, the
 * reply window, the live connection and flag, and that the sender is still
 * unbound with no newer tap. `issue: false` means the flag is off and the
 * disabled card needs no token. prepareWork re-validates after the call.
 */
export const authorizeLinkIssue = internalMutation({
  args: { ...workRef, leaseId: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(false) }),
    v.object({ ok: v.literal(true), issue: v.literal(false) }),
    v.object({
      ok: v.literal(true),
      issue: v.literal(true),
      lineUserId: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const loaded = await load(ctx, args);
    const now = Date.now();
    if (loaded === null || !holds(loaded.work, args.leaseId, now))
      return { ok: false as const };
    const { tdb, work, organization } = loaded;
    if (work.kind !== "unbound" || work.preparedBody !== undefined)
      return { ok: false as const };
    const deny = async (state: Terminal) => {
      await terminate(tdb, work, state);
      return { ok: false as const };
    };
    if (now >= work.replyExpiresAt) return await deny("expired");
    const connection = await tdb.get<Connection>(
      "hrLineConnections",
      work.connectionId,
    );
    if (!connectionLive(connection, work.acceptedRevision))
      return await deny("stale");
    if (organization?.status !== "ACTIVE") return await deny("cancelled");
    if (!connection.enabled)
      return { ok: true as const, issue: false as const };
    // Never issue a token for a sender that is already bound.
    if (
      (await senderBinding(tdb, work.connectionId, work.lineUserId)) !== null ||
      (await newerUnbound(tdb, work))
    )
      return await deny("cancelled");
    return {
      ok: true as const,
      issue: true as const,
      lineUserId: work.lineUserId,
    };
  },
});

export const prepareWork = internalMutation({
  args: { ...workRef, leaseId: v.string(), linkHandle: v.optional(v.string()) },
  returns: v.any(),
  handler: async (ctx, args) => {
    const loaded = await load(ctx, args);
    const now = Date.now();
    if (loaded === null || !holds(loaded.work, args.leaseId, now))
      return { ok: false };
    const { tdb, work, organization } = loaded;
    if (work.preparedBody !== undefined)
      return { ok: true, preparedBody: work.preparedBody };
    const connection = await tdb.get<Connection>(
      "hrLineConnections",
      work.connectionId,
    );
    if (!connectionLive(connection, work.acceptedRevision)) {
      await terminate(tdb, work, "stale");
      return { ok: false };
    }
    const origin = appOrigin();
    if (origin === null || organization?.status !== "ACTIVE") {
      await terminate(tdb, work, "failed");
      return { ok: false };
    }
    const locale = localeOf(organization);
    let message;
    let linkAttemptId: Id<"hrLineLinkAttempts"> | undefined;
    if (!connection.enabled) {
      message = disabledCard();
    } else if (work.kind === "unbound") {
      if (
        (await senderBinding(tdb, work.connectionId, work.lineUserId)) !==
          null ||
        (await newerUnbound(tdb, work))
      ) {
        // Linked meanwhile, or a newer tap answers for this sender.
        await terminate(tdb, work, "cancelled");
        return { ok: false };
      }
      if (!args.linkHandle) {
        await terminate(tdb, work, "failed");
        return { ok: false };
      }
      const issued = await issueAttempt(tdb, work, args.linkHandle, now);
      linkAttemptId = issued.attemptId;
      message = unboundCard(linkUrl(origin, locale, issued.ref));
    } else {
      const binding = await bindingLive(
        tdb,
        organization,
        {
          connectionId: work.connectionId,
          bindingId: work.bindingId!,
          generation: work.bindingGeneration!,
        },
        now,
        ctx.db,
      );
      if (binding === null) {
        await terminate(tdb, work, "cancelled");
        return { ok: false };
      }
      const targets: readonly Target[] =
        work.kind === "link_result" ||
        work.category === undefined ||
        work.category === "MENU"
          ? MENU_TARGETS
          : [work.category];
      const buttons: Button[] = [];
      for (const target of targets) {
        const ref = randomToken();
        await tdb.insert("hrLineHandoffs", {
          refHash: await sha256(ref),
          connectionId: work.connectionId,
          connectionRevision: work.acceptedRevision,
          bindingId: binding._id,
          bindingGeneration: binding.generation,
          employeeId: binding.employeeId,
          userId: binding.userId,
          target,
          expiresAt: now + LIMITS.handoffMs,
          createdAt: now,
        });
        buttons.push({ target, url: handoffUrl(origin, locale, ref) });
      }
      message =
        work.kind === "link_result"
          ? linkedCard(buttons)
          : buttons.length === 1
            ? categoryCard(buttons[0]!)
            : menuCard(buttons);
    }
    const preparedBody = replyBody(message);
    await tdb.patch("hrLineWork", work._id, {
      preparedBody,
      preparedEnabled: connection.enabled,
      ...(linkAttemptId === undefined ? {} : { linkAttemptId }),
    });
    return { ok: true, preparedBody };
  },
});

export const authorizeDispatch = internalMutation({
  args: { ...workRef, leaseId: v.string() },
  returns: v.any(),
  handler: async (ctx, args) => {
    const loaded = await load(ctx, args);
    const now = Date.now();
    if (loaded === null || !holds(loaded.work, args.leaseId, now))
      return { ok: false };
    const { tdb, work, organization } = loaded;
    const deny = async (state: Terminal) => {
      await terminate(tdb, work, state);
      return { ok: false };
    };
    if (work.preparedBody === undefined || work.replyHandle === undefined)
      return await deny("cancelled");
    // Time and the persisted attempt budget bound every run, resumed or not;
    // terminate records `uncertain` when an earlier attempt was dispatched.
    if (now >= work.replyExpiresAt) return await deny("expired");
    if (work.attempts >= LIMITS.dispatchAttempts) return await deny("failed");
    const connection = await tdb.get<Connection>(
      "hrLineConnections",
      work.connectionId,
    );
    if (
      !connectionLive(connection, work.acceptedRevision) ||
      connection.enabled !== work.preparedEnabled
    )
      return await deny("stale");
    if (organization?.status !== "ACTIVE") return await deny("cancelled");
    if (work.kind === "unbound") {
      if (connection.enabled) {
        const attempt =
          work.linkAttemptId === undefined
            ? null
            : await tdb.get<Attempt>("hrLineLinkAttempts", work.linkAttemptId);
        if (
          attempt === null ||
          attempt.state !== "issued" ||
          attempt.expiresAt <= now ||
          (await senderBinding(tdb, work.connectionId, work.lineUserId)) !==
            null
        )
          return await deny("cancelled");
      }
    } else if (
      (await bindingLive(
        tdb,
        organization,
        {
          connectionId: work.connectionId,
          bindingId: work.bindingId!,
          generation: work.bindingGeneration!,
        },
        now,
        ctx.db,
      )) === null
    ) {
      return await deny("cancelled");
    }
    await lease(
      ctx,
      tdb,
      work,
      { state: "dispatching", dispatched: true, attempts: work.attempts + 1 },
      now,
    );
    return {
      ok: true,
      replyHandle: work.replyHandle,
      preparedBody: work.preparedBody,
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
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const loaded = await load(ctx, args);
    if (loaded === null || loaded.work.leaseId !== args.leaseId) return false;
    const { tdb, work } = loaded;
    // The worker already decided whether an earlier attempt was ambiguous.
    await tdb.patch("hrLineWork", work._id, {
      state: args.state,
      finishedAt: Date.now(),
      leaseId: undefined,
      leaseExpiresAt: undefined,
      replyHandle: undefined,
      preparedBody: undefined,
    });
    return true;
  },
});
