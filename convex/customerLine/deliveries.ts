/**
 * What a chat has of a delivery: a note when the truck left and one when it was
 * delivered, and the one question whether everything arrived. `stock/asking.ts`
 * owns them: it knows when, and what a tap on the button does. Registers no
 * functions.
 */
import type { FunctionReference } from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { deleteMessage } from "./chatRows";
import {
  customerChats,
  mayHaveArrived,
  startSending,
  startWorker,
  takeBackMessage,
  type LineMessage,
} from "./messages";
import type { Message } from "./policy";

type DispatchId = Id<"stockDispatches">;
type ChatId = Id<"customerLineChats">;

/** Whose delivery it is, and what the thread says of it. */
export interface ChatDelivery {
  readonly customerId: Id<"customers">;
  readonly dispatchId: DispatchId;
  readonly warehouseId: Id<"warehouses">;
  readonly number: string;
  readonly pallets: number;
}
interface DeliveryNote {
  readonly about: "LEFT" | "DELIVERED";
  readonly at: number;
  readonly byUserId: Id<"users">;
}

/** Two notes and the question; one that came twice would still be found. */
const MAX_ROWS = 10;
const rowsOf = (db: TenantDocumentAccess, dispatchId: DispatchId) =>
  db
    .byIndex<Message>("customerLineMessages", "by_orgId_dispatchId", [
      { field: "dispatchId", value: dispatchId },
    ])
    .take(MAX_ROWS);

/** The one question about a delivery, whatever became of it. */
export const questionAbout = async (
  db: TenantDocumentAccess,
  dispatchId: DispatchId,
): Promise<LineMessage | null> =>
  ((await rowsOf(db, dispatchId)).find(
    ({ kind }) => kind === "QUESTION",
  ) as LineMessage) ?? null;

/** What both kinds of rows say. */
const aboutOf = async (
  { tenantDb }: TenantFunctionContext,
  chatId: ChatId,
  { customerId, dispatchId, warehouseId, number, pallets }: ChatDelivery,
) => {
  const { connectionId } = await tenantDb.getX<Doc<"customerLineChats">>(
    "customerLineChats",
    chatId,
  );
  return {
    row: {
      ...{ connectionId, chatId, customerId, dispatchId, warehouseId },
      from: "APP" as const,
    },
    delivery: { number, pallets },
  };
};

/**
 * The thread has exactly these notes of a delivery. All are in one chat, as
 * long as it is this customer's: where the first one is, or else the chat they
 * used last. They are in no list and nobody waits because of them.
 */
export async function keepNotes(
  ctx: TenantFunctionContext & { readonly raw: MutationCtx },
  of: ChatDelivery,
  notes: readonly DeliveryNote[],
) {
  const { tenantDb } = ctx;
  const rows = await rowsOf(tenantDb, of.dispatchId);
  const has = rows.filter(({ kind }) => kind === "NOTE");
  const isHere = (note: DeliveryNote) =>
    has.some(
      ({ delivery, at }) => delivery?.about === note.about && at === note.at,
    );
  const isMeant = ({ delivery, at }: Message) =>
    notes.some((note) => delivery?.about === note.about && at === note.at);
  for (const row of has)
    if (!isMeant(row)) await deleteMessage(ctx.raw, tenantDb, row, Date.now());
  const missing = notes.filter((note) => !isHere(note));
  if (!missing.length) return;
  const { chats } = await customerChats(ctx, of.customerId);
  const chatId = (
    chats.find((one) => one.chatId === has[0]?.chatId) ?? chats[0]
  )?.chatId;
  if (!chatId) return;
  const { row, delivery } = await aboutOf(ctx, chatId, of);
  for (const { about, at, byUserId } of missing)
    await tenantDb.insert("customerLineMessages", {
      ...row,
      kind: "NOTE" as const,
      at,
      delivery: { about, ...delivery },
      queuedByUserId: byUserId,
    });
}

/** The chat a question can go to: of those that work, the one used last. */
export const chatToAsk = async (
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
): Promise<ChatId | undefined> =>
  (await customerChats(ctx, customerId)).chats.find(
    ({ problem }) => problem === null,
  )?.chatId;

/**
 * Puts the question in the queue, once for each delivery: never again when it
 * is, or may be, in a chat. One that certainly never left is used again, maybe
 * for another chat.
 */
export async function askOnce(
  ctx: TenantFunctionContext,
  of: ChatDelivery,
  input: {
    readonly text: string;
    /** Under whose right it goes, and which one it is in that warehouse. */
    readonly actorId: Id<"users">;
    readonly permissionCode: string;
    readonly leavesAt: number;
    readonly now: number;
    readonly worker: FunctionReference<
      "action",
      "internal",
      { messageId: Id<"customerLineMessages"> },
      null
    >;
  },
) {
  const { text, leavesAt, now, worker, ...sender } = input;
  const earlier = await questionAbout(ctx.tenantDb, of.dispatchId);
  if (earlier && mayHaveArrived(earlier)) return;
  const chatId = await chatToAsk(ctx, of.customerId);
  if (!chatId) return;
  const { row, delivery } = await aboutOf(ctx, chatId, of);
  const { reason, finishedAt, ...sending } = startSending(null, {
    ...sender,
    now,
    holdMs: leavesAt - now,
  });
  const question = {
    ...row,
    ...sending,
    kind: "QUESTION" as const,
    // `claim` moves it to when it leaves.
    at: now,
    text,
    delivery,
  };
  if (earlier)
    await ctx.tenantDb.patch("customerLineMessages", earlier._id, {
      ...question,
      reason,
      finishedAt,
    });
  const messageId = earlier
    ? earlier._id
    : ((await ctx.tenantDb.insert(
        "customerLineMessages",
        question,
      )) as Id<"customerLineMessages">);
  await startWorker(ctx, worker, messageId, leavesAt - now);
}

/** It is not wanted any more. One that is leaving, or left, stays. */
export async function dropQuestion(
  db: TenantDocumentAccess,
  dispatchId: DispatchId,
) {
  const question = await questionAbout(db, dispatchId);
  if (question) await takeBackMessage(db, question, Date.now());
}
