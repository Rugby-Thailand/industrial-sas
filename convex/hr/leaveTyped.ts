/**
 * Balances HR typed one by one before leave had a first day. They stay in the
 * ledger as they were written; this reads what they say about later years.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import type { Employee } from "./shared";

type Account = Doc<"hrLeaveAccounts">;
type Entry = Doc<"hrLeaveLedger">;

/** Leave years of one person; far more than anybody works. */
const MAX_YEARS = 200;
const MAX_ENTRIES = 1000;

const entriesOf = async (
  ctx: TenantFunctionContext,
  account: Account,
  kind: Entry["kind"],
) =>
  await ctx.tenantDb
    .byIndex<Entry>("hrLeaveLedger", "by_orgId_accountId_kind", [
      { field: "accountId", value: account._id },
      { field: "kind", value: kind },
    ])
    .all(MAX_ENTRIES);

const total = (
  rows: readonly Entry[],
  field:
    | "grantedDelta"
    | "usedDelta"
    | "reservedDelta"
    | "paidUsedDelta"
    | "paidReservedDelta",
) => rows.reduce((sum, row) => sum + row[field], 0);

/** What a leave year began with, before any request of the app. */
export async function openingOf(ctx: TenantFunctionContext, account: Account) {
  const [openings, raises] = await Promise.all([
    entriesOf(ctx, account, "OPENING"),
    entriesOf(ctx, account, "POLICY_GRANT"),
  ]);
  // A typed row names its source as the reason.
  const typed = openings.filter(
    (row) => row.reason === account.sourceReference,
  );
  const own =
    (account.baseGrant ?? account.granted) - total(raises, "grantedDelta");
  return {
    used: total(openings, "usedDelta"),
    /** Booked in the old system: no request of the app ever ends it. */
    reserved: total(openings, "reservedDelta"),
    paidUsed: total(openings, "paidUsedDelta"),
    paidReserved: total(openings, "paidReservedDelta"),
    /** Days beyond the year's own, so from earlier years. */
    brought: Math.max(0, total(openings, "grantedDelta") - own),
    /** The same in what HR typed; null for a row that nobody typed. */
    typedBrought:
      typed.length === 0
        ? null
        : Math.max(0, total(typed, "grantedDelta") - own),
  };
}

export const left = (account: Account) =>
  Math.max(0, account.granted - account.used - account.reserved);

/** Whether requests of the app still wait for an answer in this year. */
export const undecided = async (ctx: TenantFunctionContext, account: Account) =>
  account.reserved > 0 &&
  account.reserved > (await openingOf(ctx, account)).reserved;

/** The person's rows of annual leave that began before `date`, or on it. */
export const annualRows = async (
  ctx: TenantFunctionContext,
  employee: Employee,
  upper: { readonly value: IsoDate; readonly inclusive: boolean },
) =>
  await ctx.tenantDb
    .byIndex<Account>(
      "hrLeaveAccounts",
      "by_orgId_employeeId_type_periodStart",
      [
        { field: "employeeId", value: employee._id },
        { field: "type", value: "ANNUAL" },
      ],
      { field: "periodStart", upper },
    )
    .all(MAX_YEARS);

export interface TypedMove {
  readonly from: Account;
  readonly to: Account;
  /** Unused days that leave the earlier year. */
  readonly days: number;
  /** How many of them the later year did not hold yet. */
  readonly credit: number;
}
/**
 * Unused days before a typed year. HR once had to say whether the typed
 * number held them already. Only days typed beyond the year's own surely do;
 * the others are added, so that nobody loses a day.
 */
export async function typedMoves(
  ctx: TenantFunctionContext,
  rows: readonly Account[],
): Promise<TypedMove[]> {
  const moves: TypedMove[] = [];
  for (const [index, to] of rows.entries()) {
    const from = rows[index - 1];
    if (from === undefined || to.fromRule === true) continue;
    const received = moves.at(-1);
    const days =
      left(from) + (received?.to._id === from._id ? received.credit : 0);
    if (days === 0) continue;
    const { typedBrought } = await openingOf(ctx, to);
    if (typedBrought === null || (await undecided(ctx, from))) continue;
    moves.push({ from, to, days, credit: Math.max(0, days - typedBrought) });
  }
  return moves;
}

/** Days a year passed on to later ones, less those that came back. */
export const passedOn = async (ctx: TenantFunctionContext, account: Account) =>
  Math.max(
    0,
    -total(await entriesOf(ctx, account, "CARRYOVER"), "grantedDelta"),
  );

/** Move days between the years of one person, in the ledger as well. */
export async function moveDays(
  ctx: TenantFunctionContext,
  employee: Employee,
  changes: readonly {
    readonly accountId: Account["_id"];
    readonly days: number;
    /** Days a typed balance lacked belong to what the year began with. */
    readonly kind?: "OPENING";
  }[],
  reason: string,
) {
  for (const { accountId, days, kind = "CARRYOVER" } of changes) {
    if (days === 0) continue;
    const account = await ctx.tenantDb.getX<Account>(
      "hrLeaveAccounts",
      accountId,
    );
    await ctx.tenantDb.patch("hrLeaveAccounts", accountId, {
      granted: account.granted + days,
      version: account.version + 1,
    });
    await ctx.tenantDb.insert("hrLeaveLedger", {
      accountId,
      employeeId: employee._id,
      kind,
      grantedDelta: days,
      usedDelta: 0,
      reservedDelta: 0,
      paidUsedDelta: 0,
      paidReservedDelta: 0,
      at: Date.now(),
      actorUserId: ctx.tenant.actor._id,
      reason,
    });
  }
}

export async function settleTyped(
  ctx: TenantFunctionContext,
  employee: Employee,
  moves: readonly TypedMove[],
) {
  for (const { from, to, days, credit } of moves)
    await moveDays(
      ctx,
      employee,
      [
        { accountId: from._id, days: -days },
        { accountId: to._id, days: credit, kind: "OPENING" },
      ],
      `${days} unused days from ${from.periodStart}; ${days - credit} were in the typed balance for ${to.periodStart} already`,
    );
}
