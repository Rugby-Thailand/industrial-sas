/**
 * What a saved problem uses of a chat: a few messages of the customer, with
 * their photos. They stay as long as the problem (`keep`), and only the
 * customer can still take them away, by deleting them in LINE.
 */
import { v, type Infer } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isPhoto, isShown, saysSomething } from "../model/customerLine/chats";
import { primaryChat } from "./chats";
import { holds } from "./connection";
import { CAPABILITY_GRANTS, type Message } from "./policy";
import { fileState } from "./schema";

const TABLE = "customerLineMessages";
type MessageId = Id<typeof TABLE>;

/** A photo as it is now. `DELETED`: its sender took it back in LINE. */
export const keptPhoto = v.object({
  messageId: v.id(TABLE),
  state: v.union(fileState, v.literal("DELETED")),
});

/** What came in has one file at most. */
function photoOf({ kind, files }: Message) {
  const file = files?.[0];
  return file && isPhoto(kind, file.type) ? file : undefined;
}

/**
 * The messages a new problem takes along: whoever saves it has to read the
 * chat, and each one is the customer's, in that one chat, and still there.
 * `gone`: those that are not, for whatever reason. It goes on without them.
 */
export async function messagesToKeep(
  ctx: TenantFunctionContext,
  messageIds: readonly MessageId[],
): Promise<{
  readonly taken: { messageId: MessageId; photo: boolean }[];
  readonly gone: MessageId[];
}> {
  const messages = (await holds(ctx, CAPABILITY_GRANTS.read))
    ? await Promise.all(
        messageIds.map((id) => ctx.tenantDb.get<Message>(TABLE, id)),
      )
    : [];
  const first = messages.find((message) => message !== null);
  const found = first && (await primaryChat(ctx, first.chatId));
  const chatId =
    found && found.chat.state !== "NOT_CUSTOMER" ? found.chat._id : undefined;
  const taken = messages.flatMap((message) => {
    if (
      message === null ||
      message.chatId !== chatId ||
      message.from !== "CUSTOMER" ||
      message.deletedAt !== undefined ||
      !saysSomething(message.kind)
    )
      return [];
    const state = photoOf(message)?.state;
    const photo = state === "READY" || state === "LOADING";
    return [{ messageId: message._id, photo }];
  });
  const is = new Set(taken.map(({ messageId }) => messageId));
  return { taken, gone: messageIds.filter((id) => !is.has(id)) };
}

/** In the same transaction as the problem that uses them. */
export async function keepMessages(
  ctx: TenantFunctionContext,
  messageIds: readonly MessageId[],
) {
  await Promise.all(
    messageIds.map((id) => ctx.tenantDb.patch(TABLE, id, { keep: true })),
  );
}

/** For whoever may read the problem, also without a right to the chats. */
export const keptPhotos = (
  ctx: TenantFunctionContext,
  messageIds: readonly MessageId[],
): Promise<Infer<typeof keptPhoto>[]> =>
  Promise.all(
    messageIds.map(async (messageId) => {
      const message = await ctx.tenantDb.get<Message>(TABLE, messageId);
      return {
        messageId,
        state:
          message?.deletedAt !== undefined
            ? ("DELETED" as const)
            : ((message && photoOf(message)?.state) ?? ("GONE" as const)),
      };
    }),
  );

/** Addresses of them, for a caller that checked whose problem it is. */
export async function signKeptPhotos(
  ctx: TenantFunctionContext,
  messageIds: readonly MessageId[],
) {
  const signed = await Promise.all(
    messageIds.map(async (messageId) => {
      const message = await ctx.tenantDb.get<Message>(TABLE, messageId);
      const file = message && photoOf(message);
      return file?.state === "READY" && file.key !== undefined
        ? {
            messageId,
            ...(await ctx.chatFiles!.signView(
              file.key,
              isShown(file.type) ? undefined : (file.name ?? "file"),
            )),
          }
        : null;
    }),
  );
  return signed.filter((link) => link !== null);
}

/** The chat a message is in, if the reader may open it. */
export async function chatOfKept(
  ctx: TenantFunctionContext,
  messageId: MessageId,
) {
  if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return null;
  const message = await ctx.tenantDb.get<Message>(TABLE, messageId);
  const found = message && (await primaryChat(ctx, message.chatId));
  return found && found.chat.state !== "NOT_CUSTOMER" ? found.chat._id : null;
}
