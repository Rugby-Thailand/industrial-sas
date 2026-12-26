/** Repeating shift cycles that write ordinary roster assignments. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { datesInRange, isIsoDate, type IsoDate } from "../model/hr/calendar";
import { MAX_ROSTER_CELLS, MAX_ROSTER_EMPLOYEES } from "../model/hr/roster";
import { MAX_PATTERN_SLOTS, patternIndex } from "../model/hr/shiftOptions";
import { assignCells, cellChanges, type RosterTarget } from "./rosterAssign";
import {
  diff,
  fail,
  hrCommand,
  isRefusal,
  siteOf,
  siteScope,
  type Refusal,
} from "./shared";
import { shiftSnapshot } from "./shiftSnapshots";

const MAX_PATTERNS = 99;
/** Two months of dates; a longer roster is applied again later. */
const MAX_APPLY_DAYS = 62;
type Pattern = Doc<"hrShiftPatterns">;
type Shift = Doc<"hrShifts">;

const sitePatterns = async (ctx: TenantFunctionContext, siteId: string) =>
  await ctx.tenantDb
    .byIndex<Pattern>("hrShiftPatterns", "by_orgId_warehouseId_nameKey", [
      { field: "warehouseId", value: siteId },
    ])
    .all(MAX_PATTERNS);

/** Each slot's shift, or a refusal when one cannot be rostered any more. */
async function slotShifts(
  ctx: TenantFunctionContext,
  siteId: string,
  slots: Pattern["slots"],
): Promise<Refusal | readonly (Shift | null)[]> {
  const shifts = new Map<string, Shift>();
  for (const id of new Set(slots.flatMap((slot) => slot.shiftId ?? []))) {
    const shift = await ctx.tenantDb.get<Shift>("hrShifts", id);
    if (shift === null || shift.warehouseId !== siteId)
      return fail("NOT_FOUND", "slots");
    if (shift.status !== "ACTIVE") return fail("SHIFT_INACTIVE", "slots");
    shifts.set(id, shift);
  }
  return slots.map((slot) =>
    slot.shiftId === undefined ? null : shifts.get(slot.shiftId)!,
  );
}

export const list = queryWithOrg({
  args: { warehouseId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrShiftPatterns" },
  handler: async (ctx, args) => {
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    return {
      ok: true as const,
      items: (await sitePatterns(ctx, site._id)).map((pattern) => ({
        id: pattern._id,
        name: pattern.name,
        status: pattern.status,
        slots: pattern.slots,
        version: pattern.version,
      })),
    };
  },
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    patternId: v.optional(v.id("hrShiftPatterns")),
    expectedVersion: v.number(),
    name: v.string(),
    status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
    slots: v.array(v.object({ shiftId: v.optional(v.id("hrShifts")) })),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrShiftPatterns", id: (args) => args.patternId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.shiftPattern.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrShiftPatterns",
      warehouseId: args.warehouseId,
      run: async () => {
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
        const name = args.name.trim();
        if (name.length < 1 || name.length > 120)
          return fail("PATTERN_NAME_INVALID", "name");
        if (
          args.slots.length < 1 ||
          args.slots.length > MAX_PATTERN_SLOTS ||
          args.slots.every((slot) => slot.shiftId === undefined)
        )
          return fail("PATTERN_SLOTS_INVALID", "slots");
        const shifts = await slotShifts(ctx, site._id, args.slots);
        if (isRefusal(shifts)) return shifts;
        const patterns = await sitePatterns(ctx, site._id);
        const before =
          args.patternId === undefined
            ? null
            : patterns.find((pattern) => pattern._id === args.patternId);
        if (before === undefined) return fail("NOT_FOUND", "patternId");
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("PATTERN_STALE");
        const nameKey = name.toLocaleLowerCase("en");
        if (
          patterns.some(
            (pattern) =>
              pattern.nameKey === nameKey && pattern._id !== before?._id,
          )
        )
          return fail("PATTERN_NAME_TAKEN", "name");
        if (before === null && patterns.length >= MAX_PATTERNS)
          return fail("LIMIT_EXCEEDED");
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = {
          name,
          nameKey,
          status: args.status,
          slots: args.slots,
        };
        const audit = { updatedAt: now, updatedByUserId: actor };
        let id: string;
        if (before === null)
          id = await ctx.tenantDb.insert("hrShiftPatterns", {
            warehouseId: site._id,
            ...fields,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            ...audit,
          });
        else {
          id = before._id;
          await ctx.tenantDb.patch("hrShiftPatterns", before._id, {
            ...fields,
            version: before.version + 1,
            ...audit,
          });
        }
        const shown = (slots: Pattern["slots"]) =>
          slots.map((slot) => slot.shiftId ?? "OFF").join(",");
        return {
          documentId: id,
          warehouseId: site._id,
          changes: diff(
            before === null
              ? null
              : {
                  name: before.name,
                  status: before.status,
                  slots: shown(before.slots),
                },
            { name, status: args.status, slots: shown(args.slots) },
          ),
        };
      },
    }),
});

