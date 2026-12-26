/** Making a pay run, and the dates it has. */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import {
  payDateOf,
  payRange,
  validPayRange,
  type PayDays,
} from "../model/hr/payrollSchedule";
import { nextDocumentNumber } from "./documentNumbers";
import { addMonths, isPayMonth } from "./payAdjustments";
import {
  currentPayDate,
  isWholeCompany,
  MAX_PAY_DELAY_MONTHS,
  regularDates,
  runsOfMonth,
  sharePayType,
} from "./payrollDates";
import { chosenIds } from "./payrollRunCommand";
import {
  created,
  settingsOf,
  stamp,
  type Run,
  type Settings,
} from "./payrollShared";
import { fail, isRefusal } from "./shared";

export const NO_TOTALS: Run["totals"] = {
  employees: 0,
  blocked: 0,
  warned: 0,
  paid: 0,
  earnings: 0,
  deductions: 0,
  net: 0,
  tax: 0,
  ssoEmployee: 0,
  ssoEmployer: 0,
  pvdEmployee: 0,
  pvdEmployer: 0,
};

/** Pay for chosen people may be long overdue; the company's own is not. */
export const validPayDate = (
  payDate: string,
  payMonth: string,
  chosen: boolean,
) =>
  isIsoDate(payDate) &&
  payDate.slice(0, 7) >= payMonth &&
  payDate.slice(0, 7) <= addMonths(payMonth, chosen ? MAX_PAY_DELAY_MONTHS : 2);

/** Dates a month may do without. */
export interface RunMonth {
  readonly usualFrom?: string | undefined;
  readonly month?: PayDays | undefined;
}

/** What makes a run; see `payrollRuns.create`. */
export interface NewRun {
  readonly kind: Run["kind"];
  readonly payMonth: string;
  readonly payType: Run["payType"];
  readonly part?: number;
  readonly from?: string;
  readonly to?: string;
  readonly payDate?: string;
  readonly employeeIds?: readonly string[];
  readonly excludedEmployeeIds?: readonly string[];
}

export async function createRun(ctx: TenantFunctionContext, args: NewRun) {
  if (!isPayMonth(args.payMonth)) return fail("PAY_MONTH_INVALID", "payMonth");
  const settings = await settingsOf(ctx);
  if (settings === null) return fail("PAYROLL_SETTINGS_REQUIRED");
  const regular = args.kind === "REGULAR";
  const ownDates = args.from !== undefined || args.to !== undefined;
  const parts = regular && settings.frequency === "TWICE" ? 2 : 1;
  const given = {
    from: args.from ?? "",
    to: args.to ?? "",
    part: args.part ?? parts,
    parts,
  };
  if (ownDates && !validPayRange(given.from, given.to))
    return fail("PAY_RANGE_INVALID", "from");
  if (
    (ownDates || !regular) &&
    (!Number.isInteger(given.part) || given.part < 1 || given.part > parts)
  )
    return fail("PAY_PART_INVALID", "part");
  const range = ownDates
    ? given
    : regular
      ? await regularDates(ctx, settings, args, args.employeeIds !== undefined)
      : {
          ...given,
          ...payRange({ ...settings, frequency: "ONCE" }, args.payMonth, 1),
        };
  if (isRefusal(range)) return range;
  const usual = payDateOf(settings, args.payMonth);
  const payDate = args.payDate ?? usual;
  if (!validPayDate(payDate, args.payMonth, args.employeeIds !== undefined))
    return fail("PAY_DATE_INVALID", "payDate");
  const chosen =
    args.employeeIds && (await chosenIds(ctx, args.employeeIds, "employeeIds"));
  if (chosen !== undefined && isRefusal(chosen)) return chosen;
  if (chosen?.length === 0)
    return fail("PAYROLL_EMPLOYEES_INVALID", "employeeIds");
  const excluded = await chosenIds(
    ctx,
    args.excludedEmployeeIds ?? [],
    "excludedEmployeeIds",
  );
  if (isRefusal(excluded)) return excluded;
  // One whole-company run per month, half and pay type. A run for
  // chosen people is checked person by person when it calculates.
  if (
    regular &&
    chosen === undefined &&
    (await runsOfMonth(ctx, args.payMonth)).some(
      (run) =>
        isWholeCompany(run) &&
        run.part === range.part &&
        sharePayType(run.payType, args.payType),
    )
  )
    return fail("PAYROLL_RUN_EXISTS", "payMonth");
  const id = await insertRun(ctx, {
    kind: args.kind,
    payMonth: args.payMonth,
    payType: args.payType,
    ...range,
    ...(ownDates ? { ownDates } : {}),
    payDate,
    ...(payDate === usual ? {} : { ownPayDate: true }),
    ...(chosen === undefined ? {} : { employeeIds: [...chosen] }),
    excludedEmployeeIds: [...excluded],
  });
  return {
    documentId: id,
    changes: [
      { field: "payMonth", to: args.payMonth },
      { field: "range", to: `${range.from}..${range.to}` },
    ],
  };
}

/** Write a new run whose parts were all checked. */
export const insertRun = async (
  ctx: TenantFunctionContext,
  run: Pick<
    Run,
    | "kind"
    | "payMonth"
    | "payType"
    | "part"
    | "parts"
    | "from"
    | "to"
    | "ownDates"
    | "payDate"
    | "ownPayDate"
    | "employeeIds"
    | "excludedEmployeeIds"
  > &
    RunMonth,
) =>
  await ctx.tenantDb.insert("hrPayrollRuns", {
    ...run,
    number: await nextDocumentNumber(ctx, "PAYROLL_RUN", run.payDate),
    status: "DRAFT",
    totals: NO_TOTALS,
    ...stamp(ctx, null),
    ...created(ctx),
  });

/**
 * The dates a run gets when it is calculated: where the last approved run
 * ended and what the settings say now. Dates somebody gave the run stay.
 */
export async function currentDates(
  ctx: TenantFunctionContext,
  run: Run,
  settings: Settings,
) {
  const { from, to } = run;
  const range =
    run.ownDates || run.kind !== "REGULAR"
      ? { from, to }
      : await regularDates(ctx, settings, run, run.employeeIds !== undefined);
  return isRefusal(range)
    ? range
    : { ...range, payDate: currentPayDate(run, settings) };
}
