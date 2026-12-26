/**
 * A tenant context for work HR planned and a job carries out. The planner is
 * the actor: their membership and the permission the plan needed are resolved
 * again when the job runs, so someone who lost access can no longer act
 * through it.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  decideAuthorization,
  NO_AUTHORIZATION_POLICY_FACTS,
  resolveAuthorizationFacts,
} from "../lib/authorization";
import { createConvexAuthorizationLookups } from "../lib/authorizationLookupsConvex";
import { createMemberDirectory } from "../lib/memberDirectory";
import { PERMISSIONS_BY_CODE, type HrPermissionCode } from "../lib/permissions";
import { resolveTenantContext } from "../lib/tenantContext";
import { createConvexTenantContextLookups } from "../lib/tenantContextLookups";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { spendUsdThbRate } from "../lib/usdThbRate";
import { timezoneOffsetMinutes, toLocal } from "../model/hr/calendar";

/** The organization's date now, or null for an unsupported time zone. */
export function organizationToday(organization: Doc<"organizations">) {
  const offset = timezoneOffsetMinutes(organization.settings.timezone);
  return offset.ok ? toLocal(Date.now(), offset.value).date : null;
}

export async function jobContext(
  raw: MutationCtx,
  job: {
    readonly orgId: Id<"organizations">;
    /** Who planned the work; their access is checked again now. */
    readonly userId: Id<"users"> | undefined;
    /** What the planner must still hold: the gate of the planning command. */
    readonly permissionCode: HrPermissionCode;
    readonly source: string;
    readonly requestId: string;
  },
): Promise<TenantFunctionContext | null> {
  const { orgId, requestId } = job;
  const actor = job.userId ? await raw.db.get(job.userId) : null;
  const organization = await raw.db.get(orgId);
  if (!actor || !organization) return null;
  // This is a persisted delegation, never a client identity or fresh-auth claim.
  const identity = {
    subject: actor.clerkUserId,
    org_id: organization.clerkOrganizationId,
    tokenIdentifier: `${job.source}:${requestId}`,
    issuer: `internal-${job.source}`,
  };
  const resolved = await resolveTenantContext({
    requestId,
    identity,
    lookups: createConvexTenantContextLookups(raw, requestId),
  });
  if (!resolved.ok || resolved.context.organization._id !== orgId) return null;
  const permission = PERMISSIONS_BY_CODE.get(job.permissionCode);
  if (!permission || permission.requiresStepUp) return null;
  const tenant = resolved.context;
  const facts = await resolveAuthorizationFacts({
    permission,
    orgId,
    actorUserId: actor._id,
    membershipId: tenant.membership._id,
    now: Date.now(),
    lookups: createConvexAuthorizationLookups(raw, requestId),
  });
  if (
    !facts.ok ||
    !decideAuthorization({
      permission,
      actorUserId: actor._id,
      facts: facts.facts,
      policy: NO_AUTHORIZATION_POLICY_FACTS,
      now: Date.now(),
    }).allowed
  )
    return null;
  return {
    requestId,
    identity,
    tenant,
    permission,
    tenantDb: createTenantDocumentAccess(
      { orgId, requestId },
      createMutationTenantStorage(raw, requestId),
    ),
    members: createMemberDirectory(raw.db, orgId),
    usdThbRate: () => spendUsdThbRate(raw.db, Date.now()),
    scheduler: raw.scheduler,
  };
}
