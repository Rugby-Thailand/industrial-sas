import { createPermissionGrants } from "./navigationGrants";
import { createAiUsagePort, type AiUsagePort } from "./aiUsage";
import {
  actionGeneric,
  internalMutationGeneric,
  makeFunctionReference,
  mutationGeneric,
  queryGeneric,
  type ArgsArrayForOptionalValidator,
  type ArgsArrayToObject,
  type DefaultArgsForOptionalValidator,
  type GenericActionCtx,
  type GenericMutationCtx,
  type GenericQueryCtx,
  type RegisteredAction,
  type RegisteredMutation,
  type RegisteredQuery,
  type ReturnValueForOptionalValidator,
  type UserIdentity,
} from "convex/server";
import {
  ConvexError,
  v,
  type Infer,
  type PropertyValidators,
  type Validator,
  type Value,
} from "convex/values";

import type { DataModel } from "../schema";
import { mutationPorts, type MutationPorts } from "./tenantMutationPorts";
import {
  AUTHORIZATION_DENIAL_CODE,
  AUTHORIZATION_DENIAL_MESSAGE,
  AuthorizationDeclarationError,
  NO_AUTHORIZATION_POLICY_FACTS,
  appendAuthorizationAudit,
  assertAnyAuthorizationDeclaration,
  assertAuthorizationDeclaration,
  decideAuthorization,
  resolveAuthorizationFacts,
  sanitizeAuthorizationPolicyFacts,
  toPublicAuthorizationDenial,
  type AuthorizationPolicyFacts,
  type PublicAuthorizationDenial,
  type TenantFunctionKind,
} from "./authorization";
import {
  assertActionRateLimit,
  consumeActionQuota,
  type ActionQuotaVerdict,
  type ActionRateLimit,
} from "./actionQuota";
import { createConvexAuthorizationLookups } from "./authorizationLookupsConvex";
import type { PermissionDefinition } from "./permissions";
import {
  createMemberDirectory,
  type MemberDirectoryPort,
} from "./memberDirectory";
import type { TenantTableName } from "./schemaPolicy";
import {
  decideSplitGate,
  splitSpecOf,
  type GranularOverride,
  type SplitPermissionGate,
  type SplitSpec,
} from "./splitPermissionGate";
import {
  refuseProjectedSourceWrites,
  resolveDeviceCorrelation,
  verifiedTargetId,
} from "./tenantRequestTargets";
import {
  TENANT_CONTEXT_DENIAL_CODES,
  TENANT_CONTEXT_DENIAL_MESSAGE,
  resolveTenantContext,
  toPublicDenial,
  type ActiveTenantContext,
  type OrganizationId,
  type WarehouseId,
} from "./tenantContext";
import { createConvexTenantContextLookups } from "./tenantContextLookups";
import {
  createTenantDocumentAccess,
  TENANT_DB_ERROR_CODES,
  TenantDbError,
  type TenantDocumentAccess,
} from "./tenantDb";
import {
  createMutationTenantStorage,
  createQueryTenantStorage,
} from "./tenantStorage";
import { denialReason, type DenialReason } from "./validators";
import {
  MAX_CLERK_ID_LENGTH,
  isReadRetryAttempt,
  type PreconditionFailureCode,
  type QuickMenuClerkScope,
} from "../model/home/quickMenu";

type FunctionValidator =
  PropertyValidators | Validator<unknown, "required", string> | void;

type IsAny<Value> = 0 extends 1 & Value ? true : false;

// The handler may return void for null, but an authorized value is serialized
// inside an object. Its concrete validator defines the wire type.
type RegisteredReturn<ReturnsValidator extends FunctionValidator, ReturnValue> =
  IsAny<Awaited<ReturnValueForOptionalValidator<ReturnsValidator>>> extends true
    ? Awaited<ReturnValue>
    : ReturnsValidator extends Validator<unknown, "required", string>
      ? Infer<ReturnsValidator>
      : Awaited<ReturnValueForOptionalValidator<ReturnsValidator>>;

export interface TenantFunctionContext extends Partial<MutationPorts> {
  readonly requestId: string;
  readonly identity: UserIdentity;
  readonly tenant: ActiveTenantContext;
  readonly tenantDb: TenantDocumentAccess;
  /** Query-only facts share the authorization snapshot, never mutation writes. */
  readonly permissionGrants?: (
    codes: readonly string[],
  ) => Promise<readonly string[]>;
  /** Members of the active organization only; see `memberDirectory.ts`. */
  readonly members: MemberDirectoryPort;

  readonly permission: PermissionDefinition;
}

export interface TenantActionFunctionContext {
  readonly aiUsage: AiUsagePort;
  readonly requestId: string;
  readonly identity: UserIdentity;
  readonly tenant: ActiveTenantContext;
  readonly permission: PermissionDefinition;
  /**
   * Present when the action declares `rateLimit`: the persisted per-actor
   * quota consumed by the authorization preflight. The handler must refuse
   * the work when `allowed` is false.
   */
  readonly quota?: ActionQuotaVerdict;
}

