import type { Scheduler } from "convex/server";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantDocumentAccess as Tdb } from "./tenantDb";

/**
 * Staff LINE chat text (5.15, 5.16). Text is written only for an active
 * binding, read only by internal callers, deleted 30 days after it was
 * written (convex/chat/retention.ts) and when its binding ends. No public
 * function may return it: tests/integration/chat-messages-privacy guards that.
 */

type Message = Doc<"chatMessages">;
type Binding = Doc<"staffLineBindings">;

export const CHAT_LIMITS = Object.freeze({
  /** LINE's text message limit. */
  textMax: 5000,
  /** Messages deleted per transaction (TENANT_INDEX_MAX_PAGE_SIZE). */
  batch: 100,
  /** Most messages one context read returns. */
  recentMax: 50,
});

export interface ChatMessageInput {
  readonly bindingId: Id<"staffLineBindings">;
  readonly direction: Message["direction"];
  readonly text: string;
  readonly agent?: string;
  readonly topic?: Message["topic"];
  /** The work row an inbound question started (chat context, 5.9). */
  readonly workId?: Id<"staffLineWork">;
  readonly now?: number;
}

/**
 * Store one inbound or outbound text. Returns null without writing when the
 * binding is no longer active, so an unlink that committed first leaves no
 * text behind.
 */
export async function recordChatMessage(
  tdb: Tdb,
  input: ChatMessageInput,
): Promise<Id<"chatMessages"> | null> {
  const binding = await tdb.get<Binding>("staffLineBindings", input.bindingId);
  if (binding?.state !== "active") return null;
  return (await tdb.insert("chatMessages", {
    bindingId: binding._id,
    membershipId: binding.membershipId,
    lineUserId: binding.lineUserId,
    direction: input.direction,
    text: input.text.slice(0, CHAT_LIMITS.textMax),
    ...(input.agent ? { agent: input.agent } : {}),
    ...(input.topic ? { topic: input.topic } : {}),
    ...(input.workId ? { workId: input.workId } : {}),
    createdAt: input.now ?? Date.now(),
  })) as Id<"chatMessages">;
}

/**
 * This binding's messages since `since`, oldest first, at most `limit` (the
 * newest ones). Internal context only (PR 8); never return it to a client.
 */
export async function recentChatMessages(
  tdb: Tdb,
  bindingId: Id<"staffLineBindings">,
  since: number,
  limit: number = CHAT_LIMITS.recentMax,
) {
  const rows = await tdb
    .byIndex<Message>(
      "chatMessages",
      "by_orgId_bindingId_createdAt",
      [{ field: "bindingId", value: bindingId }],
      { field: "createdAt", lower: { value: since, inclusive: true } },
    )
    .take(Math.max(1, Math.min(limit, CHAT_LIMITS.recentMax)), "desc");
  return rows
    .map(({ direction, text, agent, topic, workId, createdAt }) => ({
      direction,
      text,
      agent,
      topic,
      workId,
      createdAt,
    }))
    .reverse();
}

const messagesOf = (tdb: Tdb, bindingId: Id<"staffLineBindings">) =>
  tdb.byIndex<Message>("chatMessages", "by_orgId_bindingId_createdAt", [
    { field: "bindingId", value: bindingId },
  ]);

/** Called at unlink: flag the binding when it has text left to delete. */
export async function markChatPurge(tdb: Tdb, binding: Binding) {
  if (binding.chatPurgePending) return;
  if ((await messagesOf(tdb, binding._id).first()) !== null)
    await tdb.patch("staffLineBindings", binding._id, {
      chatPurgePending: true,
    });
}

const pendingPurges = (tdb: Tdb) =>
  tdb.byIndex<Binding>("staffLineBindings", "by_orgId_chatPurgePending", [
    { field: "chatPurgePending", value: true },
  ]);

/**
 * Delete at most `budget` messages of unlinked bindings. Returns true when
 * more remain, so the caller schedules another run.
 */
export async function purgeUnlinkedChat(
  tdb: Tdb,
  budget: number = CHAT_LIMITS.batch,
): Promise<boolean> {
  let left = budget;
  for (const binding of await pendingPurges(tdb).take(budget)) {
    const rows = await messagesOf(tdb, binding._id).take(left);
    for (const row of rows) await tdb.delete("chatMessages", row._id);
    left -= rows.length;
    if (left === 0) return true;
    await tdb.patch("staffLineBindings", binding._id, {
      chatPurgePending: undefined,
    });
  }
  return (await pendingPurges(tdb).first()) !== null;
}

/** Start the purge when this organization has unlinked text left. */
export async function kickChatPurge(
  scheduler: Pick<Scheduler, "runAfter"> | undefined,
  tdb: Tdb,
) {
  if (!scheduler) return;
  const pending = await pendingPurges(tdb).first();
  if (pending)
    await scheduler.runAfter(0, internal.chat.retention.purgeUnlinked, {
      orgId: pending.orgId,
    });
}
