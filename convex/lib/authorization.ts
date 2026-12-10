import type { DocumentByName } from "convex/server";
import type { GenericId } from "convex/values";

import type { DataModel } from "../schema";
import { AUTHORIZATION_DENIAL_CODE } from "../model/authorization/denialCodes";
import {
  PERMISSIONS_BY_CODE,
  evaluateAuthorization,
  type AuthorizationDecision,
  type AuthorizationInput,
  type PermissionDefinition,
} from "./permissions";
import type { TenantTableName } from "./schemaPolicy";
import type {
  MembershipDocument,
  MembershipId,
  MembershipWarehouseDocument,
  OrganizationId,
  UserId,
  WarehouseId,
} from "./tenantContext";
import { TENANT_TABLE_NAMES, type TenantDocumentAccess } from "./tenantDb";
import type { AuditOutcome, DenialReason } from "./validators";

export type MembershipRoleDocument = DocumentByName<
  DataModel,
  "membershipRoles"
>;
export type RoleDocument = DocumentByName<DataModel, "roles">;
export type RolePermissionDocument = DocumentByName<
  DataModel,
  "rolePermissions"
>;
export type EntitlementDocument = DocumentByName<DataModel, "entitlements">;
export type FeatureSwitchDocument = DocumentByName<
  DataModel,
  "featureSwitches"
>;
export type SessionsAuditDocument = DocumentByName<DataModel, "sessionsAudit">;
export type DeviceDocument = DocumentByName<DataModel, "devices">;

export type RoleId = GenericId<"roles">;
export type DeviceId = GenericId<"devices">;

export const STEP_UP_MAX_AGE_MS = 10 * 60 * 1000;

export const MEMBERSHIP_ROLE_LIMIT = 32;

/**
 * Most `rolePermissions` rows one grant load reads for a role; one more is
 * read to detect overflow, within the tenant page size of 100. The catalogue
 * is far smaller, so a role beyond it is corrupt and grants nothing.
 */
export const ROLE_PERMISSION_LIMIT = 99;

export const STEP_UP_EVENT_LIMIT = 16;

export const MAX_ENTITLEMENT_KEY_LENGTH = 64;

export const MAX_INSTALLATION_ID_LENGTH = 128;

export const MAX_POLICY_REFERENCE_LENGTH = 128;

export const AUTHORIZATION_DENIAL_MESSAGE =
  "This request was denied. Quote the request ID when asking for help.";

export { AUTHORIZATION_DENIAL_CODE };

export interface PublicAuthorizationDenial {
  readonly kind: "AUTHORIZATION_DENIED";
  readonly code: typeof AUTHORIZATION_DENIAL_CODE;
  readonly requestId: string;
  readonly message: string;
  /** The evaluator's reason code only: never a permission code or record. */
  readonly reason?: DenialReason;
}

export function toPublicAuthorizationDenial(
  requestId: string,
  reason?: DenialReason,
): PublicAuthorizationDenial {
  return Object.freeze({
    kind: "AUTHORIZATION_DENIED" as const,
    code: AUTHORIZATION_DENIAL_CODE,
    requestId,
    message: AUTHORIZATION_DENIAL_MESSAGE,
    ...(reason === undefined ? {} : { reason }),
  });
}

export type TenantFunctionKind = "query" | "mutation" | "action";

export interface AuthorizationDeclaration {
  readonly permissionCode: string;

  readonly targetTable: string;

  readonly hasWarehouseSelector: boolean;

  readonly hasPolicy: boolean;

  readonly entitlementKey?: string;
}

/** A declaration that cannot be enforced, raised at registration time. */
export class AuthorizationDeclarationError extends Error {
  override readonly name = "AuthorizationDeclarationError";
}

