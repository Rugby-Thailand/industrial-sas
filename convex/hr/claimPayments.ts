/**
 * Money paid outside payroll for approved claims. Recording an advance's
 * payment is what starts its repayments. Needs the payroll payment grant.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { CODE } from "../model/authorization/featureRegistry";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import { splitEvenly } from "../model/hr/claims";
import { payCommand } from "./payAccess";
import {
  addMonths,
  schedulePayAdjustments,
  voidPayAdjustments,
} from "./payAdjustments";
import { advancePaymentRefusal } from "./requestKinds/advance";
import { paymentOf } from "./requestKinds/payments";
import {
  employeeReviewIdentities,
  fail,
  hrCommand,
  orgClock,
  siteAllowed,
  siteScope,
  type Employee,
  type Refusal,
} from "./shared";

type Request = Doc<"hrRequests">;
const PAY = CODE.hrPayroll.recordPayment;

/** What is due in cash for an approved claim, or null when payroll pays. */
function dueOf(request: Request | null) {
  const details = request?.details;
  if (details?.kind === "ADVANCE")
    return { kind: details.kind, amountSatang: details.amountSatang } as const;
  return details?.kind === "EXPENSE" && details.settlement === "SEPARATE"
    ? ({ kind: details.kind, amountSatang: details.totalSatang } as const)
    : null;
}

/** Nobody records, undoes or waives money of their own. */
async function ownClaim(
  ctx: TenantFunctionContext,
  request: Request,
): Promise<{ employee: Employee } | Refusal> {
  const employee = await ctx.tenantDb.get<Employee>(
    "hrEmployees",
    request.employeeId,
  );
  const own =
    employee === null ? null : await employeeReviewIdentities(ctx, employee);
  if (employee === null || own === null) return fail("LIMIT_EXCEEDED");
  return own.has(ctx.tenant.actor._id) ? fail("SELF_REVIEW") : { employee };
}

async function scopedClaim(ctx: TenantFunctionContext, id: string) {
  const request = await ctx.tenantDb.get<Request>("hrRequests", id);
  return request !== null &&
    (await siteAllowed(ctx, await siteScope(ctx), request.warehouseId))
    ? request
    : null;
}

