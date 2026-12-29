/**
 * Everything waiting for the actor's decision, in one list, oldest first:
 * requests, leave, time corrections and access changes.
 *
 * The list merges several index ranges (`inboxSources.ts`). A request reads
 * the next rows of each with `take`, walks them in order of asking and keeps
 * those the actor may decide now. The cursor holds how far each range was
 * read, never rows: it is a position, not a permission. It is bound to the
 * organization and the actor, and one naming a range the actor no longer has,
 * such as a workplace or a stand-in that ended, answers `reset`.
 *
 * Rows are checked after they are read, so a request may find nothing yet.
 * That is `scanning`, with a continuation, and never an empty list: only a
 * page with `isDone` says that nothing more is waiting.
 *
 * The inbox decides nothing. `requests.decide`, `requests.decideCancellation`,
 * `leave.decide`, `leaveFlow.decide`, `review.decideCorrection` and
 * `roles.decideApproval` do, and check again.
 */
import { v } from "convex/values";

import { catalogueScope } from "../lib/cataloguePagination";
import { HR_PERMISSION } from "../lib/permissions";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  inboxRanges,
  waitingElsewhere,
  type InboxRange,
  type InboxRow,
  type StoredRow,
} from "./inboxSources";
import { INBOX_SOURCES, inboxOutcome } from "./inboxOutcome";
import { hrListInput, hrPageArgs } from "./pagination";
import { standsInForTime } from "./reach";
import { businessToday } from "./requestReads";

type Range = InboxRange<StoredRow, InboxRow>;
type Shower = () => Promise<InboxRow>;
/** The last row read of a range: its place in the index. */
type Position = readonly [at: number, created: number];
type Positions = Readonly<Record<string, Position>>;

/** Rows one page request checks, and reads ahead of each range. */
const PAGE_CHECKS = 50;
const COUNT_CHECKS = 150;
const COUNT_AHEAD = 100;
/** Rows whose documents are read at once, when only a few more would fit. */
const MIN_TOGETHER = 10;
/** A menu entry shows no exact number above this. */
const MAX_COUNT = 99;
const MAX_CURSOR_LENGTH = 16_384;

/** The next rows of a range. Rows asked for at the same moment stay in order. */
async function readAhead(
  ctx: TenantFunctionContext,
  range: Range,
  position: Position | undefined,
  limit: number,
): Promise<readonly StoredRow[]> {
  const { table, index, equality, order } = range;
  const after = (at: number | undefined, count: number) =>
    ctx.tenantDb
      .byIndex<never>(
        table,
        index,
        equality,
        at === undefined
          ? undefined
          : { field: order, lower: { value: at, inclusive: false } },
      )
      .take(count);
  if (position === undefined) return await after(range.after, limit);
  const [at, created] = position;
  const tied: readonly StoredRow[] = await ctx.tenantDb
    .byIndex<never>(table, index, [...equality, { field: order, value: at }], {
      field: "_creationTime",
      lower: { value: created, inclusive: false },
    })
    .take(limit);
  return tied.length === limit
    ? tied
    : [
        ...tied,
        ...(await after(Math.max(at, range.after ?? at), limit - tied.length)),
      ];
}

interface Turn {
  readonly queue: { next: number };
  readonly range: Range;
  readonly row: StoredRow;
}

/**
 * Walk the ranges together, oldest first, until enough rows are found, enough
 * are checked, or everything is read (`done`).
 */
async function walk(
  ctx: TenantFunctionContext,
  ranges: readonly Range[],
  start: Positions,
  limits: {
    readonly rows: number;
    readonly checks: number;
    readonly ahead: number;
  },
) {
  const queues = await Promise.all(
    ranges.map(async (range) => {
      const rows = await readAhead(ctx, range, start[range.key], limits.ahead);
      return { range, rows, next: 0, ends: rows.length < limits.ahead };
    }),
  );
  /** Whose turn it is, or why nobody's is known. */
  const oldest = (): Turn | "unknown" | "none" => {
    let first: Turn | null = null;
    for (const queue of queues) {
      const row = queue.rows[queue.next];
      // What comes next in this range is unknown, so the order is too.
      if (row === undefined && !queue.ends) return "unknown";
      if (
        row !== undefined &&
        (first === null ||
          queue.range.askedAt(row) < first.range.askedAt(first.row))
      )
        first = { queue, range: queue.range, row };
    }
    return first ?? "none";
  };
  const turns: Turn[] = [];
  let next = oldest();
  while (typeof next === "object" && turns.length < limits.checks) {
    turns.push(next);
    next.queue.next += 1;
    next = oldest();
  }
  const positions: Record<string, Position> = { ...start };
  const found: Shower[] = [];
  let prepared = 0;
  for (const [checked, { range, row }] of turns.entries()) {
    const stopped = { found, positions, checked, done: false };
    if (found.length === limits.rows) return stopped;
    if (checked === prepared) {
      // As many as could still fit, so little is read that is not shown.
      prepared += Math.max(MIN_TOGETHER, limits.rows - found.length);
      await Promise.all(
        turns
          .slice(checked, prepared)
          .map((turn) => turn.range.prepare?.(turn.row)),
      );
    }
    const verdict = await range.check(row);
    // The read budget of this request is used up: the next one looks again.
    // A row that does not fit in a whole request cannot be decided either.
    if (verdict === "LIMIT_EXCEEDED" && checked > 0) return stopped;
    if (typeof verdict === "function") found.push(verdict);
    positions[range.key] = [
      (row as StoredRow & Record<string, number>)[range.order]!,
      row._creationTime,
    ];
  }
  return { found, positions, checked: turns.length, done: next === "none" };
}

