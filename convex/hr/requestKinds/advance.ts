import type { Doc } from "../../_generated/dataModel";
import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import { addDays } from "../../model/hr/calendar";
import {
  advanceCeiling,
  isPositiveSatang,
  needsPay,
} from "../../model/hr/claims";
import { sumSatang } from "../../model/hr/money";
import { advanceSalary } from "../advanceSalary";
import { addMonths, isPayMonth } from "../payAdjustments";
import { liveRequests } from "../requestSettings";
import { fail, orgClock, type Employee, type Refusal } from "../shared";
import { paymentOf } from "./payments";
import type { RequestKindHandler } from "./types";

type Settings = Doc<"hrAdvanceSettings">;

export const advanceSettings = async (ctx: TenantFunctionContext) =>
  await ctx.tenantDb
    .byIndex<Settings>("hrAdvanceSettings", "by_orgId", [])
    .unique();

/** Repayments payroll has not deducted yet. */
export async function owedRepayments(
  ctx: TenantFunctionContext,
  employeeId: string,
) {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"hrPayAdjustments">>(
      "hrPayAdjustments",
      "by_orgId_employeeId_status_payMonth",
      [
        { field: "employeeId", value: employeeId },
        { field: "status", value: "READY" },
      ],
    )
    .all(1000);
  return rows.filter((row) => row.kind === "ADVANCE_REPAYMENT");
}

/** Everything owed or about to be: unpaid repayments and open requests. */
async function outstanding(
  ctx: TenantFunctionContext,
  employeeId: string,
  exceptId: string | undefined,
): Promise<number> {
  const open = await liveRequests(
    ctx,
    employeeId,
    "ADVANCE",
    "0000-01-01",
    "9999-12-31",
    exceptId,
  );
  const unpaid = await Promise.all(
    open.map(async (row) =>
      row.details.kind === "ADVANCE" &&
      (await paymentOf(ctx, row._id))?.status !== "PAID"
        ? row.details.amountSatang
        : 0,
    ),
  );
  return sumSatang([
    ...unpaid,
    ...(await owedRepayments(ctx, employeeId)).map((row) => row.amountSatang),
  ]);
}

async function limitRefusal(
  ctx: TenantFunctionContext,
  settings: Settings,
  employee: Employee,
  amountSatang: number,
  today: string,
  exceptId: string | undefined,
): Promise<Refusal | null> {
  const pay = needsPay(settings)
    ? await advanceSalary(ctx, employee._id, today)
    : null;
  if (
    needsPay(settings) &&
    (pay === null ||
      (pay.payType === "MONTHLY"
        ? settings.maxSalaryBasisPoints
        : settings.maxDailyWageDays) === undefined)
  )
    return fail("ADVANCE_SALARY_UNKNOWN", "amountSatang");
  const ceiling = advanceCeiling(settings, pay);
  return ceiling !== undefined &&
    (await outstanding(ctx, employee._id, exceptId)) + amountSatang > ceiling
    ? fail("ADVANCE_OVER_LIMIT", "amountSatang")
    : null;
}

/** Whether two years hold enough days clocked in or certified as worked. */
async function hasWorked(
  ctx: TenantFunctionContext,
  employeeId: string,
  needed: number,
  today: string,
) {
  if (needed === 0) return true;
  const days = await ctx.tenantDb
    .byIndex<Doc<"hrAttendanceDays">>(
      "hrAttendanceDays",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: addDays(today, -730), inclusive: true },
      },
    )
    .all(1000);
  return (
    days.filter(
      (day) =>
        day.certification?.disposition === "WORKED" ||
        (day.certification === undefined && day.clockInAt !== undefined),
    ).length >= needed
  );
}

/**
 * Approval only commits the money. Repayments start when HR records the
 * payment, so nobody repays an advance they never received.
 */
export const advance: RequestKindHandler<"ADVANCE"> = {
  validate: async (ctx, { employee, details, clock, currentRequestId }) => {
    const settings = await advanceSettings(ctx);
    if (!settings?.enabled) return fail("ADVANCE_NOT_CONFIGURED");
    const { amountSatang, installments, firstPayMonth } = details;
    if (!isPositiveSatang(amountSatang))
      return fail("AMOUNT_INVALID", "amountSatang");
    if (
      !Number.isSafeInteger(installments) ||
      installments < 1 ||
      installments > settings.maxInstallments ||
      installments > amountSatang
    )
      return fail("INSTALLMENTS_INVALID", "installments");
    const month = clock.today.slice(0, 7);
    if (
      !isPayMonth(firstPayMonth) ||
      firstPayMonth < month ||
      firstPayMonth > addMonths(month, settings.maxMonthsAhead)
    )
      return fail("PAY_MONTH_INVALID", "firstPayMonth");
    if (
      !(await hasWorked(ctx, employee._id, settings.minWorkedDays, clock.today))
    )
      return fail("ADVANCE_WORKED_DAYS_REQUIRED");
    const over = await limitRefusal(
      ctx,
      settings,
      employee,
      amountSatang,
      clock.today,
      currentRequestId,
    );
    return (
      over ?? {
        details,
        fromDate: clock.today,
        toDate: clock.today,
        attachmentRequired: settings.approvalDocumentRequired,
      }
    );
  },
  onApproved: async (ctx, request, employee) => {
    const [settings, clock] = [await advanceSettings(ctx), orgClock(ctx)];
    if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
    if (!settings?.enabled) return fail("ADVANCE_NOT_CONFIGURED");
    if (request.details.kind !== "ADVANCE") return fail("NOT_FOUND");
    return await limitRefusal(
      ctx,
      settings,
      employee,
      request.details.amountSatang,
      clock.today,
      request._id,
    );
  },
  onCancelled: async (ctx, request) =>
    (await paymentOf(ctx, request._id))?.status === "PAID"
      ? fail("CLAIM_ALREADY_PAID")
      : null,
};
