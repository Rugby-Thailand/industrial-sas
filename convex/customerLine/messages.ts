/**
 * Messages that go out to a customer's chat in LINE: a quotation, or what
 * staff write (`answers.ts`). This file knows how one goes out, once, and
 * nothing of what it says: whoever owns it gives the words, the right of its
 * sender, and whether it is still wanted when it is about to leave.
 *
 * Once means: one row for each push, one retry key while an attempt may have
 * reached LINE, and one lease at a time.
 */
import type { FunctionReference } from "convex/server";
import type { Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { CUSTOMER_LINE_PERMISSION } from "../lib/permissions";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { chatDb, waitsSince, withLast } from "./chatRows";
import { primaryConnection } from "./connection";
import {
  actorHoldsAll,
  CAPABILITY_GRANTS,
  LIMITS,
  sendProblem,
  type Chat,
  type Connection,
  type Message,
} from "./policy";
import type { messageReason } from "./schema";
import { openToken } from "./transportCrypto";
import {
  lineChatRoom,
  pushLineMessage,
  type LineMessagePart,
} from "./transportProvider";
import type { triedPush } from "./validators";

/** What the queue knows of a message. Nothing that came in has it. */
type Sending = Required<
  Pick<
    Message,
    | "state"
    | "permissionCode"
    | "queuedAt"
    | "queuedByUserId"
    | "leavesAt"
    | "retryKey"
    | "keyMadeAt"
    | "attempts"
    | "uncertain"
  >
>;
export type LineMessage = Message & Sending;
type Reason = Infer<typeof messageReason>;
type Source = Required<Pick<Message, "sourceId" | "versionNo">>;
type Worker = FunctionReference<
  "action",
  "internal",
  { messageId: Id<"customerLineMessages"> },
  null
>;

const isSending = (message: Message | null): message is LineMessage =>
  message?.state !== undefined;
const isPaper = ({ sourceId }: Message) => sourceId !== undefined;

/** Time to take a quotation back. It does not leave before this is over. */
export const MESSAGE_HOLD_MS = 5_000;
const RULES = Object.freeze({
  /** Between tries, when LINE was busy or did not answer. */
  waitsMs: [10_000, 60_000, 10 * 60_000],
  /** Chats of one customer, and chats one version went to. */
  chats: 20,
  /** Messages read after one that failed. */
  later: 100,
});

/** What a chat is called: by staff, by LINE for a person, or by its customer. */
export const chatName = (
  chat: Pick<Chat, "name" | "lineName">,
  customer: Pick<Doc<"customers">, "name"> | null,
) => chat.name ?? chat.lineName ?? customer?.name;

/**
 * The chats somebody linked with this customer, the last active first, each
 * with why nothing can go there. `problem` is set when none is usable.
 */
export async function customerChats(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) {
  const [connection, customer] = await Promise.all([
    primaryConnection(ctx),
    ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
  ]);
  if (connection === null)
    return { chats: [], problem: "LINE_NOT_CONNECTED" as const };
  const rows = await ctx.tenantDb
    .byIndex<Chat>(
      "customerLineChats",
      "by_orgId_connectionId_customerId_lastAt",
      [
        { field: "connectionId", value: connection._id },
        { field: "customerId", value: customerId },
      ],
    )
    .take(RULES.chats, "desc");
  const chats = rows.map((chat) => ({
    chatId: chat._id,
    kind: chat.kind,
    name: chatName(chat, customer),
    problem: sendProblem(chat, connection, customer, customerId),
  }));
  const problem = chats.every((chat) => chat.problem !== null)
    ? (chats[0]?.problem ?? ("LINE_NO_CHAT" as const))
    : null;
  return { chats, problem };
}

/** What was sent, or tried, for one version of a paper. */
export const messagesOf = async (
  db: TenantDocumentAccess,
  { sourceId, versionNo }: Source,
): Promise<LineMessage[]> =>
  (
    await db
      .byIndex<Message>(
        "customerLineMessages",
        "by_orgId_sourceId_versionNo_chatId",
        [
          { field: "sourceId", value: sourceId },
          { field: "versionNo", value: versionNo },
        ],
      )
      .take(RULES.chats)
  ).filter(isSending);

/** In the chat, on its way, or nobody knows. */
export const mayHaveArrived = ({
  state,
  uncertain,
}: Pick<Message, "state" | "uncertain">) =>
  state === "SENT" || state === "WAITING" || uncertain === true;
/** Certain that nothing left, and nothing is leaving now. */
export const mayTakeBack = ({ state, uncertain, leaseId }: LineMessage) =>
  state === "WAITING" && !uncertain && leaseId === undefined;
/** After this a second message could be a double, so it is refused. */
export const sendAgainUntil = ({
  state,
  uncertain,
  keyMadeAt,
}: Pick<Message, "state" | "uncertain" | "keyMadeAt">) =>
  state === "FAILED" && uncertain && keyMadeAt !== undefined
    ? keyMadeAt + LIMITS.retryWindowMs
    : undefined;

/**
 * The fields of a message that starts on its way. After a try that LINE may
 * have, it goes with the same key, and cannot be taken back.
 */
export function startSending(
  earlier: LineMessage | null,
  input: {
    readonly actorId: Id<"users">;
    readonly permissionCode: string;
    readonly now: number;
    readonly holdMs: number;
  },
) {
  const { now, permissionCode, actorId } = input;
  const same = earlier?.uncertain ? earlier : null;
  return {
    state: "WAITING" as const,
    reason: undefined,
    finishedAt: undefined,
    permissionCode,
    queuedAt: now,
    queuedByUserId: actorId,
    leavesAt: same ? now : now + input.holdMs,
    retryKey: same?.retryKey ?? crypto.randomUUID(),
    keyMadeAt: same?.keyMadeAt ?? now,
    attempts: 0,
    uncertain: same !== null,
  };
}

export async function startWorker(
  ctx: Pick<TenantFunctionContext, "scheduler">,
  worker: Worker,
  messageId: Id<"customerLineMessages">,
  waitMs: number,
) {
  await ctx.scheduler!.runAfter(waitMs, worker, { messageId });
  // Again on its own, in case the first run stops before it claims.
  await ctx.scheduler!.runAfter(waitMs + LIMITS.leaseMs, worker, { messageId });
}

/**
 * Puts a paper in the queue. `false`: this version is already in the chat or
 * on its way, so nothing was done. After a failure it goes again: with the
 * same key and words when LINE may have the first one.
 */
export async function queuePaper(
  ctx: TenantFunctionContext,
  input: Source & {
    readonly paperNumber: string;
    readonly chatId: Id<"customerLineChats">;
    readonly customerId: Id<"customers">;
    readonly text: string;
    readonly permissionCode: string;
    readonly now: number;
    readonly worker: Worker;
  },
): Promise<boolean | "LINE_NOT_SURE"> {
  const { worker, now, permissionCode, ...fields } = input;
  const { connectionId } = await ctx.tenantDb.getX<Chat>(
    "customerLineChats",
    input.chatId,
  );
  const found = await ctx.tenantDb
    .byIndex<Message>(
      "customerLineMessages",
      "by_orgId_sourceId_versionNo_chatId",
      [
        { field: "sourceId", value: input.sourceId },
        { field: "versionNo", value: input.versionNo },
        { field: "chatId", value: input.chatId },
      ],
    )
    .unique();
  const earlier = isSending(found) ? found : null;
  if (earlier?.state === "WAITING" || earlier?.state === "SENT") return false;
  if (earlier?.uncertain && now > sendAgainUntil(earlier)!)
    return "LINE_NOT_SURE";
  const sending = startSending(earlier, {
    actorId: ctx.tenant.actor._id,
    permissionCode,
    now,
    holdMs: MESSAGE_HOLD_MS,
  });
  const row = {
    ...fields,
    ...sending,
    connectionId,
    from: "STAFF" as const,
    kind: "PAPER" as const,
    at: now,
    text: (earlier?.uncertain ? earlier.text : undefined) ?? input.text,
  };
  let messageId = earlier?._id;
  if (earlier)
    await ctx.tenantDb.patch("customerLineMessages", earlier._id, row);
  else {
    const { reason: _reason, finishedAt: _finishedAt, ...first } = row;
    messageId = (await ctx.tenantDb.insert(
      "customerLineMessages",
      first,
    )) as Id<"customerLineMessages">;
  }
  await startWorker(ctx, worker, messageId!, sending.leavesAt - now);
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

/** An answer needs all that its button needed. */
const grantsOf = ({ permissionCode }: LineMessage) =>
  permissionCode === CUSTOMER_LINE_PERMISSION.send
    ? CAPABILITY_GRANTS.send
    : [permissionCode];

async function blockerOf(
  ctx: QueryCtx,
  message: LineMessage,
  wanted: Wanted,
): Promise<Reason | null> {
  if (!(await wanted(message))) return "LINE_NOT_NEEDED";
  if (
    !(await actorHoldsAll(
      ctx.db,
      message.orgId,
      message.queuedByUserId,
      grantsOf(message),
      message.warehouseId,
    ))
  )
    return "LINE_NOT_ALLOWED";
  const chat = await ctx.db.get("customerLineChats", message.chatId);
  const customerId = message.customerId ?? chat?.customerId;
  const [connection, customer] = await Promise.all([
    chat && ctx.db.get("customerLineConnections", chat.connectionId),
    customerId === undefined ? null : ctx.db.get("customers", customerId),
  ]);
  return sendProblem(chat, connection, customer, message.customerId);
}

/**
 * An answer did not arrive, so the customer waits as before. When somebody
 * answered after it, that answer counts, or has to if it arrives.
 */
async function waitsAgain(ctx: MutationCtx, message: LineMessage) {
  const since = message.waitedSince;
  if (since === undefined) return;
  const db = chatDb(ctx, message.orgId);
  const later = (
    await db
      .byIndex<Message>(
        "customerLineMessages",
        "by_orgId_chatId_at",
        [{ field: "chatId", value: message.chatId }],
        { field: "at", lower: { value: message.at, inclusive: true } },
      )
      .take(RULES.later, "desc")
  ).filter(
    (row) => row._id !== message._id && row.from === "STAFF" && !isPaper(row),
  );
  await db.patch("customerLineMessages", message._id, {
    waitedSince: undefined,
  });
  if (later.some(({ state }) => state === "SENT")) return;
  const next = later.find(({ state }) => state === "WAITING");
  if (next !== undefined) {
    await db.patch("customerLineMessages", next._id, {
      waitedSince: Math.min(next.waitedSince ?? since, since),
    });
    return;
  }
  const chat = await db.get<Chat>("customerLineChats", message.chatId);
  if (chat !== null && chat.state !== "NOT_CUSTOMER")
    await db.patch("customerLineChats", chat._id, waitsSince(chat, since));
}

async function giveUp(
  ctx: MutationCtx,
  message: LineMessage,
  reason: Reason,
  uncertain: boolean,
): Promise<LineMessage> {
  await ctx.db.patch("customerLineMessages", message._id, {
    state: "FAILED",
    // A later refusal says nothing about an earlier try that may be there.
    reason: uncertain ? "LINE_NOT_SURE" : reason,
    uncertain,
    // The words of a paper are made again from the paper.
    ...(uncertain || !isPaper(message) ? {} : { text: undefined }),
    leaseId: undefined,
    leaseExpiresAt: undefined,
    finishedAt: Date.now(),
  });
  await waitsAgain(ctx, message);
  return (await ctx.db.get("customerLineMessages", message._id)) as LineMessage;
}

/** It can leave now: it waits, its time has come, and nobody has it. */
const isDue = (message: Message | null, now: number): message is LineMessage =>
  isSending(message) &&
  message.state === "WAITING" &&
  now >= message.leavesAt &&
  now >= (message.leaseExpiresAt ?? 0);

/**
 * Not now: it leaves at that time. What an earlier try left behind stays as it
 * is, so one that LINE may have goes with the same key, or not at all once
 * LINE forgot that key.
 */
export async function putOffMessage(
  ctx: MutationCtx,
  messageId: Id<"customerLineMessages">,
  leavesAt: number,
  worker: Worker,
) {
  const message = await ctx.db.get("customerLineMessages", messageId);
  const now = Date.now();
  if (!isDue(message, now)) return;
  await ctx.db.patch("customerLineMessages", messageId, { leavesAt });
  await startWorker(ctx, worker, messageId, leavesAt - now);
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
  if (!isDue(message, now)) return null;
  // A lease that nobody finished may have sent it before it stopped.
  const uncertain = message.uncertain || message.leaseId !== undefined;
  const blocker =
    message.attempts > RULES.waitsMs.length ||
    now > message.keyMadeAt + LIMITS.retryWindowMs
      ? "LINE_BUSY"
      : await blockerOf(ctx, message, wanted);
  if (blocker !== null)
    return { failed: await giveUp(ctx, message, blocker, uncertain) };
  const chat = (await ctx.db.get("customerLineChats", message.chatId))!;
  const connection = (await ctx.db.get(
    "customerLineConnections",
    chat.connectionId,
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
    message,
    send: {
      to: chat.lineId,
      tokenCiphertext: connection.sealedSender!,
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
    isSending(message) &&
    message.state === "WAITING" &&
    message.leaseId === work.leaseId &&
    (await blockerOf(ctx, message, wanted)) === null
  );
}

type Tried = Infer<typeof triedPush>;

/** One call to LINE, in an action. */
export async function pushMessage(
  send: { to: string; tokenCiphertext: string; retryKey: string },
  messages: readonly LineMessagePart[],
  authorize: () => Promise<boolean>,
): Promise<Tried> {
  const { tokenCiphertext, ...to } = send;
  const token = await openToken(tokenCiphertext);
  if (token === null) return { state: "failed", unauthorized: true };
  if (!(await authorize())) return { state: "blocked" };
  return pushLineMessage(token, { ...to, messages });
}

/** It is in the chat since then, and nobody tries again. */
async function isThere(
  ctx: MutationCtx,
  message: LineMessage,
  finishedAt: number,
  acceptedRequestId?: string,
) {
  await ctx.db.patch("customerLineMessages", message._id, {
    state: "SENT",
    reason: undefined,
    ...(isPaper(message) ? { text: undefined } : {}),
    waitedSince: undefined,
    uncertain: false,
    leaseId: undefined,
    leaseExpiresAt: undefined,
    finishedAt,
    ...(acceptedRequestId ? { acceptedRequestId } : {}),
  });
  // An answer is in the list from the start. The others could be taken back.
  const chat = await ctx.db.get("customerLineChats", message.chatId);
  // Somebody said meanwhile that it is no customer's: no list has it any more.
  if (chat === null || chat.state === "NOT_CUSTOMER") return;
  if (isPaper(message) || message.from === "APP")
    await ctx.db.patch(
      "customerLineChats",
      chat._id,
      withLast(
        chat,
        isPaper(message) ? { ...message, text: undefined } : message,
      ),
    );
}

/** The customer used what is in it, so it arrived, whatever LINE answered. */
export async function provedThere(ctx: MutationCtx, message: Message) {
  if (isSending(message) && message.state !== "SENT")
    await isThere(ctx, message, message.at);
}

/** Writes down how a try ended. Returns the row when it was given up. */
export async function finishMessage(
  ctx: MutationCtx,
  work: { messageId: Id<"customerLineMessages">; leaseId: string },
  tried: Tried,
  wanted: Wanted,
  worker: Worker,
): Promise<LineMessage | null> {
  const message = await ctx.db.get("customerLineMessages", work.messageId);
  if (
    !isSending(message) ||
    message.state !== "WAITING" ||
    message.leaseId !== work.leaseId
  )
    return null;
  const now = Date.now();
  if (tried.state === "accepted") {
    await isThere(ctx, message, now, tried.acceptedRequestId);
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
  await startWorker(ctx, worker, message._id, wait);
  return null;
}

/** Where a message to this chat goes. Never for a public answer. */
export async function messageTarget(
  ctx: TenantFunctionContext,
  chatId: Id<"customerLineChats">,
) {
  const chat = await ctx.tenantDb.getX<Chat>("customerLineChats", chatId);
  const { sealedSender } = await ctx.tenantDb.getX<Connection>(
    "customerLineConnections",
    chat.connectionId,
  );
  return sealedSender === undefined
    ? null
    : { to: chat.lineId, tokenCiphertext: sealedSender };
}

export interface MessageRoom {
  /** `NOT_KNOWN`: LINE did not say. Sending still answers for itself. */
  readonly room: "ENOUGH" | "NOT_ENOUGH" | "NOT_KNOWN";
  /** Messages left this month, and how many this one counts for. */
  readonly left?: number;
  readonly needs?: number;
}

/** Whether LINE's monthly limit leaves room for one more message. */
export async function messageRoom(
  target: { to: string; tokenCiphertext: string } | null,
): Promise<MessageRoom> {
  const token = target && (await openToken(target.tokenCiphertext));
  const found = token ? await lineChatRoom(token, target!.to) : null;
  if (found === null) return { room: "NOT_KNOWN" };
  const { left, needs } = found;
  return {
    room: left === null || left >= needs ? "ENOUGH" : "NOT_ENOUGH",
    needs,
    ...(left === null ? {} : { left }),
  };
}
