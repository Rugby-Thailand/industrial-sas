/**
 * The one way a pay figure leaves the server: an audited command, after a
 * recent sign-in, that also records whose pay was opened. Queries never
 * answer an amount, because a subscription can neither ask for a sign-in nor
 * write that record.
 */
import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantTableName } from "../lib/schemaPolicy";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { freshUntil } from "../model/hr/payslip";
import { scopeBlocker } from "./payrollShared";
import { activePolicy } from "./policies";
import type { payViewKind } from "./schema/payViews";
import { fail, hrCommand, isRefusal, orgClock, type Refusal } from "./shared";

export type PayViewKind = Infer<typeof payViewKind>;
/** How long a sign-in counts as recent until the company sets it. */
const DEFAULT_VERIFICATION_MINUTES = 10;
/** One record per person and kind in this time, however often it is opened. */
const VIEW_WINDOW_MS = 10 * 60_000;
/** Records of one viewer read back; past it a view is written once more. */
const MAX_RECENT_VIEWS = 5000;

/** Until when this sign-in still opens pay, or why it does not. */
export async function paySignIn(
  ctx: TenantFunctionContext,
): Promise<{ readonly expiresAt: number } | Refusal> {
  if (process.env.HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED !== "true")
    return fail("PAYSLIP_CAPABILITY_UNAVAILABLE");
  const clock = orgClock(ctx);
  if (clock === null) return fail("TIMEZONE_INVALID");
  const policy = await activePolicy(ctx, "PAYSLIPS", clock.today);
  const minutes =
    policy?.config.verificationMinutes ?? DEFAULT_VERIFICATION_MINUTES;
  const expiresAt = freshUntil(ctx.identity, minutes, clock.now);
  return expiresAt === null
    ? // The minutes tell the browser how recent a sign-in to ask for.
      fail("REVERIFICATION_REQUIRED", undefined, String(minutes))
    : { expiresAt };
}

async function recordPayViews(
  ctx: TenantFunctionContext,
  kind: PayViewKind,
  employeeIds: readonly Id<"hrEmployees">[],
) {
  const people = new Set(employeeIds);
  if (people.size === 0) return;
  const viewerUserId = ctx.tenant.actor._id;
  const viewedAt = Date.now();
  const { rows: recent } = await ctx.tenantDb
    .byIndex<Doc<"hrPayViews">>(
      "hrPayViews",
      "by_orgId_viewerUserId_kind_viewedAt",
      [
        { field: "viewerUserId", value: viewerUserId },
        { field: "kind", value: kind },
      ],
      {
        field: "viewedAt",
        lower: { value: viewedAt - VIEW_WINDOW_MS, inclusive: false },
      },
    )
    .upTo(MAX_RECENT_VIEWS);
  for (const { employeeId } of recent) people.delete(employeeId);
  for (const employeeId of people)
    await ctx.tenantDb.insert("hrPayViews", {
      viewerUserId,
      employeeId,
      kind,
      viewedAt,
    });
}

/** What a command shows, and whose pay that is. */
export interface PayAnswer<Extra extends Record<string, unknown>> {
  readonly documentId: string;
  readonly extra: Extra;
  /** Everybody whose own figures the answer holds. */
  readonly employeeIds: readonly Id<"hrEmployees">[];
  /** For the audit row; never an amount. */
  readonly changes?: readonly { readonly field: string; readonly to: string }[];
}

/**
 * Check the sign-in, read, and record whose pay was read. A command calls it
 * for a repeated request too, which would otherwise skip all three.
 */
export async function openPay<Extra extends Record<string, unknown>>(
  ctx: TenantFunctionContext,
  kind: PayViewKind,
  read: () => Promise<Refusal | PayAnswer<Extra>>,
): Promise<Refusal | PayAnswer<Extra & { readonly expiresAt: number }>> {
  const signIn = await paySignIn(ctx);
  if (isRefusal(signIn)) return signIn;
  const answer = await read();
  if (isRefusal(answer)) return answer;
  await recordPayViews(ctx, kind, answer.employeeIds);
  return {
    ...answer,
    extra: { ...answer.extra, expiresAt: signIn.expiresAt },
  };
}

export type PayOpened<Extra> = Extra & {
  readonly written: true;
  readonly documentId: string;
  readonly replayed: boolean;
  /** The sign-in stops counting as recent then. */
  readonly expiresAt: number;
};

/** An audited command that shows pay figures and changes nothing. */
export async function payCommand<Extra extends Record<string, unknown>>(
  ctx: TenantFunctionContext,
  input: {
    readonly operation: string;
    readonly requestId: string;
    readonly payload: Record<string, unknown>;
    readonly table: TenantTableName;
    readonly kind: PayViewKind;
    /**
     * Payroll spans every workplace. `SITES` is for the claims and advances
     * that a member of some workplaces handles; their `read` keeps to those.
     */
    readonly reach?: "SITES";
    readonly read: () => Promise<Refusal | PayAnswer<Extra>>;
  },
): Promise<Refusal | PayOpened<Extra>> {
  const answer = async () => {
    const scope = input.reach === "SITES" ? null : scopeBlocker(ctx);
    return scope ?? (await openPay(ctx, input.kind, input.read));
  };
  // `replay` and `run` both answer everything `read` found.
  return (await hrCommand(ctx, {
    operation: input.operation,
    requestId: input.requestId,
    payload: input.payload,
    table: input.table,
    replay: async () => {
      const opened = await answer();
      return isRefusal(opened) ? opened : opened.extra;
    },
    run: async () => {
      const opened = await answer();
      if (isRefusal(opened)) return opened;
      const { employeeIds, changes, ...result } = opened;
      return {
        ...result,
        changes: [
          { field: "people", to: String(new Set(employeeIds).size) },
          ...(changes ?? []),
        ],
      };
    },
  })) as Refusal | PayOpened<Extra>;
}