const isPosition = (value: unknown): value is Position =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

/** The positions a cursor holds, or null when it is not for this list now. */
function decode(
  cursor: string | undefined,
  scope: string,
  ranges: readonly Range[],
): Positions | null {
  if (!cursor) return {};
  if (cursor.length > MAX_CURSOR_LENGTH) return null;
  try {
    const parsed = JSON.parse(cursor) as { scope?: unknown; at?: unknown };
    if (parsed.scope !== scope || !parsed.at || typeof parsed.at !== "object")
      return null;
    const keys = new Set(ranges.map((range) => range.key));
    return Object.entries(parsed.at).every(
      ([key, position]) => keys.has(key) && isPosition(position),
    )
      ? (parsed.at as Positions)
      : null;
  } catch {
    return null;
  }
}

const today = {
  /** Only makes the client ask again after midnight; see `businessToday`. */
  today: v.string(),
};

/**
 * One page of what the actor may decide now. A page may be short; the cursor
 * still advances. A row can move back into view when it changes between two
 * pages, so the client keeps one row per `source` and `id`.
 */
export const page = queryWithOrg({
  args: { ...today, ...hrPageArgs },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequestAssignments" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const day = businessToday(ctx, args.today);
    if (!day.ok) return day;
    const ranges: readonly Range[] = await inboxRanges(ctx, day, false);
    const scope = catalogueScope(ctx, ["hr", "inbox", input.pageSize]);
    const start = decode(args.scanCursor ?? args.cursor, scope, ranges);
    const answer = {
      ok: true as const,
      page: [] as InboxRow[],
      isDone: false,
      continueCursor: "",
      scanned: 0,
    };
    if (start === null) return { ...answer, status: "reset" as const };
    const { found, positions, checked, done } = await walk(ctx, ranges, start, {
      rows: input.pageSize,
      checks: PAGE_CHECKS,
      ahead: PAGE_CHECKS,
    });
    const cursor = JSON.stringify({ scope, at: positions });
    if (found.length === 0 && !done)
      return {
        ...answer,
        status: "scanning" as const,
        scanCursor: cursor,
        scanned: checked,
      };
    return {
      ...answer,
      status: "ready" as const,
      page: await Promise.all(found.map((show) => show())),
      isDone: done,
      continueCursor: cursor,
      scanned: checked,
    };
  },
});

/**
 * How many decisions wait for the actor, for the menu: the number, `MANY`
 * when there are more than 99 or some were found before the read limit, and
 * `UNKNOWN` when none was found before it. It also says when the actor looks
 * after the time of somebody else's team today.
 */
export const count = queryWithOrg({
  args: today,
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequestAssignments" },
  handler: async (ctx, args) => {
    const day = businessToday(ctx, args.today);
    if (!day.ok) return day;
    const [{ found, done }, standsIn] = await Promise.all([
      inboxRanges(ctx, day, true).then((ranges) =>
        walk(
          ctx,
          ranges,
          {},
          { rows: MAX_COUNT + 1, checks: COUNT_CHECKS, ahead: COUNT_AHEAD },
        ),
      ),
      standsInForTime(ctx),
    ]);
    const waiting =
      found.length > MAX_COUNT || (!done && found.length > 0)
        ? ("MANY" as const)
        : done
          ? found.length
          : ("UNKNOWN" as const);
    return {
      ok: true as const,
      waiting,
      // Said only when so: the menu then has Team today as well.
      ...(standsIn ? { standsInForTime: true } : {}),
    };
  },
});

/**
 * What became of an item that left the list while the actor was deciding it:
 * who decided, what and when. Whoever may not read the record learns nothing.
 */
export const outcome = queryWithOrg({
  args: {
    source: v.union(...INBOX_SOURCES.map((source) => v.literal(source))),
    id: v.string(),
    /** The version the actor saw; the same one means nobody decided. */
    version: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequestAssignments" },
  handler: async (ctx, args) =>
    await inboxOutcome(ctx, args.source, args.id, args.version),
});

/** Requests HR may move to another person, and who they wait for now. */
export const elsewhere = queryWithOrg({
  args: today,
  returns: v.any(),
  permissionCode: HR_PERMISSION.requestsManage,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const day = businessToday(ctx, args.today);
    return day.ok
      ? { ok: true as const, ...(await waitingElsewhere(ctx, day.today)) }
      : day;
  },
});
