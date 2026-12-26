import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import { isIsoDate } from "../../model/hr/calendar";
import { overlappingRequests } from "../requestSettings";
import {
  employeeRosterRowsInRange,
  fail,
  isRefusal,
  livePlan,
  orgClock,
  type Employee,
  type Refusal,
} from "../shared";
import {
  applyRoster,
  planLock,
  undoRoster,
  type RosterCell,
  type RosterTarget,
} from "./rosterEffects";
import type { DetailsOf, RequestKindHandler } from "./types";

const colleagueOf = (
  ctx: TenantFunctionContext,
  details: DetailsOf<"SHIFT_SWAP">,
) => ctx.tenantDb.get<Employee>("hrEmployees", details.colleagueEmployeeId);

/** What an employee works that date, in a form the other can take over. */
export async function heldBy(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: string,
  offset: number,
): Promise<Refusal | RosterTarget> {
  const locked = await planLock(ctx, employee, date, offset);
  if (locked !== null) return fail(locked, "date");
  const plan = await livePlan(ctx, employee, date, offset);
  if (plan.kind === "NONWORKING")
    return plan.reason === "HOLIDAY" || plan.reason === "NO_SCHEDULE"
      ? fail("SWAP_DATE_NOT_WORKABLE", "date")
      : { kind: "OFF" };
  const row = (
    await employeeRosterRowsInRange(ctx, employee._id, date, date)
  ).get(date);
  // Weekly-schedule hours belong to one person; only a named shift moves.
  return plan.roster === undefined || row?.shift === undefined
    ? fail("SWAP_SHIFT_REQUIRED", "date")
    : { kind: "SHIFT", shift: row.shift };
}

async function cellsOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  details: DetailsOf<"SHIFT_SWAP">,
  offset: number,
): Promise<Refusal | readonly RosterCell[]> {
  const colleague = await colleagueOf(ctx, details);
  if (
    colleague === null ||
    colleague._id === employee._id ||
    colleague.status !== "ACTIVE" ||
    colleague.warehouseId !== employee.warehouseId
  )
    return fail("COLLEAGUE_INVALID", "colleagueEmployeeId");
  const { date } = details;
  const own = await heldBy(ctx, employee, date, offset);
  if (isRefusal(own)) return own;
  const theirs = await heldBy(ctx, colleague, date, offset);
  if (isRefusal(theirs)) return theirs;
  if (own.kind === theirs.kind && own.shift?.shiftId === theirs.shift?.shiftId)
    return fail("SWAP_SAME_SHIFT", "colleagueEmployeeId");
  return [
    { employee, date, target: theirs },
    { employee: colleague, date, target: own },
  ];
}

/** What the two cells hold now, so approval swaps what was agreed. */
const heldKey = (cells: readonly RosterCell[]) =>
  cells
    .map(({ target }) =>
      target.kind === "SHIFT" ? `SHIFT:${target.shift?.shiftId}` : target.kind,
    )
    .join("|");

/** The colleague agrees as the first approval step (see `counterparty`). */
export const shiftSwap: RequestKindHandler<"SHIFT_SWAP"> = {
  counterparty: colleagueOf,
  validate: async (ctx, { employee, details, clock, currentRequestId }) => {
    const { date } = details;
    if (!isIsoDate(date)) return fail("DATE_INVALID", "date");
    const cells = await cellsOf(ctx, employee, details, clock.offset);
    if (isRefusal(cells)) return cells;
    const open = await overlappingRequests(
      ctx,
      employee._id,
      "SHIFT_SWAP",
      date,
      date,
      0,
      currentRequestId,
    );
    if (open.some((row) => row.status !== "APPROVED"))
      return fail("REQUEST_OVERLAP", "date");
    // The colleague's own swap that day would move the same shift.
    const theirs = await overlappingRequests(
      ctx,
      details.colleagueEmployeeId,
      "SHIFT_SWAP",
      date,
      date,
      0,
      currentRequestId,
    );
    if (theirs.some((row) => row.status !== "APPROVED"))
      return fail("REQUEST_OVERLAP", "colleagueEmployeeId");
    return {
      details: { ...details, held: heldKey(cells) },
      fromDate: date,
      toDate: date,
    };
  },
  onApproved: async (ctx, request, employee) => {
    const clock = orgClock(ctx);
    if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
    if (request.details.kind !== "SHIFT_SWAP") return fail("NOT_FOUND");
    const cells = await cellsOf(ctx, employee, request.details, clock.offset);
    if (isRefusal(cells)) return cells;
    if (
      request.details.held !== undefined &&
      request.details.held !== heldKey(cells)
    )
      return fail("SWAP_STALE", "date");
    return await applyRoster(ctx, request, cells, clock.offset);
  },
  onCancelled: async (ctx, request) => {
    const clock = orgClock(ctx);
    return clock === null
      ? fail("TIMEZONE_UNSUPPORTED")
      : await undoRoster(ctx, request, clock.offset);
  },
};
