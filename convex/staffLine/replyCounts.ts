import type { Doc, Id } from "../_generated/dataModel";
import type { Tdb } from "../lib/staffLineBindings";
import { replyMonth } from "../model/chat/retention";

/**
 * Replies LINE accepted, per connection and Bangkok month (7.6). LINE may
 * start charging past a monthly reply count, so admins see this month's on
 * the Connection tab.
 */
type Count = Doc<"staffLineReplyCounts">;

const rows = (
  tdb: Tdb,
  connectionId: Id<"staffLineConnections">,
  month?: string,
) =>
  tdb.byIndex<Count>("staffLineReplyCounts", "by_orgId_connectionId_month", [
    { field: "connectionId", value: connectionId },
    ...(month === undefined ? [] : [{ field: "month", value: month }]),
  ]);

/** Call in the transaction that records LINE's acceptance of a reply. */
export async function countAcceptedReply(
  tdb: Tdb,
  connectionId: Id<"staffLineConnections">,
  now: number,
) {
  const month = replyMonth(now);
  const row = await rows(tdb, connectionId, month).unique();
  if (row === null)
    await tdb.insert("staffLineReplyCounts", { connectionId, month, count: 1 });
  else
    await tdb.patch("staffLineReplyCounts", row._id, { count: row.count + 1 });
}

/** The newest month with replies; the screen compares it with today. */
export async function latestReplyCount(
  tdb: Tdb,
  connectionId: Id<"staffLineConnections">,
) {
  const [row] = await rows(tdb, connectionId).take(1, "desc");
  return row ? { month: row.month, count: row.count } : null;
}