export function assertAuthorizationDeclaration(
  kind: TenantFunctionKind,
  declaration: AuthorizationDeclaration,
): PermissionDefinition {
  const { permissionCode, targetTable, entitlementKey } = declaration;

  const refusal = (problem: string): AuthorizationDeclarationError =>
    new AuthorizationDeclarationError(
      `${kind}WithOrg cannot register "${String(permissionCode)}": ${problem}`,
    );

  if (typeof permissionCode !== "string" || permissionCode.length === 0) {
    throw refusal("a permission code is required (INV-0006-01).");
  }

  const definition = PERMISSIONS_BY_CODE.get(permissionCode);
  if (definition === undefined) {
    throw refusal("the code-owned catalogue does not define it (INV-0006-02).");
  }
  if (definition.scope === "PLATFORM") {
    throw refusal(
      "a PLATFORM code is never granted to a tenant role (ADR-0006 §7).",
    );
  }

  if (!TENANT_TABLE_NAMES.has(targetTable as TenantTableName)) {
    throw refusal(
      `"${String(targetTable)}" is not a tenant table, so the audit row ` +
        "could not name a target.",
    );
  }

  if (definition.scope === "WAREHOUSE" && !declaration.hasWarehouseSelector) {
    throw refusal(
      "a WAREHOUSE permission needs a warehouseId selector so the target is " +
        "server-revalidated (INV-0006-04).",
    );
  }

  const needsPolicy =
    definition.requiresThreshold || definition.requiresMakerChecker;
  if (needsPolicy && kind === "action") {
    throw refusal(
      "threshold and maker-checker facts are computed in a transaction; " +
        "register this operation as a mutation the action calls.",
    );
  }
  if (needsPolicy && !declaration.hasPolicy) {
    throw refusal(
      "a threshold or maker-checker permission needs a server-side policy " +
        "callback (INV-0006-06).",
    );
  }
  if (!needsPolicy && declaration.hasPolicy) {
    throw refusal(
      "this permission needs no threshold or maker-checker facts, so a " +
        "policy callback would never be read.",
    );
  }

  if (entitlementKey !== undefined && !isBoundedKey(entitlementKey)) {
    throw refusal("the entitlement key is blank, padded, or too long.");
  }

  return definition;
}

export interface AnyAuthorizationDeclaration {
  readonly permissionCodes: readonly string[];
  readonly targetTable: string;
  readonly hasWarehouseSelector: boolean;
  readonly hasPolicy: boolean;
  readonly entitlementKey?: string;
}

/**
 * Most alternatives an OR gate may name; each costs one grant evaluation.
 * Home eligibility names 13 since the Access page joined it (Q1).
 */
export const MAX_ANY_PERMISSION_CODES = 16;

/**
 * An OR gate ("any of these codes") is restricted to plain organization
 * reads and writes: one code wins, so a code needing a warehouse target,
 * step-up, a threshold or maker-checker facts could be bypassed by another.
 * Each code is also checked as an ordinary declaration.
 */
export function assertAnyAuthorizationDeclaration(
  kind: TenantFunctionKind,
  declaration: AnyAuthorizationDeclaration,
): readonly PermissionDefinition[] {
  const { permissionCodes } = declaration;
  const refusal = (problem: string): AuthorizationDeclarationError =>
    new AuthorizationDeclarationError(
      `${kind}WithOrg cannot register anyPermissionCodes: ${problem}`,
    );

  if (kind === "action") throw refusal("actions take one permission code.");
  if (declaration.hasWarehouseSelector)
    throw refusal("a warehouse selector needs one WAREHOUSE permission.");
  if (declaration.hasPolicy)
    throw refusal("a policy callback needs one permission code.");
  if (declaration.entitlementKey !== undefined)
    throw refusal("an entitlement key needs one permission code.");
  if (
    !Array.isArray(permissionCodes) ||
    permissionCodes.length === 0 ||
    permissionCodes.length > MAX_ANY_PERMISSION_CODES
  )
    throw refusal(
      `between 1 and ${MAX_ANY_PERMISSION_CODES} codes are required.`,
    );
  if (new Set(permissionCodes).size !== permissionCodes.length)
    throw refusal("a code is listed twice.");

  return Object.freeze(
    permissionCodes.map((permissionCode) => {
      const definition = assertAuthorizationDeclaration(kind, {
        permissionCode,
        targetTable: declaration.targetTable,
        hasWarehouseSelector: false,
        hasPolicy: false,
      });
      if (definition.scope !== "ORG")
        throw refusal(`"${permissionCode}" is not an ORG permission.`);
      if (
        definition.requiresStepUp ||
        definition.requiresThreshold ||
        definition.requiresMakerChecker
      )
        throw refusal(
          `"${permissionCode}" needs step-up, threshold or maker-checker facts.`,
        );
      return definition;
    }),
  );
}