export interface TenantPolicyContext {
  readonly requestId: string;
  readonly tenant: ActiveTenantContext;
  readonly tenantDb: TenantDocumentAccess;
  readonly permission: PermissionDefinition;
  /** The clock the decision is made against, so a policy cannot use its own. */
  readonly now: number;
}

export interface PublicTenantFunctionFailure {
  readonly [key: string]: Value | undefined;
  readonly code: string;
  readonly requestId: string;
}

export type TenantFunctionOutcome<Value> =
  | { readonly ok: true; readonly requestId: string; readonly value: Value }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly denial: PublicAuthorizationDenial;
    };

export interface TenantFunctionTarget<Args> {
  readonly table: TenantTableName;
  readonly id?: (args: Args) => string | undefined;
}

/**
 * Exactly one gate: a single `permissionCode`, or `anyPermissionCodes`, a
 * restricted OR gate of plain ORG codes (queries and mutations only; see
 * `assertAnyAuthorizationDeclaration`). The first granted code wins and is
 * `ctx.permission`; a denied mutation audits the first code.
 */
type PermissionGate =
  | ({
      readonly permissionCode: string;
      readonly anyPermissionCodes?: never;
      readonly entitlementKeyByPermission?: never;
    } & SplitPermissionGate)
  | {
      readonly anyPermissionCodes: readonly string[];
      readonly permissionCode?: never;
      readonly entitlementKeyByPermission?: Readonly<Record<string, string>>;
    };

/**
 * Checked after the session resolves and before authorization, so a
 * mismatch writes no audit row and touches no document. A selector that
 * returns undefined skips its check.
 */
export interface TenantPreconditions<Args> {
  /** The Clerk organization and user the caller believes is active. */
  readonly expectedClerkScope?: (args: Args) => QuickMenuClerkScope | undefined;
  /** The Convex user ID the caller believes is acting. */
  readonly expectedActorUserId?: (args: Args) => string | undefined;
  /** An optional bounded integer used only to restart a live read. */
  readonly readRetryAttempt?: (args: Args) => number | undefined;
}

type TenantFunctionDefinition<
  ArgsValidator extends FunctionValidator,
  ReturnsValidator extends FunctionValidator,
  ReturnValue,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator>,
> = PermissionGate & {
  readonly args?: ArgsValidator;
  readonly returns?: ReturnsValidator;

  readonly preconditions?: TenantPreconditions<OneOrZeroArgs[0]>;

  readonly target: TenantFunctionTarget<OneOrZeroArgs[0]>;

  readonly entitlementKey?: string;

  readonly warehouseId?: (args: OneOrZeroArgs[0]) => WarehouseId | undefined;

  readonly installationId?: (args: OneOrZeroArgs[0]) => string | undefined;

  readonly policy?: (
    ctx: TenantPolicyContext,
    ...args: OneOrZeroArgs
  ) => AuthorizationPolicyFacts | Promise<AuthorizationPolicyFacts>;
  readonly granularOverride?: GranularOverride<
    TenantPolicyContext,
    OneOrZeroArgs
  >;
  readonly handler: (
    ctx: TenantFunctionContext,
    ...args: OneOrZeroArgs
  ) => ReturnValue;
};

/**
 * The owner of a mutation's derived writes: it wraps the handler's database
 * to observe source writes and `flush` completes the derived rows before the
 * transaction commits. Declared by the feature that owns those rows, so a
 * mutation's interface shows every projection it maintains.
 */
export type TenantWriteOwner = (input: {
  readonly db: TenantDocumentAccess;
  readonly orgId: OrganizationId;
  readonly scheduler: GenericMutationCtx<DataModel>["scheduler"];
}) => {
  readonly db: TenantDocumentAccess;
  readonly flush: () => Promise<void>;
};

type TenantMutationDefinition<
  ArgsValidator extends FunctionValidator,
  ReturnsValidator extends FunctionValidator,
  ReturnValue,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator>,
> = TenantFunctionDefinition<
  ArgsValidator,
  ReturnsValidator,
  ReturnValue,
  OneOrZeroArgs
> & {
  /** Required to write a table in `PROJECTED_SOURCE_TABLES`. */
  readonly writer?: TenantWriteOwner;
};

type TenantActionDefinition<
  ArgsValidator extends FunctionValidator,
  ReturnsValidator extends FunctionValidator,
  ReturnValue,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator>,
> = {
  readonly args?: ArgsValidator;
  readonly returns?: ReturnsValidator;
  readonly permissionCode: string;
  readonly target: TenantFunctionTarget<OneOrZeroArgs[0]>;
  readonly legacyPermissionCode?: string;
  readonly featureSwitchKey?: string;
  readonly entitlementKey?: string;
  readonly warehouseId?: (args: OneOrZeroArgs[0]) => WarehouseId | undefined;
  readonly installationId?: (args: OneOrZeroArgs[0]) => string | undefined;

  /** A persisted per-actor quota, consumed only after authorization passes. */
  readonly rateLimit?: ActionRateLimit;
  readonly handler: (
    ctx: TenantActionFunctionContext,
    ...args: OneOrZeroArgs
  ) => ReturnValue;
};

