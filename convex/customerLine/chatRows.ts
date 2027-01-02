/**
 * Rules of the rows of a chat that several files need: what the list shows of
 * a message, since when the customer waits, and how a message is deleted.
 */
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { mintRequestId } from "../lib/requestId";
import {
  createTenantDocumentAccess,
  type TenantDocumentAccess,
} from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { deleteTicketPhoto, r2Configured } from "../lib/ticketPhotoStorage";
import { previewOf } from "../model/customerLine/chats";
import type { Chat, ChatFields, Message } from "./policy";

/** The rows of one organization, for a function that has no user. */
export function chatDb(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
): TenantDocumentAccess {
  const requestId = mintRequestId();
  return createTenantDocumentAccess(
    { orgId, requestId },
    createMutationTenantStorage(ctx, requestId),
  );
}

type Words = Pick<Message, "text" | "place" | "files">;
type Shown = Pick<
  Message,
  | "_id"
  | "at"
  | "from"
  | "kind"
  | "paperNumber"
  | "deletedAt"
  | "personId"
  | "queuedByUserId"
> & {
  /** Undefined as well as missing: the words are being taken away. */
  readonly [Field in keyof Words]?: Words[Field] | undefined;
};

/**
 * What the chat keeps of a message for the list. An older one that comes late
 * changes nothing there, and the one that is shown follows its own changes.
 */
export function withLast(chat: Chat, message: Shown): ChatFields {
  const shown =
    chat.last === undefined ||
    message.at >= chat.last.at ||
    chat.last.messageId === message._id;
  const text = previewOf(
    message.text ??
      message.place?.title ??
      message.place?.address ??
      message.files?.[0]?.name ??
      message.paperNumber,
  );
  return {
    lastAt: Math.max(chat.lastAt ?? 0, message.at),
    ...(message.from === "CUSTOMER"
      ? { lastInAt: Math.max(chat.lastInAt ?? 0, message.at) }
      : {}),
    ...(shown
      ? {
          last: {
            messageId: message._id,
            at: message.at,
            from: message.from,
            kind: message.kind,
            ...(text === undefined ? {} : { text }),
            ...(message.deletedAt === undefined ? {} : { deleted: true }),
            ...(message.personId === undefined
              ? {}
              : { personId: message.personId }),
            ...(message.queuedByUserId === undefined
              ? {}
              : { userId: message.queuedByUserId }),
          },
        }
      : {}),
  };
}

/** Nobody waits any more. */
export const NOBODY_WAITS = Object.freeze({
  waitingSince: undefined,
  reminded: undefined,
  putOffSince: undefined,
});

/** Since when the customer waits, also when somebody put the chat off. */
export const waitedSince = ({ waitingSince, putOffSince }: Chat) =>
  waitingSince ?? putOffSince;

/**
 * The customer waits since then, or since longer. A chat is in "Needs you" or
 * it comes back at a time, never both.
 */
export const waitsSince = (chat: Chat, at: number) => ({
  waitingSince: Math.min(waitedSince(chat) ?? at, at),
  putOffSince: undefined,
  remindAt: undefined,
});

const WAITING_READ = 100;
/**
 * The first message from then on that the customer wrote and that is still
 * there, by its time. When there is more than this reads, it says "then", so
 * that nobody is forgotten.
 */
export async function firstFromCustomer(
  db: TenantDocumentAccess,
  chatId: Id<"customerLineChats">,
  since: number,
): Promise<number | undefined> {
  const rows = await db
    .byIndex<Message>(
      "customerLineMessages",
      "by_orgId_chatId_at",
      [{ field: "chatId", value: chatId }],
      { field: "at", lower: { value: since, inclusive: true } },
    )
    .take(WAITING_READ);
  const found = rows.find(
    (row) => row.from === "CUSTOMER" && row.deletedAt === undefined,
  );
  return found?.at ?? (rows.length === WAITING_READ ? since : undefined);
}

/** Delete one object, where files are kept at all. */
export async function dropObject(ctx: MutationCtx, key: string) {
  if (r2Configured()) await deleteTicketPhoto(ctx, key);
}

/**
 * Delete the files of a message. One that is being fetched right now may be
 * written after this, so it is deleted once more when that has to be over.
 */
export async function dropFiles(
  ctx: MutationCtx,
  files: Message["files"],
  now: number,
) {
  for (const { key, previewKey, state, busyUntil = 0 } of files ?? []) {
    if (previewKey !== undefined) await dropObject(ctx, previewKey);
    if (key === undefined) continue;
    await dropObject(ctx, key);
    if (state === "LOADING" && busyUntil > now)
      await ctx.scheduler.runAt(
        busyUntil,
        internal.customerLine.incoming.dropLate,
        { key },
      );
  }
}

const ROUTES_PER_MESSAGE = 200;
/** Delete a message with its files and every code that opens one of them. */
export async function deleteMessage(
  ctx: MutationCtx,
  db: TenantDocumentAccess,
  message: Message,
  now: number,
) {
  await dropFiles(ctx, message.files, now);
  if (message.from !== "CUSTOMER" && message.files?.length) {
    const routes = await ctx.db
      .query("customerLineFileRoutes")
      .withIndex("by_messageId", (q) => q.eq("messageId", message._id))
      .take(ROUTES_PER_MESSAGE);
    for (const route of routes)
      await ctx.db.delete("customerLineFileRoutes", route._id);
  }
  await db.delete("customerLineMessages", message._id);
}
