/** Counting places, approving the differences and correcting the stock. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  differs,
  expectedIn,
  isCountReason,
  marksOf,
  nextPart,
  toApprove,
  totalsOf,
} from "../model/stock/counting";
import { stockCommand, type StockOutcome } from "./command";
import {
  foundProblem,
  lineToCount,
  roomProblem,
  saveLine,
} from "./countsMarks";
import { countedEvent, postLines } from "./countsPosting";
import {
  countCard,
  countOf,
  countPage,
  duePlaces,
  linesOf,
  MAX_COUNT_PLACES,
  mayApprove,
  numberHidden,
  ownCount,
  type Count,
  type CountLine,
} from "./countsReads";
import {
  addLines,
  countedElsewhere,
  openCount,
  placesProblem,
} from "./countsStarting";
import { buildingStock, peopleReader } from "./reportsStock";
import { stockRules } from "./rules";
import { stockTables } from "./schema";
import {
  buildingArgs,
  buildingOf,
  MAX_PALLETS,
  MAX_PLACES,
  ofWarehouse,
  refused,
  rowOf,
  writeArgs,
} from "./shared";

/** Places one change can add to a count. */
const MAX_ADDED = 300;
const MAX_OPEN = 50;
const MAX_NUMBER = 999;
const MAX_NAME = 200;

const countArgs = { ...writeArgs, countId: v.id("stockCounts") };
const lineArgs = { ...countArgs, locationId: v.id("locations") };
const pageArgs = {
  cursor: v.optional(v.string()),
  limit: v.optional(v.number()),
};

export const due = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPlaceSettings" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    (await buildingOf(ctx, args))
      ? duePlaces(ctx, args, await buildingStock(ctx, args))
      : null,
});

/**
 * Starts a count, or adds places to one that runs: a whole building may have
 * more places than one change can write.
 */
export const start = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    scope: stockTables.stockCounts.validator.fields.scope,
    /** In the order they are walked. */
    locationIds: v.array(v.id("locations")),
    blind: v.optional(v.boolean()),
    still: v.optional(v.boolean()),
    /** Goes on with this count, which keeps how it was started. */
    countId: v.optional(v.id("stockCounts")),
  },
  returns: v.any(),
  permissionCode: CODE.stock.countStock,
  target: { table: "stockCounts" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.counts.start",
      "stockCounts",
      async (ctx) => {
        if (!(await buildingOf(ctx, args)))
          return refused("BUILDING_NOT_FOUND");
        const locationIds = [...new Set(args.locationIds)];
        if (!locationIds.length) return refused("NOTHING_TO_COUNT");
        if (locationIds.length > MAX_ADDED)
          return refused("TOO_MANY_PLACES", { most: MAX_ADDED });
        const running = args.countId
          ? await countOf(ctx, {
              warehouseId: args.warehouseId,
              countId: args.countId,
            })
          : null;
        if (args.countId && running?.buildingId !== args.buildingId)
          return refused("COUNT_NOT_FOUND");
        if (running && running.status !== "OPEN")
          return refused("COUNT_NOT_OPEN", { number: running.number });
        if ((running?.places ?? 0) + locationIds.length > MAX_COUNT_PLACES)
          return refused("COUNT_TOO_LARGE", { most: MAX_COUNT_PLACES });
        const { blindCounts } = await stockRules(ctx, args.warehouseId);
        if (args.blind === false && blindCounts && !(await mayApprove(ctx)))
          return refused("NUMBER_STAYS_HIDDEN", undefined, "blind");
        const problem = await placesProblem(ctx, args, locationIds);
        if (problem) return problem;
        const name = args.scope.name?.trim().slice(0, MAX_NAME);
        const count =
          running ??
          (await openCount(ctx, args.warehouseId, {
            buildingId: args.buildingId,
            scope: { kind: args.scope.kind, ...(name ? { name } : {}) },
            blind: args.blind ?? blindCounts,
            still: args.still ?? true,
          }));
        await addLines(ctx, count, locationIds);
        return { documentId: count._id };
      },
    ),
});