type RawTenantContext =
  GenericQueryCtx<DataModel> | GenericMutationCtx<DataModel>;

type StorageFactory = (
  ctx: RawTenantContext,
  requestId: string,
) => Parameters<typeof createTenantDocumentAccess>[1];

class SafeTenantFunctionFailure extends Error {
  readonly data: Value;

  constructor(data: Value) {
    super("Tenant function denied the request.");
    this.name = "SafeTenantFunctionFailure";
    this.data = data;
  }
}

export function mintRequestId(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff) {
    throw new Error("Cannot mint a request ID from this clock value.");
  }

  const bytes = new Uint8Array(16);
  const random = new Uint8Array(10);
  crypto.getRandomValues(random);

  let timestamp = now;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  bytes[6] = 0x70 | (random[0]! & 0x0f);
  bytes[7] = random[1]!;
  bytes[8] = 0x80 | (random[2]! & 0x3f);
  for (let index = 9; index < 16; index += 1) {
    bytes[index] = random[index - 6]!;
  }

  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

function internalFailure(requestId: string): PublicTenantFunctionFailure {
  return Object.freeze({ code: "INTERNAL_ERROR", requestId });
}

function publicDatabaseFailure(error: TenantDbError): Value {
  return { ...error.toPublic() };
}

function isSafePreflightFailure(data: Value, requestId: string): boolean {
  if (data === null || Array.isArray(data) || typeof data !== "object") {
    return false;
  }
  if (Object.getPrototypeOf(data) !== Object.prototype) return false;
  const record = data as { readonly [key: string]: Value | undefined };
  if (record.requestId !== requestId || typeof record.code !== "string") {
    return false;
  }

  const keys = Object.keys(record).sort();
  const databaseFailure =
    keys.join(",") === "code,requestId" &&
    (TENANT_DB_ERROR_CODES as readonly string[]).includes(record.code);
  const contextFailure =
    keys.join(",") === "code,kind,message,requestId" &&
    record.kind === "TENANT_CONTEXT_DENIED" &&
    record.message === TENANT_CONTEXT_DENIAL_MESSAGE &&
    (TENANT_CONTEXT_DENIAL_CODES as readonly string[]).includes(record.code);
  return databaseFailure || contextFailure;
}

const denialValidator = v.object({
  kind: v.literal("AUTHORIZATION_DENIED"),
  code: v.literal(AUTHORIZATION_DENIAL_CODE),
  requestId: v.string(),
  message: v.literal(AUTHORIZATION_DENIAL_MESSAGE),
  reason: v.optional(denialReason),
});

function isValidator(
  value: PropertyValidators | Validator<unknown, "required", string>,
): value is Validator<unknown, "required", string> {
  return "isConvexValidator" in value;
}

function outcomeReturns(
  returns: PropertyValidators | Validator<unknown, "required", string>,
): Validator<unknown, "required", string> {
  const value = isValidator(returns) ? returns : v.object(returns);
  return v.union(
    v.object({ ok: v.literal(true), requestId: v.string(), value }),
    v.object({
      ok: v.literal(false),
      requestId: v.string(),
      denial: denialValidator,
    }),
  ) as unknown as Validator<unknown, "required", string>;
}

interface AuthorizationSpec<Args extends readonly unknown[]> extends SplitSpec<
  TenantPolicyContext,
  Args
> {
  /** The single code, or the first OR alternative (audited on denial). */
  readonly permission: PermissionDefinition;
  /** Present for an OR gate: every alternative, in declaration order. */
  readonly alternatives?: readonly PermissionDefinition[];
  readonly entitlementKeyByPermission?: ReadonlyMap<string, string>;
  readonly preconditions?: TenantPreconditions<Args[0]>;
  readonly target: TenantFunctionTarget<Args[0]>;
  readonly entitlementKey?: string;
  readonly installationId?: (args: Args[0]) => string | undefined;
  readonly policy?: (
    ctx: TenantPolicyContext,
    ...args: Args
  ) => AuthorizationPolicyFacts | Promise<AuthorizationPolicyFacts>;
}