function isBoundedKey(
  value: unknown,
  maxLength = MAX_ENTITLEMENT_KEY_LENGTH,
): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value
  );
}

export function usableInstallationId(value: unknown): string | null {
  return isBoundedKey(value, MAX_INSTALLATION_ID_LENGTH) ? value : null;
}

export interface AuthorizationFactLookups {
  readonly findMembership: (input: {
    readonly orgId: OrganizationId;
    readonly userId: UserId;
  }) => Promise<MembershipDocument | null>;

  readonly listMembershipRoles: (input: {
    readonly orgId: OrganizationId;
    readonly membershipId: MembershipId;
    readonly limit: number;
  }) => Promise<readonly MembershipRoleDocument[]>;

  readonly findRole: (input: {
    readonly orgId: OrganizationId;
    readonly roleId: RoleId;
  }) => Promise<RoleDocument | null>;

  readonly findRolePermission: (input: {
    readonly orgId: OrganizationId;
    readonly roleId: RoleId;
    readonly permissionCode: string;
  }) => Promise<RolePermissionDocument | null>;

  /** Every code one role grants: one indexed range read, bounded by `limit`. */
  readonly listRolePermissions: (input: {
    readonly orgId: OrganizationId;
    readonly roleId: RoleId;
    readonly limit: number;
  }) => Promise<readonly RolePermissionDocument[]>;

  readonly findFeatureSwitch: (input: {
    readonly orgId: OrganizationId;
    readonly switchKey: string;
  }) => Promise<FeatureSwitchDocument | null>;

  readonly findMembershipWarehouse: (input: {
    readonly orgId: OrganizationId;
    readonly membershipId: MembershipId;
    readonly warehouseId: WarehouseId;
  }) => Promise<MembershipWarehouseDocument | null>;

  readonly findEntitlement: (input: {
    readonly orgId: OrganizationId;
    readonly key: string;
  }) => Promise<EntitlementDocument | null>;

  readonly listRecentSessionEvents: (input: {
    readonly orgId: OrganizationId;
    readonly userId: UserId;
    readonly notBefore: number;
    readonly limit: number;
  }) => Promise<readonly SessionsAuditDocument[]>;

  readonly findDeviceByInstallationId: (input: {
    readonly orgId: OrganizationId;
    readonly installationId: string;
  }) => Promise<DeviceDocument | null>;
}

export interface ResolveAuthorizationFactsInput {
  readonly permission: PermissionDefinition;

  readonly orgId: OrganizationId;

  readonly actorUserId: UserId;

  readonly membershipId: MembershipId;

  readonly targetWarehouseId?: WarehouseId;

  readonly entitlementKey?: string;
  /** A rollout switch this action also needs; unreadable means off. */
  readonly featureSwitchKey?: string;
  readonly now: number;
  readonly lookups: AuthorizationFactLookups;
}

export interface AuthorizationFacts {
  readonly membership: MembershipDocument;

  readonly granted: boolean;

  readonly warehouseIds: ReadonlySet<string>;
  readonly entitlementRequired: boolean;
  readonly entitlementEnabled: boolean;
  readonly featureSwitchRequired?: boolean;
  readonly featureSwitchEnabled?: boolean;

  readonly reverifiedAt?: number;
}

export type AuthorizationFactsResult =
  | { readonly ok: true; readonly facts: AuthorizationFacts }
  | { readonly ok: false; readonly reason: DenialReason };

