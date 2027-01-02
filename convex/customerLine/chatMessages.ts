/** What was said in a chat, and what staff answer. */
import { v, type Infer } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import { consumeActionQuota } from "../lib/actionQuota";
import { CUSTOMER_LINE_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  CHAT_LIMITS,
  cleanName,
  isAnswerFile,
  isPreviewFile,
  isShown,
  needsPreview,
  PHOTO_TYPES,
  wellFormed,
} from "../model/customerLine/chats";
import { sendAnswer, startAnswer } from "./answers";
import {
  firstFromCustomer,
  NOBODY_WAITS,
  waitedSince,
  withLast,
} from "./chatRows";
import {
  chatToAnswer,
  firstUnseen,
  isReminder,
  messagesAfter,
  once,
  primaryChat,
  readersOf,
  scheduleReminder,
} from "./chats";
import { holds, refused } from "./connection";
import { mayHaveArrived, sendAgainUntil, type LineMessage } from "./messages";
import {
  CAPABILITY_GRANTS,
  LIMITS,
  sendProblem,
  type Chat,
  type Connection,
  type Message,
} from "./policy";
import { isRetryKey } from "./transportInput";
import { messageView, mutationResult, pageOf } from "./validators";
import type { Doc } from "../_generated/dataModel";

const readGate = {
  permissionCode: CUSTOMER_LINE_PERMISSION.read,
} as const;
const ownChat = {
  table: "customerLineChats",
  id: ({ chatId }: { chatId: string }) => chatId,
} as const;
const sendGate = {
  permissionCode: CUSTOMER_LINE_PERMISSION.send,
  target: ownChat,
} as const;
const HOUR = 60 * 60 * 1000;
/** A file that no answer took is removed after this. */
const UPLOAD_MS = 24 * HOUR;
const UPLOADS = {
  key: "customerLine.upload",
  limit: 300,
  windowMs: 24 * HOUR,
};

/**
 * What the thread says of deliveries, each of them and each warehouse read
 * once. The words of a note, and what the customer pressed, are for everybody
 * who reads the chat: the customer knows them too. Where its page is, and what
 * one of us said of it, is only for who may open that page, and only while the
 * chat is of the customer it went to.
 */
function deliveryReader(
  ctx: TenantFunctionContext,
  chat: Chat,
  rows: ReturnType<typeof readersOf>,
) {
  const mayOpen = once(
    async (warehouseId: Id<"warehouses">) =>
      (await holds(ctx, [CODE.buildings.read])) &&
      (await canAccessWarehouse(ctx, warehouseId)),
  );
  const sendingOf = once((id: Id<"stockDispatches">) =>
    ctx.tenantDb.get<Doc<"stockDispatches">>("stockDispatches", id),
  );
  return async (
    message: Message,
  ): Promise<Infer<typeof messageView>["delivery"]> => {
    const { dispatchId, warehouseId, customerId, delivery, answered } = message;
    if (!dispatchId || !delivery) return undefined;
    const opens =
      warehouseId !== undefined &&
      customerId === chat.customerId &&
      (await mayOpen(warehouseId));
    if (message.kind === "NOTE")
      return {
        ...delivery,
        ...(opens ? { page: { dispatchId, warehouseId } } : {}),
      };
    const sending = opens || answered ? await sendingOf(dispatchId) : null;
    /** What was said of it, as long as nobody took that or the truck back. */
    const arrival =
      sending?.undoneAt === undefined ? sending?.arrival : undefined;
    return {
      ...delivery,
      ...(message.state === "WAITING" ? { leavesAt: message.leavesAt! } : {}),
      ...(answered
        ? {
            answered: {
              at: answered.at,
              by: answered.personId
                ? await rows.person(answered.personId)
                : null,
              counts: arrival?.byCustomer === true,
            },
          }
        : {}),
      ...(opens && arrival?.byUserId
        ? {
            said: {
              at: arrival.at,
              by: await rows.member(arrival.byUserId),
              all: sending!.pallets.every(({ short }) => short === undefined),
            },
          }
        : {}),
    };
  };
}