/** Counts one place from its page, or goes on with the count it is in. */
export const startOne = mutationWithOrg({
  args: { ...writeArgs, locationId: v.id("locations") },
  returns: v.any(),
  permissionCode: CODE.stock.countStock,
  target: { table: "stockCounts" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.counts.startOne",
      "stockCounts",
      async (ctx) => {
        const running = await countedElsewhere(ctx, args.locationId);
        if (running?.warehouseId === args.warehouseId)
          return { documentId: running._id };
        const place = await rowOf<Doc<"locations">>(
          ctx,
          "locations",
          args.warehouseId,
          args.locationId,
        );
        if (!place?.buildingId) return refused("PLACE_NOT_FOUND");
        if (place.status !== "ACTIVE")
          return refused("PLACE_NOT_IN_USE", { place: place.code });
        const count = await openCount(ctx, args.warehouseId, {
          buildingId: place.buildingId,
          scope: { kind: "PLACE", name: place.code },
          blind: (await stockRules(ctx, args.warehouseId)).blindCounts,
          still: false,
        });
        await addLines(ctx, count, [args.locationId]);
        return { documentId: count._id };
      },
    ),
});

/** Counts that run or wait for approval, the newest first. */
export const open = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockCounts" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const groups = await Promise.all(
      (["REVIEW", "OPEN"] as const).map((status) =>
        ctx.tenantDb
          .byIndex<Count>(
            "stockCounts",
            "by_orgId_buildingId_status_createdAt",
            [
              { field: "buildingId", value: args.buildingId },
              { field: "status", value: status },
            ],
          )
          .take(MAX_OPEN + 1, "desc"),
      ),
    );
    const person = peopleReader(ctx);
    return {
      items: await Promise.all(
        groups.flatMap((rows) =>
          rows.slice(0, MAX_OPEN).map((row) => countCard(row, person)),
        ),
      ),
      more: groups.some((rows) => rows.length > MAX_OPEN),
    };
  },
});

/** One count. Ask for one of its places while counting it. */
export const get = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    countId: v.id("stockCounts"),
    locationId: v.optional(v.id("locations")),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockCounts", id: (args) => args.countId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const count = await countOf(ctx, args);
    return count && countPage(ctx, count, args.locationId);
  },
});

