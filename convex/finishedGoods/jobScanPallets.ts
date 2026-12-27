/**
 * A job is on paper sheets or on pallets, never on both, or it would be
 * counted twice. These keep a sheet out when its number is a job on pallets;
 * `convex/stock/jobs.ts` keeps a job out when its number has sheets here.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { palletJobByNumber } from "../lib/palletJobs";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { numberKey } from "../model/stock/packJobs";
import { failure } from "./commands";
import { sheetsSwitchedOff } from "../lib/sheetsSwitch";

type Ticket = Pick<Doc<"finishedGoodsJobScans">, "factoryOrder">;

const keyOf = (ticket: Ticket) => numberKey(ticket.factoryOrder);

/**
 * Whoever brings in a new paper sheet asks this first: the warehouse may take
 * none any more, and a job that is on pallets has no sheet.
 */
export async function newSheetRefusal(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  tickets: readonly Ticket[],
) {
  return (await sheetsSwitchedOff(ctx.tenantDb, warehouseId))
    ? failure("SHEETS_ARE_OFF")
    : palletJobRefusal(ctx, warehouseId, tickets);
}

/** Names the first sheet whose job is on pallets. */
export async function palletJobRefusal(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  tickets: readonly Ticket[],
) {
  // A job often has many sheets: one look for all of them.
  const numbers = [...new Set(tickets.map(keyOf))];
  const jobs = await Promise.all(
    numbers.map((number) =>
      palletJobByNumber(ctx.tenantDb, warehouseId, number),
    ),
  );
  const onPallets = new Set(numbers.filter((_, i) => jobs[i] !== null));
  const index = tickets.findIndex((ticket) => onPallets.has(keyOf(ticket)));
  return index < 0
    ? null
    : failure("JOB_ON_PALLETS", `items.${index}.factoryOrder`);
}

/** A sheet may keep the number it has, so its other fields stay correctable. */
export const renumberRefusal = async (
  ctx: TenantFunctionContext,
  before: Doc<"finishedGoodsJobScans">,
  factoryOrder: string,
) =>
  numberKey(factoryOrder) !== numberKey(before.factoryOrder) &&
  (await palletJobByNumber(ctx.tenantDb, before.warehouseId, factoryOrder))
    ? failure("JOB_ON_PALLETS", "factoryOrder")
    : null;
