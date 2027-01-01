/**
 * How much one customer may owe. Only the Price approver opens and sets it.
 * Who sees prices learns of it in the question of an order that goes over it
 * (`ordersSums.ts`).
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  createMasterDataRow,
  replayTenantWriteIfPresent,
} from "../lib/masterDataStore";
import { memoizeLookup } from "../lib/tenantContextLookups";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  refusal,
  writeContextOf,
  writeOutcomeValidator,
  written,
} from "../lib/writeEnvelope";
import { CODE } from "../model/authorization/featureRegistry";
import { judgeOrder, readOrderContent, writeOrder } from "./ordersContent";
import {
  atWork,
  loadOrderVersion,
  saveOrder,
  type Order,
} from "./ordersShared";
import { creditLimits, customerCredit, owedBy } from "./ordersSums";
import { defined, wholeNumber } from "./shared";

/** The largest sum one order may have (`quotationMoney`). */
const MAX_LIMIT = 1_000_000_000_000;
/** Changes of the limit one answer lists. */
const MAX_CHANGES = 50;
/** Orders of the customer that are asked again at once, the newest. */
const MAX_ASKED_AGAIN = 10;

export const get = queryWithOrg({
  permissionCode: CODE.quotations.approvePrice,
  target: { table: "salesCreditLimits" },
  args: { customerId: v.id("customers") },
  returns: v.union(
    v.null(),
    v.object({
      /** `null`: no limit, so nothing is asked. */
      limitSatang: v.union(v.number(), v.null()),
      /** Send it back as `expectedVersion`. 0 before anybody set one. */
      version: v.number(),
      /** What counts now: confirmed orders that are not closed, with VAT. */
      owedSatang: v.number(),
      orders: v.number(),
      /** There are more orders than were added up. */
      more: v.boolean(),
      /** The newest first. */
      changes: v.array(
        v.object({
          limitSatang: v.union(v.number(), v.null()),
          by: v.string(),
          at: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const customer = await ctx.tenantDb.get<Doc<"customers">>(
      "customers",
      customerId,
    );
    if (customer === null) return null;
    const [rows, owed] = await Promise.all([
      creditLimits(ctx, customerId, MAX_CHANGES),
      owedBy(ctx, customerId),
    ]);
    const nameOf = memoizeLookup(
      async (id: string) => (await ctx.members.displayName(id)) ?? "—",
    );
    return {
      limitSatang: rows[0]?.limitSatang ?? null,
      version: rows[0]?.no ?? 0,
      ...owed,
      changes: await Promise.all(
        rows.map(async ({ limitSatang, byUserId, at }) => ({
          limitSatang: limitSatang ?? null,
          by: await nameOf(byUserId),
          at,
        })),
      ),
    };
  },
});

/** Sets it, changes it, or takes it away. Orders that are checked follow. */
export const set = mutationWithOrg({
  permissionCode: CODE.quotations.approvePrice,
  target: { table: "salesCreditLimits" },
  args: {
    requestId: v.string(),
    customerId: v.id("customers"),
    /** `null`: no limit any more. 0 asks about every order. */
    limitSatang: v.union(v.number(), v.null()),
    expectedVersion: v.number(),
  },
  returns: writeOutcomeValidator,
  handler: async (ctx, args) => {
    const context = writeContextOf(ctx, {
      table: "salesCreditLimits",
      operation: "sales.creditLimits.set",
      requestId: args.requestId,
    });
    const replay = await replayTenantWriteIfPresent({
      ...context,
      fingerprint: args,
    });
    if (!replay.ok) return refusal(replay.error);
    if (replay.value) return written({ ...replay.value, replayed: true });
    const { customerId, limitSatang, expectedVersion } = args;
    if (limitSatang !== null && !wholeNumber(limitSatang, 0, MAX_LIMIT))
      return refusal({ code: "FIELD_INVALID", field: "limitSatang" });
    const customer = await ctx.tenantDb.get<Doc<"customers">>(
      "customers",
      customerId,
    );
    if (customer === null)
      return refusal({ code: "FIELD_INVALID", field: "customerId" });
    const [current] = await creditLimits(ctx, customerId);
    if ((current?.no ?? 0) !== expectedVersion)
      return refusal({ code: "VERSION_CONFLICT" });
    const saved = await createMasterDataRow({
      ...context,
      fingerprint: args,
      uniqueness: [],
      document: defined({
        customerId,
        no: expectedVersion + 1,
        limitSatang: limitSatang ?? undefined,
        byUserId: context.actorUserId,
        at: context.now,
      }),
    });
    if (!saved.ok) return refusal(saved.error);
    await askAgain(ctx, customerId, context.now);
    return written(saved.value);
  },
});

/**
 * An order that is checked asks about the limit as it is now, so one that
 * waited for it can go on, and one that is over it now says so. Confirming
 * looks again anyway, also at those that are not reached here.
 */
async function askAgain(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  now: number,
) {
  const newest = (status: Order["status"]) =>
    ctx.tenantDb
      .byIndex<Order>("salesOrders", "by_orgId_customerId_status", [
        { field: "customerId", value: customerId },
        { field: "status", value: status },
      ])
      .take(MAX_ASKED_AGAIN, "desc");
  const checked = [...(await newest("CHECK")), ...(await newest("RUNNING"))]
    .map(atWork)
    .filter(({ status }) => status === "CHECK");
  const change = { now, actor: ctx.tenant.actor._id };
  // Nothing that is written here counts against the limit.
  const creditOf = memoizeLookup((id: Id<"customers">) =>
    customerCredit(ctx, id),
  );
  for (const order of checked) {
    const { _id: versionId } = await loadOrderVersion(ctx, order);
    const before = await readOrderContent(ctx, versionId);
    const judged = await judgeOrder(ctx, order, {
      drafts: before.drafts,
      sums: before.sums,
      asksDays: order.asksDays,
      creditOf,
    });
    if (!judged.ok) continue;
    const { rows, compared } = judged.value;
    const same =
      rows.length === compared.questions.length &&
      compared.questions.every(({ key, basis }) =>
        rows.some((row) => row.key === key && row.basis === basis),
      );
    if (same) continue;
    const { row, waitsFor } = await writeOrder(ctx, {
      orderId: order._id,
      versionId,
      before,
      judged: judged.value,
      change,
    });
    await saveOrder(ctx, order, change, row, { counts: "answers", waitsFor });
  }
}