export async function resolveAuthorizationFacts(
  input: ResolveAuthorizationFactsInput,
): Promise<AuthorizationFactsResult> {
  const {
    permission,
    orgId,
    actorUserId,
    membershipId,
    targetWarehouseId,
    entitlementKey,
    featureSwitchKey,
    now,
    lookups,
  } = input;

  const deny = (reason: DenialReason): AuthorizationFactsResult =>
    Object.freeze({ ok: false as const, reason });

  const membership = await lookups.findMembership({
    orgId,
    userId: actorUserId,
  });
  if (
    membership === null ||
    membership._id !== membershipId ||
    membership.orgId !== orgId ||
    membership.userId !== actorUserId
  ) {
    return deny("INACTIVE_MEMBERSHIP");
  }

  const roleGrants = await lookups.listMembershipRoles({
    orgId,
    membershipId,
    limit: MEMBERSHIP_ROLE_LIMIT,
  });
  if (!Array.isArray(roleGrants) || roleGrants.length > MEMBERSHIP_ROLE_LIMIT) {
    return deny("NO_PERMISSION");
  }

  let granted = false;
  for (const grant of roleGrants) {
    if (grant.orgId !== orgId || grant.membershipId !== membershipId) {
      return deny("NO_PERMISSION");
    }
    const role = await lookups.findRole({ orgId, roleId: grant.roleId });
    if (role === null) continue;
    if (role._id !== grant.roleId || role.orgId !== orgId) {
      return deny("NO_PERMISSION");
    }
    if (role.status !== "ACTIVE") continue;

    const rolePermission = await lookups.findRolePermission({
      orgId,
      roleId: role._id,
      permissionCode: permission.code,
    });
    if (rolePermission === null) continue;
    if (
      rolePermission.orgId !== orgId ||
      rolePermission.roleId !== role._id ||
      rolePermission.permissionCode !== permission.code
    ) {
      return deny("NO_PERMISSION");
    }
    granted = true;
    break;
  }

  const warehouseIds = new Set<string>();
  if (
    targetWarehouseId !== undefined &&
    membership.scopeMode === "WAREHOUSE_SCOPED"
  ) {
    const scope = await lookups.findMembershipWarehouse({
      orgId,
      membershipId,
      warehouseId: targetWarehouseId,
    });
    if (
      scope !== null &&
      scope.orgId === orgId &&
      scope.membershipId === membershipId &&
      scope.warehouseId === targetWarehouseId
    ) {
      warehouseIds.add(targetWarehouseId);
    }
  }

  const entitlementEnabled =
    entitlementKey !== undefined &&
    (await readEntitlement(lookups, orgId, entitlementKey));

  const featureSwitchEnabled =
    featureSwitchKey !== undefined &&
    (await readFeatureSwitch(lookups, orgId, featureSwitchKey));

  let reverifiedAt: number | undefined;
  if (permission.requiresStepUp) {
    const notBefore = now - STEP_UP_MAX_AGE_MS;
    const events = await lookups.listRecentSessionEvents({
      orgId,
      userId: actorUserId,
      notBefore,
      limit: STEP_UP_EVENT_LIMIT,
    });
    if (!Array.isArray(events) || events.length > STEP_UP_EVENT_LIMIT) {
      return deny("REVERIFICATION_REQUIRED");
    }
    for (const event of events) {
      if (
        event.orgId !== orgId ||
        event.userId !== actorUserId ||
        event.eventType !== "STEP_UP_VERIFIED" ||
        event.outcome !== "ALLOWED"
      ) {
        continue;
      }
      const stamp = event.reverifiedAt;
      if (
        typeof stamp !== "number" ||
        !Number.isFinite(stamp) ||
        stamp > now ||
        stamp < notBefore
      ) {
        continue;
      }
      if (reverifiedAt === undefined || stamp > reverifiedAt) {
        reverifiedAt = stamp;
      }
    }
  }

  return Object.freeze({
    ok: true as const,
    facts: Object.freeze({
      membership,
      granted,
      warehouseIds,
      entitlementRequired: entitlementKey !== undefined,
      entitlementEnabled,
      featureSwitchRequired: featureSwitchKey !== undefined,
      featureSwitchEnabled,
      ...(reverifiedAt === undefined ? {} : { reverifiedAt }),
    }),
  });
}

/**
 * Whether a rollout switch is on. Fails closed (E5.3): a missing row, a row
 * for another tenant or key, a non-boolean value, or a lookup that throws
 * all read as off.
 */
