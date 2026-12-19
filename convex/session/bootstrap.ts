/**
 * The signed-in shell's start-up reads in one subscription.
 *
 * Every signed-in page used to subscribe four queries in parallel: the
 * storage workspace, HR display access, AI usage access and the member's
 * effective grants. Each resolved the tenant and read the member's roles on
 * its own. `current` resolves the tenant once and shares the role lookups,
 * while every section keeps the exact verdict of its standalone query
 * (`permissionDenial`), so a member sees the same sections as before.
 *
 * Every section gate is one of the Home eligibility codes, so a member this
 * gate refuses would be refused each section too. A section that fails
 * returns its failure code instead of failing the other sections.
 */
import { v } from "convex/values";

import { AI_USAGE_ACCESS_GATE, aiUsageAccessFacts } from "../aiUsage";
import { effectiveGrantsOf } from "../authorization";
import { HR_ACCESS_GATE, hrAccessFacts } from "../hr";
import type { PublicAuthorizationDenial } from "../lib/authorization";
import {
  queryWithOrg,
  type AdditionalPermissionGate,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { TenantDbError } from "../lib/tenantDb";
import {
  HOME_ELIGIBILITY_PERMISSIONS,
  HOME_ENTITLEMENTS_BY_PERMISSION,
} from "../model/home/quickMenu";
import { WORKSPACE_GATE, currentWorkspace } from "../workspace";

/** A standalone query's outcome, or the code it would have thrown. */
export type ShellSection<Value> =
  | { ok: true; requestId: string; value: Value }
  | { ok: false; requestId: string; denial: PublicAuthorizationDenial }
  | {
      ok: false;
      requestId: string;
      failure: { code: string; requestId: string };
    };

async function section<Value>(
  ctx: TenantFunctionContext,
  gate: AdditionalPermissionGate | null,
  read: (ctx: TenantFunctionContext) => Promise<Value>,
): Promise<ShellSection<Value>> {
  const { requestId } = ctx;
  try {
    const denial = gate === null ? null : await ctx.permissionDenial!(gate);
    if (denial !== null) return { ok: false, requestId, denial };
    return { ok: true, requestId, value: await read(ctx) };
  } catch (error) {
    const code =
      error instanceof TenantDbError ? error.toPublic().code : "INTERNAL_ERROR";
    return { ok: false, requestId, failure: { code, requestId } };
  }
}

export const current = queryWithOrg({
  args: { refreshKey: v.optional(v.number()) },
  returns: v.any(),
  anyPermissionCodes: HOME_ELIGIBILITY_PERMISSIONS,
  entitlementKeyByPermission: HOME_ENTITLEMENTS_BY_PERMISSION,
  target: { table: "roles" },
  // Clock-free like the four reads it replaces, so Convex can cache it.
  handler: async (ctx) => {
    const [workspace, hrAccess, aiUsageAccess, effectiveGrants] =
      await Promise.all([
        section(ctx, WORKSPACE_GATE, currentWorkspace),
        section(ctx, HR_ACCESS_GATE, hrAccessFacts),
        section(ctx, AI_USAGE_ACCESS_GATE, aiUsageAccessFacts),
        // `getMyEffectiveGrants` has this query's own gate.
        section(ctx, null, effectiveGrantsOf),
      ]);
    return { workspace, hrAccess, aiUsageAccess, effectiveGrants };
  },
});