export const closed = queryWithOrg({
  args: { ...buildingArgs, ...pageArgs },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockCounts" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const page = await ctx.tenantDb
      .byIndex<Count>("stockCounts", "by_orgId_buildingId_status_createdAt", [
        { field: "buildingId", value: args.buildingId },
        { field: "status", value: "DONE" },
      ])
      .page({
        limit: Math.min(Math.max(args.limit ?? 25, 1), 100),
        cursor: args.cursor,
        order: "desc",
      });
    const person = peopleReader(ctx);
    return {
      items: await Promise.all(page.page.map((row) => countCard(row, person))),
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/**
 * How many pallets stand here. The number of the system closes the place;
 * with any other one the pallets have to be marked, and it cannot be typed
 * again.
 */
export const enter = mutationWithOrg({
  args: { ...lineArgs, number: v.number() },
  returns: v.any(),
  permissionCode: CODE.stock.countStock,
  target: { table: "stockCounts", id: (args) => args.countId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.counts.enter",
      "stockCounts",
      async (ctx) => {
        const { number } = args;
        if (!Number.isInteger(number) || number < 0 || number > MAX_NUMBER)
          return refused("NUMBER_INVALID", { most: MAX_NUMBER }, "number");
        const at = await lineToCount(ctx, args);
        if ("written" in at) return at;
        const { count, line, place, code } = at;
        if (line.firstNumber !== undefined)
          return refused("MARK_THE_PALLETS", { place: code });
        const expected = expectedIn(place).map(
          ({ id }) => id as Id<"finishedGoodsPallets">,
        );
        if (number === expected.length)
          await saveLine(ctx, count, line, {
            expected,
            missing: [],
            found: [],
            firstNumber: number,
          });
        else
          await ctx.tenantDb.patch("stockCountLines", line._id, {
            firstNumber: number,
          });
        return { documentId: count._id };
      },
    ),
});

/** Which pallets are missing from a place, and which others stand there. */
export const mark = mutationWithOrg({
  args: {
    ...lineArgs,
    missing: v.array(v.id("finishedGoodsPallets")),
    found: v.array(v.id("finishedGoodsPallets")),
    /**
     * Every pallet that was scanned here, instead of `missing` and `found`:
     * the only way to mark a place whose number is still hidden.
     */
    seen: v.optional(v.array(v.id("finishedGoodsPallets"))),
    firstNumber: v.optional(v.number()),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.countStock,
  target: { table: "stockCounts", id: (args) => args.countId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.counts.mark", "stockCounts", async (ctx) => {
      if (args.reason !== undefined && !isCountReason(args.reason))
        return refused("REASON_UNKNOWN", undefined, "reason");
      const at = await lineToCount(ctx, args);
      if ("written" in at) return at;
      const { count, line, places, place, code } = at;
      if (!args.seen && numberHidden(count, line) && !(await mayApprove(ctx)))
        return refused("NUMBER_FIRST", { place: code });
      const expected = expectedIn(place).map(
        ({ id }) => id as Id<"finishedGoodsPallets">,
      );
      const { missing, found } = (
        args.seen
          ? marksOf(expected, args.seen)
          : {
              missing: [...new Set(args.missing)],
              found: [...new Set(args.found)],
            }
      ) as Pick<CountLine, "missing" | "found">;
      if (missing.length + found.length > MAX_PALLETS)
        return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS });
      if (
        missing.some((id) => !expected.includes(id)) ||
        found.some((id) => expected.includes(id))
      )
        return refused("PLACE_CHANGED_MEANWHILE", { place: code });
      for (const id of found) {
        const problem = await foundProblem(ctx, places, place, id);
        if (problem) return problem;
      }
      const full = roomProblem(place, missing, found);
      if (full) return full;
      const firstNumber = line.firstNumber ?? args.firstNumber;
      await saveLine(ctx, count, line, {
        expected,
        missing,
        found,
        ...(firstNumber === undefined ? {} : { firstNumber }),
        ...(args.reason === undefined ? {} : { reason: args.reason }),
      });
      return { documentId: count._id };
    }),
});

/** Sends places back to be counted once more. */
export const again = mutationWithOrg({
  args: { ...countArgs, locationIds: v.array(v.id("locations")) },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "stockCounts", id: (args) => args.countId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.counts.again",
      "stockCounts",
      async (ctx) => {
        const count = await countOf(ctx, args);
        if (!count) return refused("COUNT_NOT_FOUND");
        if (count.status !== "OPEN" && count.status !== "REVIEW")
          return refused("COUNT_CLOSED", { number: count.number });
        const wanted = new Set(args.locationIds);
        if (!wanted.size) return refused("NOTHING_TO_COUNT");
        if (wanted.size > MAX_ADDED)
          return refused("TOO_MANY_PLACES", { most: MAX_ADDED });
        const lines = (await linesOf(ctx, count._id)).filter(
          (line) => wanted.has(line.locationId) && line.status === "COUNTED",
        );
        if (lines.length !== wanted.size)
          return refused("PLACE_NOT_IN_COUNT", { number: count.number });
        for (const line of lines) {
          const place = await ctx.tenantDb.getX<Doc<"locations">>(
            "locations",
            line.locationId,
          );
          // The stock was corrected already; a new count can look again.
          if (!line.active && differs(line))
            return refused("CORRECTED_ALREADY", { place: place.code });
          const other = await countedElsewhere(ctx, line.locationId);
          if (other)
            return refused("IN_ANOTHER_COUNT", {
              place: place.code,
              number: other.number,
            });
        }
        for (const line of lines)
          await ctx.tenantDb.patch("stockCountLines", line._id, {
            status: "AGAIN",
            active: true,
            expected: [],
            missing: [],
            found: [],
            firstNumber: undefined,
            reason: undefined,
            countedAt: undefined,
            countedByUserId: undefined,
          });
        await ctx.tenantDb.patch("stockCounts", count._id, {
          status: "OPEN",
          counted: count.counted - lines.length,
          endedAt: undefined,
          endedByUserId: undefined,
          missing: undefined,
          found: undefined,
          ...stamp(ctx),
        });
        return { documentId: count._id };
      },
    ),
});

/**
 * Everything is counted. A count without differences is done; the others wait
 * for approval, except one place that needs nobody else's.
 */
export const finish = mutationWithOrg({
  args: countArgs,
  returns: v.any(),
  permissionCode: CODE.stock.countStock,
  target: { table: "stockCounts", id: (args) => args.countId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.counts.finish",
      "stockCounts",
      async (ctx) => {
        const count = await countOf(ctx, args);
        if (!count) return refused("COUNT_NOT_FOUND");
        if (count.status !== "OPEN")
          return refused("COUNT_NOT_OPEN", { number: count.number });
        const lines = await linesOf(ctx, count._id);
        const left = lines.filter(({ status }) => status !== "COUNTED").length;
        if (left) return refused("PLACES_LEFT", { left });
        const pending = toApprove(lines);
        for (const line of lines)
          if (line.active && !differs(line))
            await ctx.tenantDb.patch("stockCountLines", line._id, {
              active: false,
            });
        const alone =
          count.scope.kind === "PLACE" &&
          !(await stockRules(ctx, args.warehouseId)).secondApprover &&
          (await mayApprove(ctx));
        const waits = pending.length > 0 && !alone;
        await ctx.tenantDb.patch("stockCounts", count._id, {
          status: waits ? "REVIEW" : "DONE",
          endedAt: Date.now(),
          endedByUserId: ctx.tenant.actor._id,
          ...totalsOf(lines),
          ...stamp(ctx),
        });
        if (waits) return { documentId: count._id };
        if (!pending.length)
          return {
            documentId: count._id,
            event: {
              buildingId: count.buildingId,
              kind: "COUNTED",
              key:
                count.scope.kind === "PLACE"
                  ? "counts.placeAsListed"
                  : "counts.asListed",
              values: {
                number: count.number,
                place: count.scope.name ?? "",
                places: lines.length,
              },
            },
          };
        const reasonOf = (line: CountLine) => line.reason ?? "NOT_KNOWN";
        return {
          documentId: count._id,
          event: countedEvent(
            count,
            "placeCorrected",
            pending.map((line) => ({ reason: reasonOf(line) })),
            await postLines(ctx, count, pending, reasonOf),
          ),
        };
      },
    ),
});