async function authorizeTenantRequest<Args extends readonly unknown[]>(input: {
  readonly rawContext: RawTenantContext;
  readonly requestId: string;
  readonly tenant: ActiveTenantContext;
  readonly tenantDb: TenantDocumentAccess;
  readonly spec: AuthorizationSpec<Args>;
  readonly args: Args;
  readonly audit: boolean;
  readonly lookups?: ReturnType<typeof createConvexAuthorizationLookups>;
}): Promise<PermissionDefinition | DenialReason> {
  const { rawContext, requestId, tenant, tenantDb, spec, args, audit } = input;
  // A document's server creation time is a trusted lower bound on now. For
  // memberships already effective at creation, with no expiry, the verdict is
  // time-independent. Avoid a wall-clock dependency so Convex can reuse reads.
  // Expiring/future memberships, step-up, policies and audited writes retain
  // the real clock. Membership/role changes still invalidate cached queries.
  const membership = tenant.membership;
  const candidates = spec.alternatives ?? [spec.permission];
  const now =
    !audit &&
    spec.policy === undefined &&
    !candidates.some((candidate) => candidate.requiresStepUp) &&
    membership.effectiveTo === undefined &&
    membership.effectiveFrom <= membership._creationTime
      ? membership._creationTime
      : Date.now();
  const orgId = tenant.organization._id;
  const actorUserId = tenant.actor._id;

  const targetWarehouseId = tenant.warehouse?._id;
  const lookups =
    input.lookups ?? createConvexAuthorizationLookups(rawContext, requestId);
  // Both of these exist only to fill in the audit row, so they are not read on a
  // path that cannot write one. Neither is an input to the decision: a device
  // grants nothing, and a target is what the attempt was aimed at.
  const deviceId = audit
    ? await resolveDeviceCorrelation({
        lookups,
        orgId,
        installationId: spec.installationId?.(args[0]),
      })
    : undefined;
  const entityId = audit
    ? await verifiedTargetId({
        tenantDb,
        table: spec.target.table,
        id: spec.target.id?.(args[0]),
      })
    : undefined;

  const denialReasonFor = async (
    permission: PermissionDefinition,
    featureSwitchKey?: string,
  ): Promise<DenialReason | undefined> => {
    const entitlementKey =
      spec.entitlementKeyByPermission?.get(permission.code) ??
      spec.entitlementKey;
    const facts = await resolveAuthorizationFacts({
      permission,
      orgId,
      actorUserId,
      membershipId: tenant.membership._id,
      ...(targetWarehouseId === undefined ? {} : { targetWarehouseId }),
      ...(entitlementKey === undefined ? {} : { entitlementKey }),
      ...(featureSwitchKey === undefined ? {} : { featureSwitchKey }),
      now,
      lookups,
    });

    if (!facts.ok) return facts.reason;
    let policyFacts = NO_AUTHORIZATION_POLICY_FACTS;
    if (spec.policy !== undefined) {
      try {
        policyFacts = sanitizeAuthorizationPolicyFacts(
          await spec.policy(
            Object.freeze({ requestId, tenant, tenantDb, permission, now }),
            ...args,
          ),
        );
      } catch {
        policyFacts = NO_AUTHORIZATION_POLICY_FACTS;
      }
    }
    const decision = decideAuthorization({
      permission,
      actorUserId,
      facts: facts.facts,
      policy: policyFacts,
      ...(targetWarehouseId === undefined ? {} : { targetWarehouseId }),
      now,
    });
    return decision.allowed ? undefined : decision.reason;
  };

  // An OR gate evaluates each alternative in order; the first allowed one
  // wins. A denial reports the first alternative's reason.
  let winner: PermissionDefinition | null = null;
  let reason: DenialReason | undefined;
  let gate: Awaited<ReturnType<typeof decideSplitGate>> | undefined;
  if (spec.alternatives === undefined) {
    gate = await decideSplitGate(
      {
        permission: spec.permission,
        split: spec,
        mode: tenant.organization.permissionMode,
        audit,
        overrideContext: (permission) =>
          Object.freeze({ requestId, tenant, tenantDb, permission, now }),
        args,
      },
      denialReasonFor,
    );
    ({ winner, reason } = gate);
  }
  for (const candidate of gate === undefined ? candidates : []) {
    const candidateReason = await denialReasonFor(candidate);
    if (candidateReason === undefined) {
      winner = candidate;
      reason = undefined;
      break;
    }
    reason ??= candidateReason;
  }

  if (audit) {
    await appendAuthorizationAudit(tenantDb, {
      requestId,
      occurredAt: now,
      actorUserId,
      permissionCode: (winner ?? gate?.enforced ?? spec.permission).code,
      entityTable: spec.target.table,
      ...(entityId === undefined ? {} : { entityId }),
      ...(targetWarehouseId === undefined
        ? {}
        : { warehouseId: targetWarehouseId }),
      ...(deviceId === undefined ? {} : { deviceId }),
      outcome: reason === undefined ? "ALLOWED" : "DENIED",
      ...(reason === undefined ? {} : { denialReason: reason }),
      ...(gate?.shadow === undefined ? {} : { shadow: gate.shadow }),
    });
  }

  // The winning code, else the reason the caller is told (E3.4).
  return winner ?? reason ?? "NO_PERMISSION";
}

const isBoundedClerkId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_CLERK_ID_LENGTH;

