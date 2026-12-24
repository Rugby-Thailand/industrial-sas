/** Problems people report about a pallet or a place, until somebody settles them. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isProblemReason } from "../model/stock/reasons";
import { stockCommand } from "./command";
import { isRefusal, palletsHere, placeHere, typed } from "./handlingPallets";
import { pageSize } from "./historyEntries";
import { alsoAbout } from "./historyLinks";
import { holdsOneOf, WORK_RIGHTS } from "./historyUndo";
import { openPlaces } from "./places";
import { problemViews } from "./problemsView";
import {
  buildingArgs,
  buildingOf,
  MAX_NOTE,
  nextNumbers,
  ofWarehouse,
  refused,
  rowOf,
  writeArgs,
} from "./shared";

const TABLE = "stockProblems";
type Problem = Doc<"stockProblems">;

/** Anybody who works with the stock may say that something is wrong. */
export const report = mutationWithOrg({
  args: {
    ...buildingArgs,
    ...writeArgs,
    /** One of `PROBLEM_REASONS`. */
    reason: v.string(),
    palletId: v.optional(v.id("finishedGoodsPallets")),
    locationId: v.optional(v.id("locations")),
    text: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    const { palletId, locationId, reason, warehouseId, buildingId } = args;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.problems.report",
      TABLE,
      async (inner) => {
        if (!(await holdsOneOf(inner, WORK_RIGHTS)))
          return refused("NOT_ALLOWED");
        if (!isProblemReason(reason))
          return refused("REASON_NEEDED", undefined, "reason");
        const text = typed(args.text, MAX_NOTE);
        if (args.text?.trim() && !text)
          return refused("TEXT_TOO_LONG", undefined, "text");
        if (!palletId && !locationId) return refused("NOTHING_CHOSEN");
        if (!(await buildingOf(inner, args)))
          return refused("BUILDING_NOT_FOUND");
        const places = openPlaces(inner, warehouseId);
        const here = palletId
          ? await palletsHere(inner, args, [palletId], places)
          : [];
        if (isRefusal(here)) return here;
        const open = locationId
          ? await placeHere(places, locationId, buildingId)
          : null;
        if (open && isRefusal(open)) return open;
        const [number] = await nextNumbers(inner, warehouseId, "PROBLEM");
        const id = await inner.tenantDb.insert(TABLE, {
          warehouseId,
          buildingId,
          number: number!,
          status: "OPEN",
          reason,
          ...(palletId ? { palletId } : {}),
          ...(locationId ? { locationId } : {}),
          ...(text ? { text } : {}),
          ...created(inner),
        });
        return {
          documentId: id,
          event: {
            buildingId,
            kind: "SETTINGS",
            key: "pallets.reported",
            values: {
              number: number!,
              pallet: here[0]?.pallet.code ?? "",
              place: open?.place.code ?? "",
              note: text ?? "",
            },
            reason,
          },
        };
      },
    );
    return alsoAbout(ctx, outcome, {
      pallets: palletId ? [palletId] : [],
      places: locationId ? [locationId] : [],
    });
  },
});

export const settle = mutationWithOrg({
  args: {
    ...writeArgs,
    problemId: v.id("stockProblems"),
    note: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: TABLE, id: (args) => args.problemId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    const problem = await rowOf<Problem>(
      ctx,
      TABLE,
      args.warehouseId,
      args.problemId,
    );
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.problems.settle",
      TABLE,
      async (inner) => {
        if (!problem) return refused("PROBLEM_NOT_FOUND");
        const { number } = problem;
        if (problem.status !== "OPEN")
          return refused("PROBLEM_SETTLED", { number });
        const note = typed(args.note, MAX_NOTE);
        if (args.note?.trim() && !note)
          return refused("TEXT_TOO_LONG", undefined, "note");
        await inner.tenantDb.patch(TABLE, problem._id, {
          status: "SETTLED",
          settledAt: Date.now(),
          settledByUserId: inner.tenant.actor._id,
          ...(note ? { settledNote: note } : {}),
          ...stamp(inner),
        });
        return {
          documentId: problem._id,
          event: {
            buildingId: problem.buildingId,
            kind: "SETTINGS",
            key: "pallets.settled",
            values: { number, note: note ?? "" },
            reason: problem.reason,
          },
        };
      },
    );
    return alsoAbout(ctx, outcome, {
      pallets: problem?.palletId ? [problem.palletId] : [],
      places: problem?.locationId ? [problem.locationId] : [],
    });
  },
});

/** Open problems, or the settled ones with the newest first. */
export const list = queryWithOrg({
  args: {
    ...buildingArgs,
    closed: v.optional(v.boolean()),
    /** Only this one, while it is open. */
    problemId: v.optional(v.id(TABLE)),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return { items: [], cursor: null };
    if (args.problemId) {
      const { warehouseId, problemId, buildingId } = args;
      const one = await rowOf<Problem>(ctx, TABLE, warehouseId, problemId);
      const isOpen = one?.status === "OPEN" && one.buildingId === buildingId;
      return {
        items: isOpen ? await problemViews(ctx, [one]) : [],
        cursor: null,
      };
    }
    const page = await ctx.tenantDb
      .byIndex<Problem>(TABLE, "by_orgId_buildingId_status", [
        { field: "buildingId", value: args.buildingId },
        { field: "status", value: args.closed ? "SETTLED" : "OPEN" },
      ])
      .page({
        limit: pageSize(args.limit),
        cursor: args.cursor,
        order: "desc",
      });
    return {
      items: await problemViews(ctx, page.page),
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});