async function projectMessage(
  ctx: TenantFunctionContext,
  message: Message,
  rows: ReturnType<typeof readersOf>,
  deliveryOf: ReturnType<typeof deliveryReader>,
): Promise<Infer<typeof messageView>> {
  const { personId, queuedByUserId, clientId } = message;
  const byStaff = message.from === "STAFF";
  const mine = byStaff && queuedByUserId === ctx.tenant.actor._id;
  const again = byStaff ? sendAgainUntil(message) : undefined;
  const delivery = await deliveryOf(message);
  const defined = <
    Key extends "text" | "place" | "editedAt" | "state" | "reason",
  >(
    ...keys: readonly Key[]
  ) =>
    Object.fromEntries(
      keys.flatMap((key) =>
        message[key] === undefined ? [] : [[key, message[key]]],
      ),
    ) as { [K in Key]?: NonNullable<Message[K]> };
  return {
    _id: message._id,
    at: message.at,
    from: message.from,
    kind: message.kind,
    by:
      personId !== undefined
        ? await rows.person(personId)
        : byStaff && queuedByUserId !== undefined
          ? await rows.member(queuedByUserId)
          : null,
    ...(personId === undefined ? {} : { personId }),
    mine,
    ...(mine && clientId !== undefined ? { clientId } : {}),
    files: (message.files ?? []).map(({ state, name, type, size }) => ({
      state,
      ...(name === undefined ? {} : { name }),
      ...(type === undefined ? {} : { type }),
      ...(size === undefined ? {} : { size }),
    })),
    deleted: message.deletedAt !== undefined,
    ...(message.keep === undefined ? {} : { savedAsProblem: true as const }),
    ...defined("place", "editedAt", "state", "reason"),
    // The words of a paper have its price, which not every reader may see.
    ...(message.sourceId === undefined
      ? defined("text")
      : {
          paper: {
            quotationId: message.sourceId,
            ...(message.paperNumber === undefined
              ? {}
              : { number: message.paperNumber }),
            versionNo: message.versionNo!,
          },
        }),
    ...(delivery ? { delivery } : {}),
    ...(again === undefined ? {} : { sendAgainUntil: again }),
  };
}

/** The newest first. A quotation that was taken back never was in the chat. */
export const list = queryWithOrg({
  ...readGate,
  target: { table: "customerLineMessages" },
  args: { chatId: v.string(), cursor: v.optional(v.string()) },
  returns: pageOf(messageView),
  handler: async (ctx, { chatId, cursor }) => {
    const empty = { page: [], continueCursor: null };
    if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return empty;
    const found = await primaryChat(ctx, chatId);
    if (found === null || found.chat.state === "NOT_CUSTOMER") return empty;
    const read = await ctx.tenantDb
      .byIndex<Message>("customerLineMessages", "by_orgId_chatId_at", [
        { field: "chatId", value: found.chat._id },
      ])
      .page({ limit: LIMITS.page, cursor, order: "desc" });
    const rows = readersOf(ctx);
    const deliveryOf = deliveryReader(ctx, found.chat, rows);
    return {
      page: await Promise.all(
        read.page
          .filter(({ state }) => state !== "TAKEN_BACK")
          .map((message) => projectMessage(ctx, message, rows, deliveryOf)),
      ),
      continueCursor: read.isDone ? null : read.continueCursor,
    };
  },
});

/**
 * Addresses for the files of messages on the screen, good for an hour or more.
 * A mutation, so that none is served from a cache after its time.
 */
