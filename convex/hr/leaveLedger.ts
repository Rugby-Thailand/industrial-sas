/** Leave balances and date claims: every change posts to the ledger. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { orgClock } from "./shared";

export type LeaveRequest = Doc<"hrLeaveRequests">;
type Request = LeaveRequest;
type Account = Doc<"hrLeaveAccounts">;
/** A leave year with or without a row of its own yet; see `leaveOpening`. */
export type LeaveAccount = Omit<Account, "_id" | "_creationTime" | "orgId"> & {
  readonly _id?: Account["_id"];
};
type Granted = Pick<Account, "granted" | "baseGrant" | "benefitSchedule">;

export function effectiveBase(account: Granted, date: string) {
  return account.benefitSchedule
    ? Math.max(
        0,
        ...account.benefitSchedule
          .filter((entry) => entry.from <= date)
          .map((entry) => entry.base),
      )
    : (account.baseGrant ?? account.granted);
}
export function grantedOn(account: Granted, date: string) {
  return (
    account.granted -
    (account.baseGrant ?? account.granted) +
    effectiveBase(account, date)
  );
}
export function cleanReason(reason: string) {
  const value = reason.trim();
  return value.length >= 3 && value.length <= 1000 ? value : null;
}
export async function claimOf(
  ctx: TenantFunctionContext,
  employeeId: string,
  businessDate: string,
) {
  return await ctx.tenantDb
    .byIndex<Doc<"hrLeaveDayClaims">>(
      "hrLeaveDayClaims",
      "by_orgId_employeeId_businessDate",
      [
        { field: "employeeId", value: employeeId },
        { field: "businessDate", value: businessDate },
      ],
    )
    .unique();
}
export async function releaseClaims(
  ctx: TenantFunctionContext,
  row: Request,
  dates: readonly string[] = row.dates,
) {
  for (const date of dates) {
    const claim = await claimOf(ctx, row.employeeId, date);
    if (claim?.leaveRequestId === row._id)
      await ctx.tenantDb.delete("hrLeaveDayClaims", claim._id);
  }
}
export async function charge(
  ctx: TenantFunctionContext,
  request: Request,
  kind: "RESERVE" | "RELEASE" | "CONSUME" | "RESTORE",
  reason: string,
) {
  if (!request.accountId) return;
  const account = await ctx.tenantDb.get<Doc<"hrLeaveAccounts">>(
    "hrLeaveAccounts",
    request.accountId,
  );
  if (!account) throw new Error("Missing leave account");
  const delta =
    kind === "RESERVE"
      ? {
          used: 0,
          reserved: request.days,
          paidUsed: 0,
          paidReserved: request.paidDays,
        }
      : kind === "RELEASE"
        ? {
            used: 0,
            reserved: -request.days,
            paidUsed: 0,
            paidReserved: -request.paidDays,
          }
        : kind === "CONSUME"
          ? {
              used: request.days,
              reserved: -request.days,
              paidUsed: request.paidDays,
              paidReserved: -request.paidDays,
            }
          : {
              used: -request.days,
              reserved: 0,
              paidUsed: -request.paidDays,
              paidReserved: 0,
            };
  if (
    account.used + delta.used < 0 ||
    account.reserved + delta.reserved < 0 ||
    account.paidUsed + delta.paidUsed < 0 ||
    account.paidReserved + delta.paidReserved < 0
  )
    throw new Error("Leave ledger invariant violated");
  await ctx.tenantDb.patch("hrLeaveAccounts", account._id, {
    used: account.used + delta.used,
    reserved: account.reserved + delta.reserved,
    paidUsed: account.paidUsed + delta.paidUsed,
    paidReserved: account.paidReserved + delta.paidReserved,
    version: account.version + 1,
  });
  await ctx.tenantDb.insert("hrLeaveLedger", {
    accountId: account._id,
    employeeId: request.employeeId,
    leaveRequestId: request._id,
    leaveRequestVersion: request.version,
    kind,
    grantedDelta: 0,
    usedDelta: delta.used,
    reservedDelta: delta.reserved,
    paidUsedDelta: delta.paidUsed,
    paidReservedDelta: delta.paidReserved,
    at: Date.now(),
    actorUserId: ctx.tenant.actor._id,
    reason,
  });
  // A later HR correction must make restored carryover usable in the live
  // anniversary account rather than stranding it in a past year.
  const clock = orgClock(ctx);
  if (
    kind === "RESTORE" &&
    account.type === "ANNUAL" &&
    clock &&
    account.periodEnd < clock.today
  ) {
    // A renewal consumes only its immediate predecessor. Move the credit to
    // the most recently opened period even when this year's renewal is pending.
    const [current] = await ctx.tenantDb
      .byIndex<Doc<"hrLeaveAccounts">>(
        "hrLeaveAccounts",
        "by_orgId_employeeId_type_periodStart",
        [
          { field: "employeeId", value: request.employeeId },
          { field: "type", value: "ANNUAL" },
        ],
        {
          field: "periodStart",
          lower: { value: account.periodEnd, inclusive: false },
          upper: { value: clock.today, inclusive: true },
        },
      )
      .take(1, "desc");
    if (current) {
      await ctx.tenantDb.patch("hrLeaveAccounts", account._id, {
        granted: account.granted - request.days,
      });
      await ctx.tenantDb.patch("hrLeaveAccounts", current._id, {
        granted: current.granted + request.days,
        version: current.version + 1,
      });
      for (const [accountId, grantedDelta] of [
        [account._id, -request.days],
        [current._id, request.days],
      ] as const)
        await ctx.tenantDb.insert("hrLeaveLedger", {
          accountId,
          employeeId: request.employeeId,
          leaveRequestId: request._id,
          kind: "CARRYOVER",
          grantedDelta,
          usedDelta: 0,
          reservedDelta: 0,
          paidUsedDelta: 0,
          paidReservedDelta: 0,
          at: clock.now,
          actorUserId: ctx.tenant.actor._id,
          reason: `Restored annual days transferred to account ${current._id}`,
        });
    }
  }
}

/** Pay out or restore unused annual leave outside any request. */
export async function settleLeave(
  ctx: TenantFunctionContext,
  accountId: string,
  kind: "CONSUME" | "RESTORE",
  days: number,
  reason: string,
) {
  const account = await ctx.tenantDb.getX<Account>(
    "hrLeaveAccounts",
    accountId,
  );
  const delta = kind === "CONSUME" ? days : -days;
  if (account.used + delta < 0 || account.paidUsed + delta < 0)
    throw new Error("Leave ledger invariant violated");
  await ctx.tenantDb.patch("hrLeaveAccounts", account._id, {
    used: account.used + delta,
    paidUsed: account.paidUsed + delta,
    version: account.version + 1,
  });
  await ctx.tenantDb.insert("hrLeaveLedger", {
    accountId: account._id,
    employeeId: account.employeeId,
    kind,
    grantedDelta: 0,
    usedDelta: delta,
    reservedDelta: 0,
    paidUsedDelta: delta,
    paidReservedDelta: 0,
    at: Date.now(),
    actorUserId: ctx.tenant.actor._id,
    reason,
  });
}
