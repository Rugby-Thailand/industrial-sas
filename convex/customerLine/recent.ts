/** What a customer wrote last, for the list of what happened with them. */
import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { previewOf } from "../model/customerLine/chats";
import { readersOf } from "./chats";
import { holds, primaryConnection } from "./connection";
import { CAPABILITY_GRANTS, type Chat, type Message } from "./policy";

/** The chats of one customer that are read, the last active first. */
const CHATS = 5;

/**
 * The customer's newest messages over all their chats. One that was deleted
 * has nothing left and is left out. `cutoffAt` is set when a limit was
 * reached: messages before it may be missing. Null when the reader may not see
 * the chats.
 */
export async function recentCustomerMessages(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  limit: number,
) {
  if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return null;
  const connection = await primaryConnection(ctx);
  if (connection === null) return null;
  const chats = await ctx.tenantDb
    .byIndex<Chat>(
      "customerLineChats",
      "by_orgId_connectionId_customerId_lastAt",
      [
        { field: "connectionId", value: connection._id },
        { field: "customerId", value: customerId },
      ],
    )
    .take(CHATS + 1, "desc");
  // Nothing in a chat that is not read is newer than its last message.
  const unread = chats[CHATS];
  const read = await Promise.all(
    chats.slice(0, CHATS).map(async (chat) => ({
      chat,
      rows: await ctx.tenantDb
        .byIndex<Message>("customerLineMessages", "by_orgId_chatId_at", [
          { field: "chatId", value: chat._id },
        ])
        .take(limit + 1, "desc"),
    })),
  );
  const cutoffs = [
    ...(unread?.lastAt === undefined ? [] : [unread.lastAt]),
    ...read.flatMap(({ rows }) =>
      rows.length > limit ? [rows[limit - 1]!.at] : [],
    ),
  ];
  const { person } = readersOf(ctx);
  const messages = await Promise.all(
    read
      .flatMap(({ chat, rows }) =>
        rows.slice(0, limit).map((message) => ({ chat, message })),
      )
      .filter(
        ({ message }) =>
          message.from === "CUSTOMER" && message.deletedAt === undefined,
      )
      .sort((a, b) => b.message.at - a.message.at)
      .slice(0, limit)
      .map(async ({ chat, message }) => {
        const text = previewOf(message.text ?? message.files?.[0]?.name);
        return {
          at: message.at,
          chatId: chat._id,
          messageKind: message.kind,
          sender:
            message.personId === undefined
              ? null
              : await person(message.personId),
          ...(text === undefined ? {} : { text }),
          waiting:
            chat.waitingSince !== undefined && message.at >= chat.waitingSince,
        };
      }),
  );
  return {
    messages,
    ...(cutoffs.length ? { cutoffAt: Math.max(...cutoffs) } : {}),
  };
}