async function readFeatureSwitch(
  lookups: AuthorizationFactLookups,
  orgId: OrganizationId,
  switchKey: string,
): Promise<boolean> {
  try {
    const row: unknown = await lookups.findFeatureSwitch({ orgId, switchKey });
    // No row means nobody turned it off: rollout switches default on. A
    // malformed, ambiguous or unreadable row still reads as off (E5.3).
    if (row === null) return true;
    if (typeof row !== "object") return false;
    const candidate = row as Partial<FeatureSwitchDocument>;
    return (
      candidate.orgId === orgId &&
      candidate.switchKey === switchKey &&
      candidate.enabled === true
    );
  } catch {
    return false;
  }
}

/** Whether a module is on. Fails closed exactly like a switch (E5.3). */
async function readEntitlement(
  lookups: AuthorizationFactLookups,
  orgId: OrganizationId,
  key: string,
): Promise<boolean> {
  try {
    const row: unknown = await lookups.findEntitlement({ orgId, key });
    if (row === null || typeof row !== "object") return false;
    const candidate = row as Partial<EntitlementDocument>;
    return (
      candidate.orgId === orgId &&
      candidate.key === key &&
      candidate.enabled === true
    );
  } catch {
    return false;
  }
}

export interface AuthorizationPolicyFacts {
  readonly thresholdExceeded?: boolean;

  readonly thresholdApproved?: boolean;

  readonly makerUserId?: string;

  readonly approvalSatisfied?: boolean;
}

export const NO_AUTHORIZATION_POLICY_FACTS: AuthorizationPolicyFacts =
  Object.freeze({});

export function sanitizeAuthorizationPolicyFacts(
  value: unknown,
): AuthorizationPolicyFacts {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return NO_AUTHORIZATION_POLICY_FACTS;
  }
  const record = value as Record<string, unknown>;
  const flag = (key: string): boolean | undefined =>
    typeof record[key] === "boolean" ? (record[key] as boolean) : undefined;

  const thresholdExceeded = flag("thresholdExceeded");
  const thresholdApproved = flag("thresholdApproved");
  const approvalSatisfied = flag("approvalSatisfied");
  const makerUserId = record["makerUserId"];

  return Object.freeze({
    ...(thresholdExceeded === undefined ? {} : { thresholdExceeded }),
    ...(thresholdApproved === undefined ? {} : { thresholdApproved }),
    ...(approvalSatisfied === undefined ? {} : { approvalSatisfied }),
    ...(isBoundedKey(makerUserId, MAX_POLICY_REFERENCE_LENGTH)
      ? { makerUserId }
      : {}),
  });
}

export interface DecideAuthorizationInput {
  readonly permission: PermissionDefinition;
  readonly actorUserId: UserId;
  readonly facts: AuthorizationFacts;
  readonly policy: AuthorizationPolicyFacts;

  readonly targetWarehouseId?: WarehouseId;
  readonly now: number;
}

export function decideAuthorization(
  input: DecideAuthorizationInput,
): AuthorizationDecision {
  const { permission, facts, policy, actorUserId, now } = input;
  const membership = facts.membership;
  const target =
    permission.scope === "WAREHOUSE" ? input.targetWarehouseId : undefined;

  const evaluatorInput: AuthorizationInput = {
    permissionCode: permission.code,
    actorUserId,
    membershipStatus: membership.status,
    membershipEffectiveFrom: membership.effectiveFrom,
    ...(membership.effectiveTo === undefined
      ? {}
      : { membershipEffectiveTo: membership.effectiveTo }),
    scopeMode: membership.scopeMode,
    warehouseIds: facts.warehouseIds,
    ...(target === undefined ? {} : { targetWarehouseId: target }),
    grantedPermissionCodes: facts.granted
      ? new Set([permission.code])
      : new Set<string>(),
    now,
    ...(facts.reverifiedAt === undefined
      ? {}
      : { reverifiedAt: facts.reverifiedAt }),
    maxStepUpAgeMs: STEP_UP_MAX_AGE_MS,
    entitlementRequired: facts.entitlementRequired,
    entitlementEnabled: facts.entitlementEnabled,
    featureSwitchRequired: facts.featureSwitchRequired === true,
    featureSwitchEnabled: facts.featureSwitchEnabled === true,
    ...(policy.thresholdExceeded === undefined
      ? {}
      : { thresholdExceeded: policy.thresholdExceeded }),
    ...(policy.thresholdApproved === undefined
      ? {}
      : { thresholdApproved: policy.thresholdApproved }),
    ...(policy.approvalSatisfied === undefined
      ? {}
      : { approvalSatisfied: policy.approvalSatisfied }),
    ...(policy.makerUserId === undefined
      ? {}
      : { makerUserId: policy.makerUserId }),
  };

  return evaluateAuthorization(evaluatorInput);
}

