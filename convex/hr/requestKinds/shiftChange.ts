import type { Doc } from "../../_generated/dataModel";
import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import { datesInRange } from "../../model/hr/calendar";
import { overlappingRequests } from "../requestSettings";
import { shiftSnapshot } from "../shiftSnapshots";
import {
  fail,
  isRefusal,
  livePlan,
  orgClock,
  type Employee,
  type Refusal,
} from "../shared";
import { rangeRefusal } from "./range";
import {
  applyRoster,
  planLock,
  undoRoster,
  type RosterCell,
} from "./rosterEffects";
import type { DetailsOf, RequestKindHandler } from "./types";

const MAX_DAYS = 31;

/** The requested shift on each working date; days off stay off. */
async function cellsOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  details: DetailsOf<"SHIFT_CHANGE">,
  offset: number,
): Promise<Refusal | readonly RosterCell[]> {
  const shift = await ctx.tenantDb.get<Doc<"hrShifts">>(
    "hrShifts",
    details.shiftId,
  );
  if (
    shift === null ||
    shift.warehouseId !== employee.warehouseId ||
    shift.status !== "ACTIVE"
  )
    return fail("SHIFT_UNAVAILABLE", "shiftId");
  const cells: RosterCell[] = [];
  for (const date of datesInRange(details.from, details.to)) {
    const plan = await livePlan(ctx, employee, date, offset);
    if (plan.kind !== "SCHEDULED") continue;
    const locked = await planLock(ctx, employee, date, offset);
    if (locked !== null) return fail(locked, "from");
    if (plan.roster?.shiftId === shift._id) continue;
    const snapshot = shiftSnapshot(shift, date);
    if (snapshot === null) return fail("SHIFT_UNAVAILABLE", "shiftId");
    cells.push({ employee, date, target: { kind: "SHIFT", shift: snapshot } });
  }
  return cells.length === 0 ? fail("SHIFT_CHANGE_NO_DATES", "from") : cells;
}

export const shiftChange: RequestKindHandler<"SHIFT_CHANGE"> = {
  validate: async (ctx, { employee, details, clock, currentRequestId }) => {
    const { from, to } = details;
    const range = rangeRefusal(from, to, MAX_DAYS);
    if (range) return range;
    const cells = await cellsOf(ctx, employee, details, clock.offset);
    if (isRefusal(cells)) return cells;
    const open = await overlappingRequests(
      ctx,
      employee._id,
      "SHIFT_CHANGE",
      from,
      to,
      MAX_DAYS,
      currentRequestId,
    );
    // An approved change is already the plan; only undecided ones collide.
    if (open.some((row) => row.status !== "APPROVED"))
      return fail("REQUEST_OVERLAP", "from");
    return { details, fromDate: from, toDate: to };
  },
  onApproved: async (ctx, request, employee) => {
    const clock = orgClock(ctx);
    if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
    if (request.details.kind !== "SHIFT_CHANGE") return fail("NOT_FOUND");
    const cells = await cellsOf(ctx, employee, request.details, clock.offset);
    return isRefusal(cells)
      ? cells
      : await applyRoster(ctx, request, cells, clock.offset);
  },
  onCancelled: async (ctx, request) => {
    const clock = orgClock(ctx);
    return clock === null
      ? fail("TIMEZONE_UNSUPPORTED")
      : await undoRoster(ctx, request, clock.offset);
  },
};
