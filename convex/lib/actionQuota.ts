/**
 * Persisted per-actor action quotas.
 *
 * Consumed inside the action authorization preflight mutation, so the count
 * is transactional: concurrent requests from one actor serialize under
 * Convex OCC, across every server instance. A refused attempt does not
 * consume a unit. Each (actor, key) is one row reset in place per window.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantDocumentAccess } from "./tenantDb";

export interface ActionRateLimit {
  /** Stable name of the limited capability, e.g. `hr.search.ai`. */
  readonly key: string;
  readonly limit: number;
  readonly windowMs: number;
}

/**
 * Staff LINE: 30 messages per member per 10 minutes, then Slow down (5.10).
 * The window is fixed, not sliding, so up to 60 messages can pass in the
 * minutes around a window boundary. Accepted: the limit only stops runaway
 * use, and each agent run is still capped by its monthly budget.
 */
export const STAFF_CHAT_MESSAGE_LIMIT: ActionRateLimit = Object.freeze({
  key: "staffLine.messages",
  limit: 30,
  windowMs: 10 * 60_000,
});

export interface ActionQuotaVerdict {
  readonly allowed: boolean;
  /** Time until the current window ends; 0 when allowed. */
  readonly retryAfterMs: number;
  readonly remaining: number;
}

export function assertActionRateLimit(limit: ActionRateLimit): void {
  if (
    !/^[a-z][a-zA-Z0-9._-]{0,63}$/.test(limit.key) ||
    !Number.isSafeInteger(limit.limit) ||
    limit.limit < 1 ||
    limit.limit > 10_000 ||
    !Number.isSafeInteger(limit.windowMs) ||
    limit.windowMs < 1_000 ||
    limit.windowMs > 86_400_000
  )
    throw new Error("Invalid action rate limit declaration.");
}

/** What was used in the last window, and may be used in this one. */
interface QuotaWindow {
  readonly windowStart: number;
  readonly count: number;
}

/**
 * One use more in the window of `now`, for a caller that keeps the count on a
 * row of its own. Null: this window is used up.
 */
export function usedInWindow(
  row: QuotaWindow | null | undefined,
  limit: Pick<ActionRateLimit, "limit" | "windowMs">,
  now: number,
): QuotaWindow | null {
  const windowStart = now - (now % limit.windowMs);
  const count = row?.windowStart === windowStart ? row.count : 0;
  return count >= limit.limit ? null : { windowStart, count: count + 1 };
}

export async function consumeActionQuota(
  tenantDb: TenantDocumentAccess,
  actorUserId: string,
  limit: ActionRateLimit,
  now: number,
): Promise<ActionQuotaVerdict> {
  const row = await tenantDb
    .byIndex<Doc<"actionQuotas">>("actionQuotas", "by_orgId_actorUserId_key", [
      { field: "actorUserId", value: actorUserId },
      { field: "key", value: limit.key },
    ])
    .unique();
  const used = usedInWindow(row, limit, now);
  if (used === null)
    return {
      allowed: false,
      retryAfterMs: limit.windowMs - (now % limit.windowMs),
      remaining: 0,
    };
  if (row === null)
    await tenantDb.insert("actionQuotas", {
      actorUserId,
      key: limit.key,
      ...used,
    });
  else await tenantDb.patch("actionQuotas", row._id, { ...used });
  return {
    allowed: true,
    retryAfterMs: 0,
    remaining: limit.limit - used.count,
  };
}