export type ShadowDifference =
  | "NONE"
  /** Today's code allows the action and the grid code denies it. */
  | "LEGACY_ONLY"
  /** The grid code allows the action and today's code denies it. */
  | "GRANULAR_ONLY"
  /** Both deny, for different reasons. */
  | "REASON";

export interface ShadowComparison {
  readonly matches: boolean;
  readonly difference: ShadowDifference;
  readonly legacy: AuthorizationDecision;
  readonly granular: AuthorizationDecision;
}

/**
 * Compares the legacy and the granular decision for one (membership,
 * feature, action) tuple, for shadow mode and the move gate (E7.2). The
 * caller evaluates both on the same facts; only the code and any rollout
 * switch differ. Pure.
 */
export function evaluateShadowComparison(input: {
  readonly legacy: AuthorizationDecision;
  readonly granular: AuthorizationDecision;
}): ShadowComparison {
  const { legacy, granular } = input;
  const difference: ShadowDifference =
    legacy.allowed && !granular.allowed
      ? "LEGACY_ONLY"
      : !legacy.allowed && granular.allowed
        ? "GRANULAR_ONLY"
        : !legacy.allowed &&
            !granular.allowed &&
            legacy.reason !== granular.reason
          ? "REASON"
          : "NONE";
  return Object.freeze({
    matches: difference === "NONE",
    difference,
    legacy,
    granular,
  });
}

export interface AuthorizationAuditInput {
  readonly requestId: string;
  readonly occurredAt: number;
  readonly actorUserId: UserId;
  readonly permissionCode: string;
  readonly entityTable: TenantTableName;

  readonly entityId?: string;

  readonly warehouseId?: WarehouseId;

  readonly deviceId?: DeviceId;
  readonly outcome: AuditOutcome;

  readonly denialReason?: DenialReason;
  /** Shadow mode only, when the grid decision differs (E7.2). */
  readonly shadow?: AuthorizationShadowAudit;
}

export interface AuthorizationShadowAudit {
  readonly permissionCode: string;
  readonly difference: Exclude<ShadowDifference, "NONE">;
  readonly outcome: AuditOutcome;
  readonly denialReason?: DenialReason;
}

export type AuthorizationAuditRow = {
  readonly occurredAt: number;
  readonly actorKind: "USER";
  readonly actorUserId: UserId;
  readonly action: string;
  readonly permissionCode: string;
  readonly entityTable: string;
  readonly entityId?: string;
  readonly warehouseId?: WarehouseId;
  readonly outcome: AuditOutcome;
  readonly denialReason?: DenialReason;
  readonly requestId: string;
  readonly deviceId?: DeviceId;
  readonly shadow?: AuthorizationShadowAudit;
};

export function authorizationAuditRow(
  input: AuthorizationAuditInput,
): AuthorizationAuditRow {
  return Object.freeze({
    occurredAt: input.occurredAt,
    actorKind: "USER" as const,
    actorUserId: input.actorUserId,
    action: input.permissionCode,
    permissionCode: input.permissionCode,
    entityTable: input.entityTable,
    ...(input.entityId === undefined ? {} : { entityId: input.entityId }),
    ...(input.warehouseId === undefined
      ? {}
      : { warehouseId: input.warehouseId }),
    outcome: input.outcome,
    ...(input.denialReason === undefined
      ? {}
      : { denialReason: input.denialReason }),
    requestId: input.requestId,
    ...(input.deviceId === undefined ? {} : { deviceId: input.deviceId }),
    ...(input.shadow === undefined ? {} : { shadow: input.shadow }),
  });
}

export async function appendAuthorizationAudit(
  tenantDb: TenantDocumentAccess,
  input: AuthorizationAuditInput,
): Promise<void> {
  await tenantDb.insert("auditEvents", authorizationAuditRow(input));
}