/** The first failed precondition, or null; reads nothing from the database. */
export function preconditionFailure<Args>(
  preconditions: TenantPreconditions<Args> | undefined,
  args: Args,
  tenant: ActiveTenantContext,
): { readonly code: PreconditionFailureCode; readonly field?: string } | null {
  if (preconditions === undefined) return null;
  const attempt = preconditions.readRetryAttempt?.(args);
  if (attempt !== undefined && !isReadRetryAttempt(attempt))
    return { code: "INVALID_INPUT", field: "readRetryAttempt" };
  const scope = preconditions.expectedClerkScope?.(args);
  if (scope !== undefined) {
    if (
      !isBoundedClerkId(scope.clerkOrgId) ||
      !isBoundedClerkId(scope.clerkUserId)
    )
      return { code: "INVALID_INPUT", field: "expectedClerkScope" };
    if (
      scope.clerkOrgId !== tenant.organization.clerkOrganizationId ||
      scope.clerkUserId !== tenant.actor.clerkUserId
    )
      return { code: "TENANT_SCOPE_MISMATCH" };
  }
  const actorUserId = preconditions.expectedActorUserId?.(args);
  if (actorUserId !== undefined && actorUserId !== tenant.actor._id)
    return { code: "ACTOR_SCOPE_MISMATCH" };
  return null;
}

async function runTenantHandler<Args extends readonly unknown[], ReturnValue>(
  rawContext: RawTenantContext,
  args: Args,
  warehouseId: ((args: Args[0]) => WarehouseId | undefined) | undefined,
  spec: AuthorizationSpec<Args>,
  storageFactory: StorageFactory,
  audit: boolean,
  handler: (ctx: TenantFunctionContext, ...args: Args) => ReturnValue,
  writer?: TenantWriteOwner,
): Promise<TenantFunctionOutcome<Awaited<ReturnValue>>> {
  // Query IDs correlate cached results; they are not audit timestamps.
  const requestId = audit ? mintRequestId() : crypto.randomUUID();

  try {
    const identity = await rawContext.auth.getUserIdentity();
    const selectedWarehouse = warehouseId?.(args[0]);
    const contextLookups = createConvexTenantContextLookups(
      rawContext,
      requestId,
      !audit,
    );
    const resolved = await resolveTenantContext({
      requestId,
      identity,
      lookups: contextLookups,
      ...(selectedWarehouse === undefined
        ? {}
        : { warehouseId: selectedWarehouse }),
    });

    if (!resolved.ok) {
      throw new SafeTenantFunctionFailure(toPublicDenial(resolved.denial));
    }

    const precondition = preconditionFailure(
      spec.preconditions,
      args[0],
      resolved.context,
    );
    if (precondition !== null) {
      throw new SafeTenantFunctionFailure({ ...precondition, requestId });
    }

    const sourceDb = createTenantDocumentAccess(
      { orgId: resolved.context.organization._id, requestId },
      storageFactory(rawContext, requestId),
    );

    // Only a mutation's declared writer may write a projected source table,
    // so no derived row is left stale by a writer that forgot it.
    const owned =
      audit && writer !== undefined && "scheduler" in rawContext
        ? writer({
            db: sourceDb,
            orgId: resolved.context.organization._id,
            scheduler: rawContext.scheduler,
          })
        : undefined;
    const tenantDb =
      owned?.db ?? (audit ? refuseProjectedSourceWrites(sourceDb) : sourceDb);

    const authorizationLookups = createConvexAuthorizationLookups(
      rawContext,
      requestId,
      contextLookups,
      !audit,
    );
    const granted = await authorizeTenantRequest({
      rawContext,
      requestId,
      tenant: resolved.context,
      tenantDb,
      spec,
      args,
      audit,
      lookups: authorizationLookups,
    });
    if (typeof granted === "string") {
      return Object.freeze({
        ok: false as const,
        requestId,
        denial: toPublicAuthorizationDenial(requestId, granted),
      });
    }

    const narrowed = Object.freeze({
      requestId,
      identity: identity!,
      tenant: resolved.context,
      tenantDb,
      ...(!audit
        ? {
            permissionGrants: createPermissionGrants(
              resolved.context,
              authorizationLookups,
            ),
          }
        : {}),
      members: createMemberDirectory(
        rawContext.db,
        resolved.context.organization._id,
        !audit,
      ),
      permission: granted,
      ...("scheduler" in rawContext ? mutationPorts(rawContext) : {}),
    });

    const value = (await handler(narrowed, ...args)) as Awaited<ReturnValue>;
    await owned?.flush();
    return Object.freeze({ ok: true as const, requestId, value });
  } catch (error) {
    if (error instanceof SafeTenantFunctionFailure) {
      throw new ConvexError(error.data);
    }
    if (error instanceof TenantDbError) {
      throw new ConvexError(publicDatabaseFailure(error));
    }
    throw new ConvexError(internalFailure(requestId));
  }
}

