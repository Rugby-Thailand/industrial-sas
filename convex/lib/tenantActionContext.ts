import type { UserIdentity } from "convex/server";

import type { ActionQuotaVerdict } from "./actionQuota";
import type { AiUsagePort } from "./aiUsage";
import type { PermissionDefinition } from "./permissions";
import type { ActiveTenantContext } from "./tenantContext";

/** What the handler of an `actionWithOrg` gets. */
export interface TenantActionFunctionContext {
  readonly aiUsage: AiUsagePort;
  /** Runs the one query that the action declares as `reads`, if it does. */
  readonly read?: (args: Record<string, unknown>) => Promise<unknown>;
  readonly requestId: string;
  readonly identity: UserIdentity;
  readonly tenant: ActiveTenantContext;
  readonly permission: PermissionDefinition;
  /** The declared target's status; null when it is missing or another tenant's. */
  readonly targetStatus: string | null;
  /**
   * Present when the action declares `rateLimit`: the persisted per-actor
   * quota consumed by the authorization preflight. The handler must refuse
   * the work when `allowed` is false.
   */
  readonly quota?: ActionQuotaVerdict;
}