/**
 * Roster employees with a pattern. Slot 1 falls on `anchorDate`; an
 * employee's `shiftBy` starts them that many days further into the cycle,
 * so teams can rotate against each other. A shift whose periods leave out a
 * date gives a day off. The result is ordinary assignments: editing the
 * pattern later changes nothing already rostered.
 */
export const apply = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    patternId: v.id("hrShiftPatterns"),
    expectedVersion: v.number(),
    anchorDate: v.string(),
    from: v.string(),
    to: v.string(),
    employees: v.array(
      v.object({ employeeId: v.id("hrEmployees"), shiftBy: v.number() }),
    ),
    /** REFUSE changes nothing when any date is locked; SKIP leaves it out. */
    locked: v.union(v.literal("REFUSE"), v.literal("SKIP")),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrRosterAssignments" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.shiftPattern.apply",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrRosterAssignments",
      warehouseId: args.warehouseId,
      run: async () => {
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
        if (
          !isIsoDate(args.anchorDate) ||
          !isIsoDate(args.from) ||
          !isIsoDate(args.to) ||
          args.to < args.from
        )
          return fail("DATE_INVALID", "from");
        const dates = datesInRange(args.from, args.to);
        const ids = new Set(args.employees.map(({ employeeId }) => employeeId));
        if (
          dates.length > MAX_APPLY_DAYS ||
          ids.size < 1 ||
          ids.size !== args.employees.length ||
          ids.size > MAX_ROSTER_EMPLOYEES ||
          ids.size * dates.length > MAX_ROSTER_CELLS ||
          args.employees.some(({ shiftBy }) => !Number.isSafeInteger(shiftBy))
        )
          return fail("ROSTER_SELECTION_INVALID", "employees");
        const pattern = await ctx.tenantDb.get<Pattern>(
          "hrShiftPatterns",
          args.patternId,
        );
        if (pattern === null || pattern.warehouseId !== site._id)
          return fail("NOT_FOUND", "patternId");
        if (pattern.version !== args.expectedVersion)
          return fail("PATTERN_STALE");
        if (pattern.status !== "ACTIVE") return fail("PATTERN_INACTIVE");
        const shifts = await slotShifts(ctx, site._id, pattern.slots);
        if (isRefusal(shifts)) return shifts;
        const targetOn = (date: IsoDate, shiftBy: number): RosterTarget => {
          const shift =
            shifts[
              patternIndex(shifts.length, args.anchorDate, date, shiftBy)
            ]!;
          const snapshot = shift === null ? null : shiftSnapshot(shift, date);
          return snapshot === null
            ? { kind: "OFF" }
            : { kind: "SHIFT", shift: snapshot };
        };
        const result = await assignCells(ctx, {
          siteId: site._id,
          dates,
          skipLocked: args.locked === "SKIP",
          cells: args.employees.flatMap(({ employeeId, shiftBy }) =>
            dates.map((date) => ({
              employeeId,
              date,
              target: targetOn(date, shiftBy),
            })),
          ),
        });
        if (isRefusal(result)) return result;
        return {
          documentId: result.firstId,
          warehouseId: site._id,
          extra: {
            assigned: result.cells.length,
            skipped: result.skipped.length,
            skippedCells: result.skipped.slice(0, 100),
          },
          changes: [
            { field: "pattern", to: `${pattern.name}@${pattern.version}` },
            { field: "cells", to: String(result.cells.length) },
            { field: "skipped", to: String(result.skipped.length) },
            ...cellChanges(result.cells),
          ],
        };
      },
    }),
});