export const actionAuthorizationPreflight = internalMutationGeneric({
  args: {
    requestId: v.string(),
    permissionCode: v.string(),
    legacyPermissionCode: v.optional(v.string()),
    featureSwitchKey: v.optional(v.string()),
    targetTable: v.string(),
    targetId: v.optional(v.string()),
    warehouseId: v.optional(v.id("warehouses")),
    installationId: v.optional(v.string()),
    entitlementKey: v.optional(v.string()),
    rateLimit: v.optional(
      v.object({ key: v.string(), limit: v.number(), windowMs: v.number() }),
    ),
  },
  handler: async (ctx, args) => {
    const { requestId } = args;
    try {
      const declare = (permissionCode: string) =>
        assertAuthorizationDeclaration("action", {
          permissionCode,
          targetTable: args.targetTable,
          hasWarehouseSelector: args.warehouseId !== undefined,
          hasPolicy: false,
          ...(args.entitlementKey === undefined
            ? {}
            : { entitlementKey: args.entitlementKey }),
        });
      const permission = declare(args.permissionCode);

      const resolved = await resolveTenantContext({
        requestId,
        identity: await ctx.auth.getUserIdentity(),
        lookups: createConvexTenantContextLookups(ctx, requestId),
        ...(args.warehouseId === undefined
          ? {}
          : { warehouseId: args.warehouseId }),
      });
      if (!resolved.ok) throw new ConvexError(toPublicDenial(resolved.denial));

      const tenantDb = createTenantDocumentAccess(
        { orgId: resolved.context.organization._id, requestId },
        createMutationTenantStorage(ctx, requestId),
      );
      const granted = await authorizeTenantRequest({
        rawContext: ctx,
        requestId,
        tenant: resolved.context,
        tenantDb,
        spec: {
          permission,
          ...splitSpecOf("action", args, permission, false, declare),
          target: {
            table: args.targetTable as TenantTableName,
            ...(args.targetId === undefined ? {} : { id: () => args.targetId }),
          },
          ...(args.entitlementKey === undefined
            ? {}
            : { entitlementKey: args.entitlementKey }),
          ...(args.installationId === undefined
            ? {}
            : { installationId: () => args.installationId }),
        },
        args: [undefined] as [undefined],
        audit: true,
      });

      if (typeof granted === "string")
        return { ok: false as const, reason: granted };
      if (args.rateLimit === undefined)
        return { ok: true as const, context: resolved.context };
      assertActionRateLimit(args.rateLimit);
      return {
        ok: true as const,
        context: resolved.context,
        quota: await consumeActionQuota(
          tenantDb,
          resolved.context.actor._id,
          args.rateLimit,
          Date.now(),
        ),
      };
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      if (error instanceof TenantDbError) {
        throw new ConvexError(publicDatabaseFailure(error));
      }
      throw new ConvexError(internalFailure(requestId));
    }
  },
});

type PreflightVerdict =
  | {
      readonly ok: true;
      readonly context: ActiveTenantContext;
      readonly quota?: ActionQuotaVerdict;
    }
  | { readonly ok: false; readonly reason: DenialReason };

const actionAuthorizationPreflightReference = makeFunctionReference<
  "mutation",
  {
    readonly requestId: string;
    readonly permissionCode: string;
    readonly legacyPermissionCode?: string;
    readonly featureSwitchKey?: string;
    readonly targetTable: string;
    readonly targetId?: string;
    readonly warehouseId?: WarehouseId;
    readonly installationId?: string;
    readonly entitlementKey?: string;
    readonly rateLimit?: ActionRateLimit;
  },
  PreflightVerdict
>("lib/tenantFunctions:actionAuthorizationPreflight");

async function runTenantAction<Args extends readonly unknown[], ReturnValue>(
  rawContext: GenericActionCtx<DataModel>,
  args: Args,
  warehouseId: ((args: Args[0]) => WarehouseId | undefined) | undefined,
  spec: AuthorizationSpec<Args>,
  rateLimit: ActionRateLimit | undefined,
  handler: (ctx: TenantActionFunctionContext, ...args: Args) => ReturnValue,
): Promise<TenantFunctionOutcome<Awaited<ReturnValue>>> {
  const requestId = mintRequestId();
  let identity: UserIdentity | null;
  let verdict: PreflightVerdict;

  try {
    identity = await rawContext.auth.getUserIdentity();
    const selectedWarehouse = warehouseId?.(args[0]);
    const selectedInstallation = spec.installationId?.(args[0]);
    const selectedTarget = spec.target.id?.(args[0]);
    verdict = await rawContext.runMutation(
      actionAuthorizationPreflightReference,
      {
        requestId,
        permissionCode: spec.permission.code,
        ...(spec.legacy ? { legacyPermissionCode: spec.legacy.code } : {}),
        ...(spec.featureSwitchKey
          ? { featureSwitchKey: spec.featureSwitchKey }
          : {}),
        targetTable: spec.target.table,
        ...(selectedTarget === undefined ? {} : { targetId: selectedTarget }),
        ...(selectedWarehouse === undefined
          ? {}
          : { warehouseId: selectedWarehouse }),
        ...(selectedInstallation === undefined
          ? {}
          : { installationId: selectedInstallation }),
        ...(spec.entitlementKey === undefined
          ? {}
          : { entitlementKey: spec.entitlementKey }),
        ...(rateLimit === undefined ? {} : { rateLimit }),
      },
    );
  } catch (error) {
    if (
      error instanceof ConvexError &&
      isSafePreflightFailure(error.data, requestId)
    ) {
      throw error;
    }
    throw new ConvexError(internalFailure(requestId));
  }

  if (identity === null) throw new ConvexError(internalFailure(requestId));
  if (!verdict.ok) {
    return Object.freeze({
      ok: false as const,
      requestId,
      denial: toPublicAuthorizationDenial(requestId, verdict.reason),
    });
  }

  const narrowed = Object.freeze({
    requestId,
    identity,
    tenant: verdict.context,
    aiUsage: createAiUsagePort(rawContext, {
      orgId: verdict.context.organization._id,
      actorUserId: verdict.context.actor._id,
      operationId: requestId,
      ...(verdict.context.warehouse
        ? { warehouseId: verdict.context.warehouse._id }
        : {}),
    }),
    permission: spec.permission,
    ...(verdict.quota === undefined ? {} : { quota: verdict.quota }),
  });

  try {
    return Object.freeze({
      ok: true as const,
      requestId,
      value: (await handler(narrowed, ...args)) as Awaited<ReturnValue>,
    });
  } catch {
    throw new ConvexError(internalFailure(requestId));
  }
}

