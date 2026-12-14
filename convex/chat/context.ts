import type { Id } from "../_generated/dataModel";
import { recentChatMessages } from "../lib/chatMessages";
import type { Tdb } from "../lib/staffLineBindings";
import { AGENT_LIMITS } from "../model/chat/agents";

/**
 * An agent's context (5.9): this person's messages of the last 30 minutes,
 * oldest first, so "approve it" after "where is PR-000042?" works. Internal
 * only; the text goes to the agent's provider and nowhere else.
 */
export interface ContextMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export async function chatContext(
  tdb: Tdb,
  bindingId: Id<"staffLineBindings">,
  now: number,
  workId: Id<"staffLineWork">,
): Promise<ContextMessage[]> {
  const rows = await recentChatMessages(
    tdb,
    bindingId,
    now - AGENT_LIMITS.contextMs,
  );
  // The question being answered was recorded when it arrived, linked to its
  // work row: drop it and whatever arrived after it.
  const at = rows.findIndex((row) => row.workId === workId);
  if (at >= 0) rows.splice(at);
  // Each request resends the context, so keep only the newest messages.
  let room = AGENT_LIMITS.contextChars;
  const kept: ContextMessage[] = [];
  for (const row of rows.reverse()) {
    room -= row.text.length;
    if (room < 0) break;
    kept.push({
      role: row.direction === "in" ? "user" : "assistant",
      text: row.text,
    });
  }
  return kept.reverse();
}