/** Stops a count. What was corrected before stays corrected. */
export const cancel = mutationWithOrg({
  args: countArgs,
  returns: v.any(),
  permissionCode: CODE.stock.countStock,
  target: { table: "stockCounts", id: (args) => args.countId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.counts.cancel",
      "stockCounts",
      async (ctx) => {
        const count = await countOf(ctx, args);
        if (!count) return refused("COUNT_NOT_FOUND");
        if (count.status !== "OPEN")
          return refused("COUNT_NOT_OPEN", { number: count.number });
        const lines = await linesOf(ctx, count._id);
        for (const line of lines)
          if (line.active)
            await ctx.tenantDb.patch("stockCountLines", line._id, {
              active: false,
            });
        const corrected = lines.filter((line) => !line.active && differs(line));
        await ctx.tenantDb.patch("stockCounts", count._id, {
          status: corrected.length ? "DONE" : "CANCELLED",
          endedAt: Date.now(),
          endedByUserId: ctx.tenant.actor._id,
          ...(corrected.length ? totalsOf(corrected) : {}),
          ...stamp(ctx),
        });
        return { documentId: count._id };
      },
    ),
});

/**
 * Corrects the stock. A large count is corrected in several changes of whole
 * places: `left` says how many places still wait, and the same call with a
 * new request goes on with them.
 */
export const approve = mutationWithOrg({
  args: {
    ...countArgs,
    reasons: v.array(
      v.object({ locationId: v.id("locations"), reason: v.string() }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "stockCounts", id: (args) => args.countId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (
    ctx,
    args,
  ): Promise<
    StockOutcome & { readonly left?: number; readonly skipped?: number }
  > => {
    let more: { left: number; skipped: number } | undefined;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.counts.approve",
      "stockCounts",
      async (ctx) => {
        const count = await countOf(ctx, args);
        if (!count) return refused("COUNT_NOT_FOUND");
        if (count.status !== "REVIEW")
          return refused(
            count.status === "OPEN" ? "NOT_COUNTED_YET" : "COUNT_CLOSED",
            {
              number: count.number,
            },
          );
        const pending = toApprove(await linesOf(ctx, count._id));
        const { own, allowed } = await ownCount(ctx, count, pending);
        if (!allowed) return refused("OWN_COUNT");
        const reasons = new Map<string, string>(
          args.reasons.map(({ locationId, reason }) => [locationId, reason]),
        );
        const reasonOf = (line: CountLine) =>
          reasons.get(line.locationId) ?? line.reason ?? "";
        const without = pending.filter((line) => !reasonOf(line)).length;
        if (without) return refused("REASONS_NEEDED", { left: without });
        if (pending.some((line) => !isCountReason(reasonOf(line))))
          return refused("REASON_UNKNOWN", undefined, "reasons");
        const part = nextPart(pending, {
          pallets: MAX_PALLETS,
          places: MAX_PLACES,
        });
        const left = pending.length - part.length;
        await ctx.tenantDb.patch("stockCounts", count._id, {
          ...(left ? {} : { status: "DONE" as const }),
          approvedByUserId: ctx.tenant.actor._id,
          // Every part changes this, so parts are undone from the last one.
          endedAt: Date.now(),
          ...stamp(ctx),
        });
        const posted = await postLines(ctx, count, part, reasonOf);
        more = { left, skipped: posted.skipped };
        return {
          documentId: count._id,
          event: countedEvent(
            count,
            own ? "approvedOwn" : "approved",
            part.map((line) => ({ reason: reasonOf(line) })),
            posted,
          ),
        };
      },
    );
    return outcome.written ? { ...outcome, ...more } : outcome;
  },
});