export const files = mutationWithOrg({
  ...readGate,
  target: ownChat,
  args: {
    chatId: v.string(),
    messageIds: v.array(v.id("customerLineMessages")),
  },
  returns: v.array(
    v.object({
      messageId: v.id("customerLineMessages"),
      /** Which of its files. */
      place: v.number(),
      url: v.string(),
      /** Epoch ms after which `url` stops working. */
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, { chatId, messageIds }) => {
    if (messageIds.length > LIMITS.page)
      throw new Error("Too many files requested");
    if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return [];
    const found = await primaryChat(ctx, chatId);
    if (found === null || found.chat.state === "NOT_CUSTOMER") return [];
    const signed = await Promise.all(
      [...new Set(messageIds)].map(async (messageId) => {
        const message = await ctx.tenantDb.get<Message>(
          "customerLineMessages",
          messageId,
        );
        if (message?.chatId !== found.chat._id) return [];
        return await Promise.all(
          (message.files ?? []).map(
            async ({ state, key, type, name }, place) =>
              state === "READY" && key !== undefined
                ? {
                    messageId,
                    place,
                    ...(await ctx.chatFiles!.signView(
                      key,
                      isShown(type) ? undefined : (name ?? "file"),
                    )),
                  }
                : null,
          ),
        );
      }),
    );
    return signed.flat().filter((link) => link !== null);
  },
});

type Upload = Doc<"customerLineUploads">;
const uploadPart = { contentType: v.string(), size: v.number() };

/**
 * Start one file for an answer: a PUT of exactly these bytes, then
 * `finishFile`, and `send` with its ID. A photo over 1 MB needs a smaller copy
 * (`preview`) for the chat in LINE: `PREVIEW_NEEDED` without one.
 */
export const startFile = mutationWithOrg({
  ...sendGate,
  args: {
    chatId: v.string(),
    name: v.string(),
    ...uploadPart,
    preview: v.optional(v.object(uploadPart)),
  },
  returns: v.union(
    v.object({
      fileId: v.id("customerLineUploads"),
      /** PUT with the same Content-Type; storage refuses any other. */
      uploadUrl: v.string(),
      previewUrl: v.optional(v.string()),
    }),
    /** `TOO_OFTEN` says from when it goes again. */
    v.object({ code: v.string(), retryAt: v.optional(v.number()) }),
  ),
  handler: async (ctx, { chatId, name, contentType, size, preview }) => {
    const found = await chatToAnswer(ctx, chatId);
    if ("code" in found) return found;
    const problem = await answerProblem(ctx, found);
    if (problem !== null) return refused(problem);
    if (!isAnswerFile(contentType, size)) return refused("INVALID_FILE");
    if (preview && !isPreviewFile(preview.contentType, preview.size))
      return refused("INVALID_FILE");
    if (needsPreview(contentType, size) && !preview)
      return refused("PREVIEW_NEEDED");
    const now = Date.now();
    const quota = await consumeActionQuota(
      ctx.tenantDb,
      ctx.tenant.actor._id,
      UPLOADS,
      now,
    );
    if (!quota.allowed)
      return { code: "TOO_OFTEN", retryAt: now + quota.retryAfterMs };
    const storage = ctx.chatFiles!;
    const key = storage.newKey();
    const copy = PHOTO_TYPES.includes(contentType) ? preview : undefined;
    const previewKey = copy && storage.newKey();
    const [uploadUrl, previewUrl] = await Promise.all([
      storage.signUpload(key, contentType, size),
      copy && storage.signUpload(previewKey!, copy.contentType, copy.size),
    ]);
    const fileId = (await ctx.tenantDb.insert("customerLineUploads", {
      chatId: found.chat._id,
      key,
      ...(previewKey === undefined ? {} : { previewKey }),
      name: cleanName(name, CHAT_LIMITS.fileName) ?? "file",
      type: contentType,
      size,
      state: "PENDING" as const,
      expiresAt: now + UPLOAD_MS,
      createdByUserId: ctx.tenant.actor._id,
    })) as Id<"customerLineUploads">;
    return {
      fileId,
      uploadUrl,
      ...(previewUrl === undefined ? {} : { previewUrl }),
    };
  },
});

/** One's own upload for this chat, as long as it is there. */
async function ownUpload(
  ctx: TenantFunctionContext,
  chat: Chat,
  fileId: string,
  now: number,
): Promise<Upload | null> {
  const upload = await ctx.tenantDb.get<Upload>("customerLineUploads", fileId);
  return upload?.chatId === chat._id &&
    upload.createdByUserId === ctx.tenant.actor._id &&
    upload.expiresAt > now
    ? upload
    : null;
}

/** Call after every PUT succeeded. */
export const finishFile = mutationWithOrg({
  ...sendGate,
  args: { chatId: v.string(), fileId: v.id("customerLineUploads") },
  returns: mutationResult,
  handler: async (ctx, { chatId, fileId }) => {
    const found = await chatToAnswer(ctx, chatId);
    if ("code" in found) return found;
    const upload = await ownUpload(ctx, found.chat, fileId, Date.now());
    if (upload === null) return refused("UPLOAD_EXPIRED");
    await ctx.tenantDb.patch("customerLineUploads", upload._id, {
      state: "READY",
    });
    return null;
  },
});

/** Why the chat cannot be answered now, or null. */
const answerProblem = async (
  ctx: TenantFunctionContext,
  { chat, connection }: { chat: Chat; connection: Connection },
) =>
  sendProblem(
    chat,
    connection,
    chat.customerId === undefined
      ? null
      : await ctx.tenantDb.get<Doc<"customers">>("customers", chat.customerId),
  );

/** A time to come back to what was answered. One to answer then is over. */
const followUpOf = ({ remindAt, putOffSince }: Chat) =>
  putOffSince === undefined ? remindAt : undefined;

/** A colleague's answer that is, or may be, in the chat. */
const isAnswerOfOther = (message: Message, me: Id<"users">) =>
  message.from === "STAFF" &&
  message.sourceId === undefined &&
  message.queuedByUserId !== me &&
  mayHaveArrived(message);

/** A colleague answered what this person has not seen yet, and who it was. */
async function answeredBy(
  ctx: TenantFunctionContext,
  after: readonly Message[],
) {
  const other = after.find((message) =>
    isAnswerOfOther(message, ctx.tenant.actor._id),
  );
  if (other === undefined) return null;
  const by = await ctx.members.displayName(other.queuedByUserId!);
  return { code: "ANSWERED_ALREADY", ...(by === null ? {} : { by }) };
}

const sendRefusal = v.object({ code: v.string(), by: v.optional(v.string()) });

/**
 * Answer a chat: a text, files, or both. `clientId` is a UUID the browser
 * makes for one tap, so the same tap again sends nothing. Refused with
 * `ANSWERED_ALREADY` and the name when a colleague answered after `seen`.
 */
export const send = mutationWithOrg({
  ...sendGate,
  args: {
    chatId: v.string(),
    clientId: v.string(),
    text: v.optional(v.string()),
    fileIds: v.optional(v.array(v.id("customerLineUploads"))),
    /** The last message on the screen; only without when there is none. */
    seen: v.optional(v.id("customerLineMessages")),
    remindAt: v.optional(v.number()),
  },
  returns: v.union(
    v.object({ messageId: v.id("customerLineMessages") }),
    sendRefusal,
  ),
  handler: async (ctx, args) => {
    const found = await chatToAnswer(ctx, args.chatId);
    if ("code" in found) return found;
    const { chat } = found;
    const { clientId, remindAt } = args;
    if (!isRetryKey(clientId)) return refused("INVALID_REQUEST");
    const earlier = await ctx.tenantDb
      .byIndex<Message>("customerLineMessages", "by_orgId_chatId_clientId", [
        { field: "chatId", value: chat._id },
        { field: "clientId", value: clientId },
      ])
      .unique();
    if (earlier !== null) return { messageId: earlier._id };

    const now = Date.now();
    const text = wellFormed(args.text ?? "").trim();
    const fileIds = [...new Set(args.fileIds ?? [])];
    if (text.length > CHAT_LIMITS.text || (!text && fileIds.length === 0))
      return refused("INVALID_TEXT");
    if (fileIds.length > CHAT_LIMITS.files) return refused("TOO_MANY_FILES");
    if (remindAt !== undefined && !isReminder(remindAt, now))
      return refused("INVALID_TIME");
    const problem = await answerProblem(ctx, found);
    if (problem !== null) return refused(problem);

    const after = await messagesAfter(ctx, chat, args.seen);
    const answered = await answeredBy(ctx, after);
    if (answered !== null) return answered;
    const uploads = [];
    for (const fileId of fileIds) {
      const upload = await ownUpload(ctx, chat, fileId, now);
      if (upload?.state !== "READY") return refused("UPLOAD_EXPIRED");
      uploads.push(upload);
    }

    const waited = waitedSince(chat);
    const {
      reason: _reason,
      finishedAt: _finishedAt,
      ...sending
    } = startAnswer(ctx, null, now);
    const messageId = (await ctx.tenantDb.insert("customerLineMessages", {
      connectionId: chat.connectionId,
      chatId: chat._id,
      at: now,
      from: "STAFF" as const,
      kind:
        uploads.length === 0
          ? ("TEXT" as const)
          : PHOTO_TYPES.includes(uploads[0]!.type)
            ? ("IMAGE" as const)
            : ("FILE" as const),
      ...(text ? { text } : {}),
      ...(uploads.length === 0
        ? {}
        : {
            files: uploads.map(({ key, previewKey, name, type, size }) => ({
              state: "READY" as const,
              key,
              ...(previewKey === undefined ? {} : { previewKey }),
              name,
              type,
              size,
            })),
          }),
      clientId,
      ...(waited === undefined ? {} : { waitedSince: waited }),
      ...sending,
    })) as Id<"customerLineMessages">;
    for (const upload of uploads)
      await ctx.tenantDb.delete("customerLineUploads", upload._id);
    // What came while this was written was not answered by it.
    const waitingSince = firstUnseen(after);
    await ctx.tenantDb.patch("customerLineChats", chat._id, {
      ...withLast(
        chat,
        await ctx.tenantDb.getX<Message>("customerLineMessages", messageId),
      ),
      ...NOBODY_WAITS,
      waitingSince,
      remindAt:
        waitingSince === undefined ? (remindAt ?? followUpOf(chat)) : undefined,
    });
    if (waitingSince === undefined && remindAt !== undefined)
      await scheduleReminder(ctx, chat._id, remindAt);
    await sendAnswer(ctx, messageId);
    return { messageId };
  },
});

/**
 * Send an answer that failed once more. When LINE may have it, it goes with
 * the same key, so it cannot arrive twice; after a day that is not possible
 * any more, and the answer is `LINE_NOT_SURE`. `seen` as in `send`.
 */
export const again = mutationWithOrg({
  ...sendGate,
  args: {
    chatId: v.string(),
    messageId: v.id("customerLineMessages"),
    seen: v.id("customerLineMessages"),
  },
  returns: v.union(v.null(), sendRefusal),
  handler: async (ctx, { chatId, messageId, seen }) => {
    const found = await chatToAnswer(ctx, chatId);
    if ("code" in found) return found;
    const { chat } = found;
    const message = await ctx.tenantDb.get<Message>(
      "customerLineMessages",
      messageId,
    );
    if (
      message?.chatId !== chat._id ||
      message.from !== "STAFF" ||
      message.sourceId !== undefined
    )
      return refused("MESSAGE_NOT_FOUND");
    // Somebody else was faster, or it arrived after all.
    if (message.state !== "FAILED") return null;
    const now = Date.now();
    if (now > (sendAgainUntil(message) ?? now)) return refused("LINE_NOT_SURE");
    const problem = await answerProblem(ctx, found);
    if (problem !== null) return refused(problem);
    const answered = await answeredBy(
      ctx,
      await messagesAfter(ctx, chat, seen),
    );
    if (answered !== null) return answered;
    const waited = waitedSince(chat);
    const sending = {
      ...startAnswer(ctx, message as LineMessage, now),
      // One that may be in the chat already stays where it is.
      at: message.uncertain ? message.at : now,
      waitedSince: waited,
    };
    await ctx.tenantDb.patch("customerLineMessages", messageId, sending);
    // It answers what was there when it was written, and nothing after it.
    const waitingSince =
      waited === undefined
        ? undefined
        : await firstFromCustomer(
            ctx.tenantDb,
            chat._id,
            Math.max(waited, message.at + 1),
          );
    await ctx.tenantDb.patch("customerLineChats", chat._id, {
      ...withLast(chat, { ...message, ...sending }),
      ...NOBODY_WAITS,
      waitingSince,
      remindAt: waitingSince === undefined ? followUpOf(chat) : undefined,
    });
    await sendAnswer(ctx, messageId);
    return null;
  },
});