function authorizationSpecOf<Args extends readonly unknown[]>(
  kind: TenantFunctionKind,
  definition: SplitPermissionGate & {
    readonly permissionCode?: string;
    readonly granularOverride?: GranularOverride<TenantPolicyContext, Args>;
    readonly anyPermissionCodes?: readonly string[];
    readonly entitlementKeyByPermission?: Readonly<Record<string, string>>;
    readonly preconditions?: TenantPreconditions<Args[0]>;
    readonly target: TenantFunctionTarget<Args[0]>;
    readonly entitlementKey?: string;
    readonly warehouseId?: (args: Args[0]) => WarehouseId | undefined;
    readonly installationId?: (args: Args[0]) => string | undefined;
    readonly policy?: (
      ctx: TenantPolicyContext,
      ...args: Args
    ) => AuthorizationPolicyFacts | Promise<AuthorizationPolicyFacts>;
  },
): AuthorizationSpec<Args> {
  const shared = {
    targetTable: definition.target.table,
    hasWarehouseSelector: definition.warehouseId !== undefined,
    hasPolicy: definition.policy !== undefined,
    ...(definition.entitlementKey === undefined
      ? {}
      : { entitlementKey: definition.entitlementKey }),
  };
  if (
    (definition.permissionCode === undefined) ===
    (definition.anyPermissionCodes === undefined)
  ) {
    throw new AuthorizationDeclarationError(
      `${kind}WithOrg needs exactly one of permissionCode or anyPermissionCodes.`,
    );
  }
  const alternatives =
    definition.anyPermissionCodes === undefined
      ? undefined
      : assertAnyAuthorizationDeclaration(kind, {
          ...shared,
          permissionCodes: definition.anyPermissionCodes,
        });
  const permission =
    alternatives?.[0] ??
    assertAuthorizationDeclaration(kind, {
      ...shared,
      permissionCode: definition.permissionCode!,
    });
  const entitlementKeyByPermission = new Map(
    Object.entries(definition.entitlementKeyByPermission ?? {}),
  );
  for (const [code, entitlementKey] of entitlementKeyByPermission) {
    if (!alternatives?.some((candidate) => candidate.code === code))
      throw new AuthorizationDeclarationError(
        `An alternative entitlement needs a declared permission: "${code}".`,
      );
    assertAuthorizationDeclaration(kind, {
      ...shared,
      permissionCode: code,
      entitlementKey,
    });
  }

  return Object.freeze({
    permission,
    ...splitSpecOf(kind, definition, permission, !!alternatives, (code) =>
      assertAuthorizationDeclaration(kind, { ...shared, permissionCode: code }),
    ),
    ...(alternatives === undefined ? {} : { alternatives }),
    ...(entitlementKeyByPermission.size === 0
      ? {}
      : { entitlementKeyByPermission }),
    ...(definition.preconditions === undefined
      ? {}
      : { preconditions: definition.preconditions }),
    target: definition.target,
    ...(definition.entitlementKey === undefined
      ? {}
      : { entitlementKey: definition.entitlementKey }),
    ...(definition.installationId === undefined
      ? {}
      : { installationId: definition.installationId }),
    ...(definition.policy === undefined ? {} : { policy: definition.policy }),
  });
}

function outcomeReturnsProperty<ReturnsValidator extends FunctionValidator>(
  returns: ReturnsValidator | undefined,
): { returns?: ReturnsValidator } {
  if (returns === undefined) return {};
  return {
    returns: outcomeReturns(
      returns as PropertyValidators | Validator<unknown, "required", string>,
    ) as unknown as ReturnsValidator,
  };
}

