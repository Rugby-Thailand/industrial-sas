/**
 * Breakdown grouping and ordering, shared by the report page and the server
 * grouped runs so both can only ever agree. Pure; no Convex imports.
 */
import type { Metrics } from "./metrics";
import type { Feature } from "./usage";

export const GROUP_BYS = [
  "detail",
  "user",
  "warehouse",
  "feature",
  "model",
] as const;
export type GroupBy = (typeof GROUP_BYS)[number];
export type GroupSort = "usd" | "calls";

/** The dimensions of one breakdown row. */
export interface GroupDimensions {
  readonly feature: Feature;
  readonly actorUserId: string;
  readonly warehouseId?: string | undefined;
  readonly requestedModel: string;
  readonly environment: string;
}

/** Stable identity of the group a row belongs to. */
export function groupKeyOf(row: GroupDimensions, by: GroupBy): string {
  return JSON.stringify(
    by === "user"
      ? ["user", row.actorUserId]
      : by === "warehouse"
        ? ["warehouse", row.warehouseId ?? ""]
        : by === "feature"
          ? ["feature", row.feature]
          : by === "model"
            ? ["model", row.requestedModel]
            : [
                row.feature,
                row.actorUserId,
                row.warehouseId ?? "",
                row.requestedModel,
                row.environment,
              ],
  );
}

/** Every call lacks cost data: no confirmed amount is known (never $0). */
export const isUnpriced = (m: Metrics) =>
  m.attemptCount > 0 && m.unknownAttemptCount >= m.attemptCount;

/**
 * Sort rule (descending): by confirmed US$ or by provider calls. Under US$,
 * a group with no cost data for any call has no known amount and is listed
 * after every group with one, never ranked as $0; a partly priced group
 * ranks by its confirmed lower bound. Ties fall back to calls or confirmed
 * US$. Callers decide the final tie order (the page keeps report order; the
 * server orders by group key so its pages are deterministic).
 */
export function compareGroupMetrics(sort: GroupSort) {
  return (a: Metrics, b: Metrics): number =>
    (sort === "usd" ? Number(isUnpriced(a)) - Number(isUnpriced(b)) : 0) ||
    (sort === "usd"
      ? b.knownCostUsdNano - a.knownCostUsdNano
      : b.attemptCount - a.attemptCount) ||
    (sort === "usd"
      ? b.attemptCount - a.attemptCount
      : b.knownCostUsdNano - a.knownCostUsdNano);
}
