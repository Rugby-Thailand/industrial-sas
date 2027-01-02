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
  mayTakeBack,
  primaryConnection,
  questionAbout,
} from "../customerLine";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { asksAt } from "../model/stock/question";
import { customerIdOf, floorReader } from "./customerFloor";
import { trucksOf } from "./dayChecksRules";
import { changesOf, type RecordedChange } from "./recorder";

type Dispatch = Doc<"stockDispatches">;

/**
 * Whether the customer is asked about this sending. `null`: nobody is asked
 * here. `false`: it left before somebody switched that on, so never.
 */
async function isAskedAbout(
  ctx: TenantFunctionContext,
  { warehouseId, to, sentAt }: Dispatch,
): Promise<boolean | null> {
  const { askSince } = await trucksOf(ctx, warehouseId);
  return askSince === undefined ||
    (await floorReader(ctx, warehouseId).arrival(to)) === "off"
    ? null
    : sentAt >= askSince;
}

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
  return undoneAt === undefined &&
    !arrival &&
    isTime &&
    (await isAskedAbout(ctx, row))
    ? timeOf(ctx, row)
    : null;
}

/** What the chat has of a sending changed with this. */
const TOLD = ["undoneAt", "arrival", "deliveredAt", "expectedAt"] as const;

/**
 * Looks at the customer's chat right after a truck left, was delivered or was
 * taken back, in a change of its own: the work on the floor never waits for a
 * chat. It looks again when a truck should be there, also when there is no
 * LINE account yet: the page of the sending says so from the day there is one.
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
  if (!told.length || !ctx.scheduler) return;
  const { follow } = internal.stock.asking;
  const hasLine = (await primaryConnection(ctx)) !== null;
  for (const { before, after } of told) {
    const sending = {
      orgId: ctx.tenant.organization._id,
      dispatchId: after._id,
    };
    if (hasLine) await ctx.scheduler.runAfter(0, follow, sending);
    const { expectedAt, undoneAt } = after;
    if (
      expectedAt !== undefined &&
      undoneAt === undefined &&
      expectedAt !== before?.expectedAt &&
      (await isAskedAbout(ctx, after))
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
  const asks = await isAskedAbout(ctx, row);
  if (row.arrival || asks === null) return null;
  const question = await questionAbout(ctx.tenantDb, row._id);
  if (question?.state === "SENT")
    return { state: "ASKED" as const, at: question.finishedAt ?? question.at };
  if (question?.state === "WAITING" && asks)
    return { state: "ASKS" as const, at: question.leavesAt };
  // One that waited when it was switched off does not leave any more.
  if (question && mayHaveArrived(question) && !mayTakeBack(question))
    return { state: "NOT_SURE" as const, at: null };
  // Delivered before they had a chat: nobody asks by itself any more.
  return asks &&
    question?.state !== "FAILED" &&
    row.deliveredAt === undefined &&
    customerId &&
    (await chatToAsk(ctx, customerId))
    ? { state: "ASKS" as const, at: timeOf(ctx, row) }
    : { state: "NOT_ASKED" as const, at: null };
}
