import type { GenericActionCtx, UserIdentity } from "convex/server";

import type { DataModel } from "../schema";
import type { ActionQuotaVerdict } from "./actionQuota";
import type { AiUsagePort } from "./aiUsage";
import type { PermissionDefinition } from "./permissions";
import type { ActiveTenantContext } from "./tenantContext";

/** What the handler of an `actionWithOrg` gets. */
export interface TenantActionFunctionContext {
  readonly aiUsage: AiUsagePort;
  /**
   * For an internal query that is itself built with `queryWithOrg`: it asks
   * for the caller's right again, and an action can read nothing else.
   */
  readonly runQuery: GenericActionCtx<DataModel>["runQuery"];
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