/** Register a public query whose handler cannot reach an unscoped database. */
export function queryWithOrg<
  ArgsValidator extends FunctionValidator,
  ReturnsValidator extends FunctionValidator,
  ReturnValue extends ReturnValueForOptionalValidator<ReturnsValidator> = never,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator> =
    DefaultArgsForOptionalValidator<ArgsValidator>,
>(
  definition: TenantFunctionDefinition<
    ArgsValidator,
    ReturnsValidator,
    ReturnValue,
    OneOrZeroArgs
  >,
): RegisteredQuery<
  "public",
  ArgsArrayToObject<OneOrZeroArgs>,
  TenantFunctionOutcome<RegisteredReturn<ReturnsValidator, ReturnValue>>
> {
  const spec = authorizationSpecOf<OneOrZeroArgs>("query", definition);

  return queryGeneric<
    ArgsValidator,
    ReturnsValidator,
    ReturnValue,
    OneOrZeroArgs
  >({
    ...(definition.args === undefined ? {} : { args: definition.args }),

    ...outcomeReturnsProperty<ReturnsValidator>(definition.returns),
    handler: (ctx, ...args) =>
      runTenantHandler(
        ctx,
        args,
        definition.warehouseId,
        spec,
        (raw, requestId) =>
          createQueryTenantStorage(
            raw as GenericQueryCtx<DataModel>,
            requestId,
          ),
        // A Convex query cannot write, so a query attempt is not audited. See the
        // module note and `RG-071`.
        false,
        definition.handler,
      ) as unknown as ReturnValue,
  }) as unknown as RegisteredQuery<
    "public",
    ArgsArrayToObject<OneOrZeroArgs>,
    TenantFunctionOutcome<RegisteredReturn<ReturnsValidator, ReturnValue>>
  >;
}

export function mutationWithOrg<
  ArgsValidator extends FunctionValidator,
  ReturnsValidator extends FunctionValidator,
  ReturnValue extends ReturnValueForOptionalValidator<ReturnsValidator> = never,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator> =
    DefaultArgsForOptionalValidator<ArgsValidator>,
>(
  definition: TenantMutationDefinition<
    ArgsValidator,
    ReturnsValidator,
    ReturnValue,
    OneOrZeroArgs
  >,
): RegisteredMutation<
  "public",
  ArgsArrayToObject<OneOrZeroArgs>,
  TenantFunctionOutcome<RegisteredReturn<ReturnsValidator, ReturnValue>>
> {
  const spec = authorizationSpecOf<OneOrZeroArgs>("mutation", definition);

  return mutationGeneric<
    ArgsValidator,
    ReturnsValidator,
    ReturnValue,
    OneOrZeroArgs
  >({
    ...(definition.args === undefined ? {} : { args: definition.args }),
    ...outcomeReturnsProperty<ReturnsValidator>(definition.returns),
    handler: (ctx, ...args) =>
      runTenantHandler(
        ctx,
        args,
        definition.warehouseId,
        spec,
        (raw, requestId) =>
          createMutationTenantStorage(
            raw as GenericMutationCtx<DataModel>,
            requestId,
          ),
        true,
        definition.handler,
        definition.writer,
      ) as unknown as ReturnValue,
  }) as unknown as RegisteredMutation<
    "public",
    ArgsArrayToObject<OneOrZeroArgs>,
    TenantFunctionOutcome<RegisteredReturn<ReturnsValidator, ReturnValue>>
  >;
}

export function actionWithOrg<
  ArgsValidator extends FunctionValidator,
  ReturnsValidator extends FunctionValidator,
  ReturnValue extends ReturnValueForOptionalValidator<ReturnsValidator> = never,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator> =
    DefaultArgsForOptionalValidator<ArgsValidator>,
>(
  definition: TenantActionDefinition<
    ArgsValidator,
    ReturnsValidator,
    ReturnValue,
    OneOrZeroArgs
  >,
): RegisteredAction<
  "public",
  ArgsArrayToObject<OneOrZeroArgs>,
  TenantFunctionOutcome<RegisteredReturn<ReturnsValidator, ReturnValue>>
> {
  const spec = authorizationSpecOf<OneOrZeroArgs>("action", definition);
  if (definition.rateLimit !== undefined)
    assertActionRateLimit(definition.rateLimit);

  return actionGeneric<
    ArgsValidator,
    ReturnsValidator,
    ReturnValue,
    OneOrZeroArgs
  >({
    ...(definition.args === undefined ? {} : { args: definition.args }),
    ...outcomeReturnsProperty<ReturnsValidator>(definition.returns),
    handler: (ctx, ...args) =>
      runTenantAction(
        ctx,
        args,
        definition.warehouseId,
        spec,
        definition.rateLimit,
        definition.handler,
      ) as unknown as ReturnValue,
  }) as unknown as RegisteredAction<
    "public",
    ArgsArrayToObject<OneOrZeroArgs>,
    TenantFunctionOutcome<RegisteredReturn<ReturnsValidator, ReturnValue>>
  >;
}
