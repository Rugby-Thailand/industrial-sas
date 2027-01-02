/**
 * The question about a delivery and the notes in the customer's chat, seen from
 * the stock: when one is wanted, what the page of a sending says about it, and
 * who looks at it after a change. The chat's side is in
 * `customerLine/deliveries.ts`. Registers no functions.
 */
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  chatToAsk,
  mayHaveArrived,
  primaryConnection,
  questionAbout,
} from "../customerLine";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { asksAt } from "../model/stock/question";
import { customerIdOf, floorReader } from "./customerFloor";
import { trucksOf } from "./dayChecksRules";
import { changesOf, type RecordedChange } from "./recorder";

type Dispatch = Doc<"stockDispatches">;

/** Whether customers are asked at all about a sending like this. */
const isOn = async (
  ctx: TenantFunctionContext,
  { warehouseId, to }: Dispatch,
) =>
  (await trucksOf(ctx, warehouseId)).ask &&
  (await floorReader(ctx, warehouseId).arrival(to)) !== "off";

const timeOf = (ctx: TenantFunctionContext, row: Dispatch) =>
  asksAt(
    {
      deliveredAt: row.deliveredAt ?? null,
      expectedAt: row.expectedAt ?? null,
    },
    ctx.tenant.organization.settings.timezone,
  );

/**
 * When the customer is asked, if it is their turn now: it was delivered, or
 * should be there. Null: not now, or not any more.
 */
export async function askTime(
  ctx: TenantFunctionContext,
  row: Dispatch,
  now: number,
): Promise<number | null> {
  const { undoneAt, arrival, deliveredAt, expectedAt = Infinity } = row;
  const isTime = deliveredAt !== undefined || expectedAt <= now;
  return undoneAt === undefined && !arrival && isTime && (await isOn(ctx, row))
    ? timeOf(ctx, row)
    : null;
}

/** What the chat has of a sending changed with this. */
const TOLD = ["undoneAt", "arrival", "deliveredAt", "expectedAt"] as const;

/**
 * Looks at the customer's chat right after a truck left, was delivered or was
 * taken back, in a change of its own: the work on the floor never waits for a
 * chat. It looks again when a truck should be there. Costs one read, and that
 * only for a sending, as long as the business has no LINE account.
 */
export async function followRoad(
  ctx: TenantFunctionContext,
  changes: readonly RecordedChange[],
) {
  const told = changesOf<Dispatch>(changes, "stockDispatches").filter(
    ({ before, after }) =>
      customerIdOf(after.to) &&
      (!before || TOLD.some((field) => before[field] !== after[field])),
  );
  if (!told.length || !ctx.scheduler || !(await primaryConnection(ctx))) return;
  const { follow } = internal.stock.asking;
  for (const { before, after } of told) {
    const sending = {
      orgId: ctx.tenant.organization._id,
      dispatchId: after._id,
    };
    await ctx.scheduler.runAfter(0, follow, sending);
    const { expectedAt, undoneAt } = after;
    if (
      expectedAt !== undefined &&
      undoneAt === undefined &&
      expectedAt !== before?.expectedAt
    )
      await ctx.scheduler.runAt(expectedAt, follow, sending);
  }
}

/**
 * Whether the customer is asked in LINE, for the page of a sending. Null:
 * nobody asks here, or it was said what arrived. Without a chat, or when LINE
 * refused it, somebody has to call.
 */
export async function questionView(ctx: TenantFunctionContext, row: Dispatch) {
  const customerId = customerIdOf(row.to);
  if (row.arrival || !(await isOn(ctx, row))) return null;
  const question = await questionAbout(ctx.tenantDb, row._id);
  if (question?.state === "SENT")
    return { state: "ASKED" as const, at: question.finishedAt ?? question.at };
  if (question?.state === "WAITING")
    return { state: "ASKS" as const, at: question.leavesAt };
  if (question && mayHaveArrived(question))
    return { state: "NOT_SURE" as const, at: null };
  // Delivered before somebody switched it on: nobody asks by itself any more.
  return question?.state !== "FAILED" &&
    row.deliveredAt === undefined &&
    customerId &&
    (await chatToAsk(ctx, customerId))
    ? { state: "ASKS" as const, at: timeOf(ctx, row) }
    : { state: "NOT_ASKED" as const, at: null };
}
