/**
 * Messages the app writes itself and sends to a customer's LINE group. This
 * file knows how one goes out, once, and nothing of what it says: the feature
 * that owns the paper gives the words, the right of its sender, and whether
 * the message is still wanted when it is about to leave.
 *
 * Once means: one row for each version and LINE group, one retry key while an
 * attempt may have reached LINE, and one lease at a time.
 */
import type { FunctionReference } from "convex/server";
import type { Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { primaryConnection } from "./groups";
import {
  actorHoldsAll,
  LIMITS,
  replyBlocker,
  type Connection,
  type Group,
} from "./policy";
import type { messageReason } from "./schema";
import { decryptLineCredential } from "./transportCrypto";
import { lineGroupRoom, pushLineGroupMessage } from "./transportProvider";

export type LineMessage = Doc<"customerLineMessages">;
type Reason = Infer<typeof messageReason>;
type Source = Pick<LineMessage, "sourceId" | "versionNo">;
type Worker = FunctionReference<
  "action",
  "internal",
  { messageId: Id<"customerLineMessages"> },
  null
>;

/** Time to take a message back. Nothing leaves before it is over. */
export const MESSAGE_HOLD_MS = 5_000;
const RULES = Object.freeze({
  /** Between tries, when LINE was busy or did not answer. */
  waitsMs: [10_000, 60_000, 10 * 60_000],
  /** Groups of one customer, and groups one version went to. */
  groups: 20,
});

function problemOf(
  group: Group | null,
  connection: Connection | null,
  customer: Doc<"customers"> | null,
): Reason | null {
  switch (replyBlocker(group, connection, customer)) {
    case null:
      return null;
    case "GROUP_NOT_ACTIVE":
      return group?.state === "paused"
        ? "LINE_GROUP_PAUSED"
        : "LINE_GROUP_CLOSED";
    case "CONNECTION_NOT_READY":
      return "LINE_CONNECTION_CLOSED";
    case "CUSTOMER_UNAVAILABLE":
      return "LINE_CUSTOMER_CHANGED";
    default:
      return "LINE_GROUP_CLOSED";
  }
}

/**
 * The groups somebody connected with this customer, the last active first,
 * each with why nothing can go there. `problem` is set when none is usable.
 */
export async function customerGroups(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) {
  const [connection, customer] = await Promise.all([
    primaryConnection(ctx),
    ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
  ]);
  if (connection === null)
    return { groups: [], problem: "LINE_NOT_CONNECTED" as const };
  const rows = await ctx.tenantDb
    .byIndex<Group>(
      "customerLineGroups",
      "by_orgId_connectionId_customerId_current_lastActivityAt",
      [
        { field: "connectionId", value: connection._id },
        { field: "customerId", value: customerId },
        { field: "current", value: true },
      ],
    )
    .take(RULES.groups, "desc");
  const groups = rows.map((group) => ({
    groupId: group._id,
    name: group.name,
    problem: problemOf(group, connection, customer),
  }));
  const problem = groups.every((group) => group.problem !== null)
    ? (groups[0]?.problem ?? ("LINE_NO_GROUP" as const))
    : null;
  return { groups, problem };
}

/** What was sent, or tried, for one version. */
export const messagesOf = (
  db: TenantDocumentAccess,
  { sourceId, versionNo }: Source,
) =>
  db
    .byIndex<LineMessage>(
      "customerLineMessages",
      "by_orgId_sourceId_versionNo_lineGroupId",
      [
        { field: "sourceId", value: sourceId },
        { field: "versionNo", value: versionNo },
      ],
    )
    .take(RULES.groups);

/** In the group, on its way, or nobody knows. */
export const mayHaveArrived = ({ state, uncertain }: LineMessage) =>
  state === "SENT" || state === "WAITING" || uncertain;
/** Certain that nothing left, and nothing is leaving now. */
export const mayTakeBack = ({ state, uncertain, leaseId }: LineMessage) =>
  state === "WAITING" && !uncertain && leaseId === undefined;
/** After this a second message could be a double, so it is refused. */
export const sendAgainUntil = ({ state, uncertain, keyMadeAt }: LineMessage) =>
  state === "FAILED" && uncertain
    ? keyMadeAt + LIMITS.retryWindowMs
    : undefined;

/**
 * Puts one message in the queue. `false`: this version is already in the
 * group or on its way, so nothing was done. After a failure it goes again:
 * with the same key and words when LINE may have the first one.
 */
export async function queueMessage(
  ctx: TenantFunctionContext,
  input: Source & {
    readonly groupId: Id<"customerLineGroups">;
    readonly customerId: Id<"customers">;
    readonly text: string;
    readonly permissionCode: string;
    readonly now: number;
    readonly worker: Worker;
  },
): Promise<boolean | "LINE_NOT_SURE"> {
  const { groupId, worker, now, ...fields } = input;
  const { lineGroupId } = await ctx.tenantDb.getX<Group>(
    "customerLineGroups",
    groupId,
  );
  const earlier = await ctx.tenantDb
    .byIndex<LineMessage>(
      "customerLineMessages",
      "by_orgId_sourceId_versionNo_lineGroupId",
      [
        { field: "sourceId", value: input.sourceId },
        { field: "versionNo", value: input.versionNo },
        { field: "lineGroupId", value: lineGroupId },
      ],
    )
    .unique();
  if (earlier?.state === "WAITING" || earlier?.state === "SENT") return false;
  const same = earlier?.uncertain ? earlier : null;
  if (same && now > sendAgainUntil(same)!) return "LINE_NOT_SURE";
  const row = {
    ...fields,
    groupId,
    lineGroupId,
    text: same?.text ?? input.text,
    state: "WAITING" as const,
    queuedAt: now,
    queuedByUserId: ctx.tenant.actor._id,
    // One that may be there already cannot be taken back.
    leavesAt: same ? now : now + MESSAGE_HOLD_MS,
    retryKey: same?.retryKey ?? crypto.randomUUID(),
    keyMadeAt: same?.keyMadeAt ?? now,
    attempts: 0,
    uncertain: same !== null,
  };
  let messageId = earlier?._id;
  if (earlier)
    await ctx.tenantDb.patch("customerLineMessages", earlier._id, {
      ...row,
      reason: undefined,
      finishedAt: undefined,
    });
  else
    messageId = (await ctx.tenantDb.insert(
      "customerLineMessages",
      row,
    )) as Id<"customerLineMessages">;
  const work = { messageId: messageId! };
  const wait = row.leavesAt - now;
  await ctx.scheduler!.runAfter(wait, worker, work);
  // Again on its own, in case the first run stops before it claims.
  await ctx.scheduler!.runAfter(wait + LIMITS.leaseMs, worker, work);
  return true;
}

/** `false`: too late, it left or is leaving. */
export async function takeBackMessage(
  db: TenantDocumentAccess,
  message: LineMessage,
  now: number,
): Promise<boolean> {
  if (!mayTakeBack(message)) return false;
  await db.patch("customerLineMessages", message._id, {
    state: "TAKEN_BACK",
    text: undefined,
    finishedAt: now,
  });
  return true;
}

/** Whether what the message is about still wants it sent. */
type Wanted = (message: LineMessage) => Promise<boolean>;

async function blockerOf(
  ctx: QueryCtx,
  message: LineMessage,
  wanted: Wanted,
): Promise<Reason | null> {
  if (!(await wanted(message))) return "LINE_NOT_NEEDED";
  if (
    !(await actorHoldsAll(ctx.db, message.orgId, message.queuedByUserId, [
      message.permissionCode,
    ]))
  )
    return "LINE_NOT_ALLOWED";
  const group = await ctx.db.get("customerLineGroups", message.groupId);
  const [connection, customer] = await Promise.all([
    group && ctx.db.get("customerLineConnections", group.connectionId),
    ctx.db.get("customers", message.customerId),
  ]);
  return problemOf(group, connection, customer);
}

async function giveUp(
  ctx: MutationCtx,
  message: LineMessage,
  reason: Reason,
  uncertain: boolean,
) {
  await ctx.db.patch("customerLineMessages", message._id, {
    state: "FAILED",
    // A later refusal says nothing about an earlier try that may be there.
    reason: uncertain ? "LINE_NOT_SURE" : reason,
    uncertain,
    ...(uncertain ? {} : { text: undefined }),
    leaseId: undefined,
    leaseExpiresAt: undefined,
    finishedAt: Date.now(),
  });
  return (await ctx.db.get("customerLineMessages", message._id))!;
}

/**
 * Takes the message for one try. `failed` is the row after it was given up,
 * for the owner of the paper. `null`: not its time, or somebody has it.
 */
export async function claimMessage(
  ctx: MutationCtx,
  messageId: Id<"customerLineMessages">,
  wanted: Wanted,
  worker: Worker,
) {
  const message = await ctx.db.get("customerLineMessages", messageId);
  const now = Date.now();
  if (
    message?.state !== "WAITING" ||
    message.text === undefined ||
    now < message.leavesAt ||
    now < (message.leaseExpiresAt ?? 0)
  )
    return null;
  // A lease that nobody finished may have sent it before it stopped.
  const uncertain = message.uncertain || message.leaseId !== undefined;
  const blocker =
    message.attempts > RULES.waitsMs.length ||
    now > message.keyMadeAt + LIMITS.retryWindowMs
      ? "LINE_BUSY"
      : await blockerOf(ctx, message, wanted);
  if (blocker !== null)
    return { failed: await giveUp(ctx, message, blocker, uncertain) };
  const group = (await ctx.db.get("customerLineGroups", message.groupId))!;
  const connection = (await ctx.db.get(
    "customerLineConnections",
    group.connectionId,
  ))!;
  const leaseId = crypto.randomUUID();
  await ctx.db.patch("customerLineMessages", messageId, {
    leaseId,
    leaseExpiresAt: now + LIMITS.leaseMs,
    attempts: message.attempts + 1,
    uncertain,
  });
  await ctx.scheduler.runAfter(LIMITS.leaseMs, worker, { messageId });
  return {
    send: {
      to: group.lineGroupId,
      tokenCiphertext: connection.sealedSender!,
      text: message.text,
      retryKey: message.retryKey,
      leaseId,
    },
  };
}

/** Asked again right before the call to LINE. */
export async function authorizeMessage(
  ctx: QueryCtx,
  work: { messageId: Id<"customerLineMessages">; leaseId: string },
  wanted: Wanted,
): Promise<boolean> {
  const message = await ctx.db.get("customerLineMessages", work.messageId);
  return (
    message?.state === "WAITING" &&
    message.leaseId === work.leaseId &&
    (await blockerOf(ctx, message, wanted)) === null
  );
}

type Sent = Awaited<ReturnType<typeof pushLineGroupMessage>>;
/** `blocked`: the last check said no, so nothing was sent. */
type Tried = Sent | { readonly state: "blocked" };

/** One call to LINE, in an action. */
export async function pushMessage(
  send: { to: string; tokenCiphertext: string; text: string; retryKey: string },
  authorize: () => Promise<boolean>,
): Promise<Tried> {
  const token = await openToken(send.tokenCiphertext);
  if (token === null) return { state: "failed", unauthorized: true };
  if (!(await authorize())) return { state: "blocked" };
  return pushLineGroupMessage(token, send);
}

const openToken = (sealed: string) =>
  decryptLineCredential(
    sealed,
    "access-token",
    process.env.LINE_SECRETS_KEY,
  ).catch(() => null);

/** Writes down how a try ended. Returns the row when it was given up. */
export async function finishMessage(
  ctx: MutationCtx,
  work: { messageId: Id<"customerLineMessages">; leaseId: string },
  tried: Tried,
  wanted: Wanted,
  worker: Worker,
): Promise<LineMessage | null> {
  const message = await ctx.db.get("customerLineMessages", work.messageId);
  if (message?.state !== "WAITING" || message.leaseId !== work.leaseId)
    return null;
  const now = Date.now();
  if (tried.state === "accepted") {
    await ctx.db.patch("customerLineMessages", message._id, {
      state: "SENT",
      text: undefined,
      uncertain: false,
      leaseId: undefined,
      leaseExpiresAt: undefined,
      finishedAt: now,
      ...(tried.acceptedRequestId
        ? { acceptedRequestId: tried.acceptedRequestId }
        : {}),
    });
    return null;
  }
  const uncertain = message.uncertain || tried.state === "unknown";
  const reason =
    tried.state === "failed"
      ? tried.unauthorized
        ? "LINE_CONNECTION_CLOSED"
        : "LINE_REFUSED"
      : tried.state === "rate_limited" && tried.monthlyLimit
        ? "LINE_LIMIT_REACHED"
        : tried.state === "blocked"
          ? await blockerOf(ctx, message, wanted)
          : null;
  if (reason !== null) return await giveUp(ctx, message, reason, uncertain);
  const wait = RULES.waitsMs[message.attempts - 1];
  if (wait === undefined)
    return await giveUp(ctx, message, "LINE_BUSY", uncertain);
  await ctx.db.patch("customerLineMessages", message._id, {
    leavesAt: now + wait,
    uncertain,
    leaseId: undefined,
    leaseExpiresAt: undefined,
  });
  await ctx.scheduler.runAfter(wait, worker, { messageId: message._id });
  return null;
}

/** Where a message to this group goes. Never for a public answer. */
export async function messageTarget(
  ctx: TenantFunctionContext,
  groupId: Id<"customerLineGroups">,
) {
  const group = await ctx.tenantDb.getX<Group>("customerLineGroups", groupId);
  const { sealedSender } = await ctx.tenantDb.getX<Connection>(
    "customerLineConnections",
    group.connectionId,
  );
  return sealedSender === undefined
    ? null
    : { to: group.lineGroupId, tokenCiphertext: sealedSender };
}

/** LINE's count of the month for one more message; null when not known. */
export async function messageRoom(target: {
  to: string;
  tokenCiphertext: string;
}) {
  const token = await openToken(target.tokenCiphertext);
  return token === null ? null : await lineGroupRoom(token, target.to);
}