/** Approved claims nobody has paid yet, a page at a time. */
export const awaiting = mutationWithOrg({
  args: {
    requestId: v.string(),
    kind: v.union(v.literal("EXPENSE"), v.literal("ADVANCE")),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: PAY,
  target: { table: "hrClaimPayments" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.claimPayment.awaiting",
      requestId,
      payload: args,
      table: "hrClaimPayments",
      kind: "ADVANCE",
      reach: "SITES",
      read: async () => {
        const scope = await siteScope(ctx);
        const page = await ctx.tenantDb
          .byIndex<Request>("hrRequests", "by_orgId_kind_status_fromDate", [
            { field: "kind", value: args.kind },
            { field: "status", value: "APPROVED" },
          ])
          .page({
            limit: 50,
            order: "desc",
            ...(args.cursor ? { cursor: args.cursor } : {}),
          });
        const items = [];
        const employeeIds = [];
        for (const request of page.page) {
          const due = dueOf(request);
          if (
            due === null ||
            !(await siteAllowed(ctx, scope, request.warehouseId)) ||
            (await paymentOf(ctx, request._id))?.status === "PAID"
          )
            continue;
          const employee = await ctx.tenantDb.get<Employee>(
            "hrEmployees",
            request.employeeId,
          );
          employeeIds.push(request.employeeId);
          items.push({
            claimId: request._id,
            number: request.number,
            employeeCode: employee?.code ?? "",
            employeeName: employee?.displayName ?? "",
            ...due,
            approvedDate: request.fromDate,
          });
        }
        return {
          documentId: args.kind,
          employeeIds,
          extra: {
            items,
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

export const record = mutationWithOrg({
  args: {
    requestId: v.string(),
    claimId: v.id("hrRequests"),
    paidDate: v.string(),
    reference: v.string(),
  },
  returns: v.any(),
  permissionCode: PAY,
  target: { table: "hrClaimPayments" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.claimPayment.record",
      requestId: args.requestId,
      payload: args,
      table: "hrClaimPayments",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const request = await scopedClaim(ctx, args.claimId);
        if (request === null) return fail("NOT_FOUND", "claimId");
        const due = dueOf(request);
        if (due === null || request.status !== "APPROVED")
          return fail("CLAIM_NOT_PAYABLE", "claimId");
        const owner = await ownClaim(ctx, request);
        if ("error" in owner) return owner;
        if (!isIsoDate(args.paidDate) || args.paidDate > clock.today)
          return fail("DATE_INVALID", "paidDate");
        const reference = args.reference.trim();
        if (reference === "" || reference.length > 200)
          return fail("REFERENCE_REQUIRED", "reference");
        const before = await paymentOf(ctx, request._id);
        if (before?.status === "PAID") return fail("CLAIM_ALREADY_PAID");
        // Whoever approved may not see pay, so the share-of-salary limit
        // is checked here, by payroll, without showing the salary.
        const over = await advancePaymentRefusal(
          ctx,
          request,
          owner.employee,
          clock.today,
        );
        if (over) return over;
        if (request.details.kind === "ADVANCE") {
          const { installments, firstPayMonth, amountSatang } = request.details;
          const paidMonth = args.paidDate.slice(0, 7);
          const first = firstPayMonth > paidMonth ? firstPayMonth : paidMonth;
          const refused = await schedulePayAdjustments(
            ctx,
            { table: "hrRequests", id: request._id },
            splitEvenly(amountSatang, installments).map((part, index) => ({
              employeeId: request.employeeId,
              payMonth: addMonths(first, index),
              direction: "DEDUCTION" as const,
              kind: "ADVANCE_REPAYMENT" as const,
              label: `${request.number} ${index + 1}/${installments}`,
              amountSatang: part,
              taxable: false,
              ssoWage: false,
            })),
          );
          if (refused) return refused;
        }
        const fields = {
          requestId: request._id,
          employeeId: request.employeeId,
          ...due,
          paidDate: args.paidDate,
          reference,
          status: "PAID" as const,
          recordedByUserId: ctx.tenant.actor._id,
          recordedAt: clock.now,
        };
        const id =
          before === null
            ? await ctx.tenantDb.insert("hrClaimPayments", fields)
            : before._id;
        if (before !== null)
          await ctx.tenantDb.replace("hrClaimPayments", before._id, fields);
        return { documentId: id, warehouseId: request.warehouseId };
      },
    }),
});

/**
 * Undo a payment recorded by mistake, before payroll used it. With
 * `unpaidRepaymentsOnly` the payment stands and only the advance repayments
 * payroll has not deducted stop, such as those a leaver can no longer make.
 */
export const undo = mutationWithOrg({
  args: {
    requestId: v.string(),
    claimId: v.id("hrRequests"),
    reason: v.string(),
    unpaidRepaymentsOnly: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: PAY,
  target: { table: "hrClaimPayments" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.claimPayment.undo",
      requestId: args.requestId,
      payload: args,
      table: "hrClaimPayments",
      run: async () => {
        const request = await scopedClaim(ctx, args.claimId);
        const payment =
          request === null ? null : await paymentOf(ctx, request._id);
        if (request === null || payment?.status !== "PAID")
          return fail("NOT_FOUND", "claimId");
        const owner = await ownClaim(ctx, request);
        if ("error" in owner) return owner;
        const reason = args.reason.trim();
        if (reason === "" || reason.length > 500)
          return fail("REASON_REQUIRED", "reason");
        const unpaidOnly = args.unpaidRepaymentsOnly === true;
        if (unpaidOnly && request.kind !== "ADVANCE")
          return fail("CLAIM_NOT_PAYABLE", "claimId");
        if (request.kind === "ADVANCE") {
          const refused = await voidPayAdjustments(
            ctx,
            "hrRequests",
            request._id,
            { unpaidOnly },
          );
          if (refused) return refused;
        }
        await ctx.tenantDb.patch(
          "hrClaimPayments",
          payment._id,
          unpaidOnly
            ? { repaymentsStoppedReason: reason }
            : { status: "VOID", voidReason: reason },
        );
        return { documentId: payment._id, warehouseId: request.warehouseId };
      },
    }),
});
