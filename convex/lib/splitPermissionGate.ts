import {
  AuthorizationDeclarationError,
  evaluateShadowComparison,
  type AuthorizationShadowAudit,
  type TenantFunctionKind,
} from "./authorization";
import type { PermissionDefinition } from "./permissions";
import type { DenialReason, PermissionMode } from "./validators";
import {
  ROLLOUT_SWITCHES,
  rolloutSwitchKeyFor,
} from "../model/authorization/featureRegistry";

/**
 * A handler whose page moved to its own grid cell (E1.2). `permissionCode`
 * is the cell's code. While the organization's `permissionMode` is unset or
 * `legacy`, `legacyPermissionCode` decides instead, so existing
 * organizations see no change; `shadow` also evaluates the cell's code and
 * audits any difference; `granular` enforces the cell's code and its
 * `featureSwitchKey`. A gate without a legacy code always enforces both.
 */
export interface SplitPermissionGate {
  readonly legacyPermissionCode?: string;
  /** The registry rollout switch the cell's code needs (E5.1). */
  readonly featureSwitchKey?: string;
}

/**
 * Outside legacy mode, a cell code that replaces `permissionCode` when
 * `applies` holds, such as Update for saving over an existing holiday
 * (E3.3). `applies` only reads; `Context` is the policy context.
 */
export interface GranularOverride<Context, Args extends readonly unknown[]> {
  readonly permissionCode: string;
  readonly applies: (ctx: Context, ...args: Args) => Promise<boolean>;
}

export interface SplitSpec<Context, Args extends readonly unknown[]> {
  /** Today's code for a split gate. */
  readonly legacy?: PermissionDefinition;
  readonly featureSwitchKey?: string;
  readonly granularOverride?: {
    readonly permission: PermissionDefinition;
    readonly applies: GranularOverride<Context, Args>["applies"];
  };
}

const ROLLOUT_SWITCH_KEYS: ReadonlySet<string> = new Set(
  ROLLOUT_SWITCHES.map(({ key }) => key),
);

/**
 * A declared switch must be a registry rollout switch, and a cell that has
 * one must declare it, so no handler forgets the switch its cell needs.
 */
function assertFeatureSwitchKey(
  kind: TenantFunctionKind,
  permission: PermissionDefinition,
  featureSwitchKey: string | undefined,
): void {
  const expected = rolloutSwitchKeyFor(permission.code);
  if (
    featureSwitchKey !== undefined &&
    !ROLLOUT_SWITCH_KEYS.has(featureSwitchKey)
  )
    throw new AuthorizationDeclarationError(
      `${kind}WithOrg names an unknown feature switch "${featureSwitchKey}".`,
    );
  if (expected !== undefined && featureSwitchKey !== expected)
    throw new AuthorizationDeclarationError(
      `${kind}WithOrg "${permission.code}" must declare feature switch "${expected}".`,
    );
}

/** Checks a split declaration at registration; `assert` checks each code. */
export function splitSpecOf<Context, Args extends readonly unknown[]>(
  kind: TenantFunctionKind,
  definition: SplitPermissionGate & {
    readonly granularOverride?: GranularOverride<Context, Args>;
  },
  permission: PermissionDefinition,
  orGate: boolean,
  assert: (code: string) => PermissionDefinition,
): SplitSpec<Context, Args> {
  const { legacyPermissionCode, featureSwitchKey, granularOverride } =
    definition;
  const split = (code: string) => {
    if (orGate)
      throw new AuthorizationDeclarationError(
        `${kind}WithOrg splits only a single permissionCode.`,
      );
    return assert(code);
  };
  const legacy =
    legacyPermissionCode === undefined
      ? undefined
      : split(legacyPermissionCode);
  const override =
    granularOverride === undefined
      ? undefined
      : {
          permission: split(granularOverride.permissionCode),
          applies: granularOverride.applies,
        };
  if (!orGate) {
    assertFeatureSwitchKey(kind, permission, featureSwitchKey);
    if (override !== undefined)
      assertFeatureSwitchKey(kind, override.permission, featureSwitchKey);
  }
  return Object.freeze({
    ...(legacy === undefined ? {} : { legacy }),
    ...(featureSwitchKey === undefined ? {} : { featureSwitchKey }),
    ...(override === undefined ? {} : { granularOverride: override }),
  });
}

export interface GateDecision {
  readonly winner: PermissionDefinition | null;
  readonly reason: DenialReason | undefined;
  /** The code the decision used; audited when the request is denied. */
  readonly enforced: PermissionDefinition;
  readonly shadow?: AuthorizationShadowAudit;
}

/**
 * Decides a single-code gate. A split gate follows the organization's mode;
 * any other gate is enforced as declared, with its switch. In shadow mode
 * an audited attempt also evaluates the cell's code and reports any
 * difference (E7.2); queries cannot write, so they are not compared.
 */
export async function decideSplitGate<Context, Args extends readonly unknown[]>(
  input: {
    readonly permission: PermissionDefinition;
    readonly split: SplitSpec<Context, Args>;
    readonly mode: PermissionMode | undefined;
    readonly audit: boolean;
    readonly overrideContext: (permission: PermissionDefinition) => Context;
    readonly args: Args;
  },
  denialReasonFor: (
    permission: PermissionDefinition,
    featureSwitchKey?: string,
  ) => Promise<DenialReason | undefined>,
): Promise<GateDecision> {
  const { split, args } = input;
  const mode =
    split.legacy === undefined ? "granular" : (input.mode ?? "legacy");
  const cell = async (): Promise<PermissionDefinition> => {
    const override = split.granularOverride;
    if (override === undefined) return input.permission;
    const ctx = input.overrideContext(override.permission);
    return (await override.applies(ctx, ...args))
      ? override.permission
      : input.permission;
  };
  const decide = async (
    enforced: PermissionDefinition,
    featureSwitchKey?: string,
  ) => {
    const reason = await denialReasonFor(enforced, featureSwitchKey);
    return { enforced, reason, winner: reason === undefined ? enforced : null };
  };

  if (mode === "granular") return decide(await cell(), split.featureSwitchKey);
  const legacy = await decide(split.legacy!);
  if (mode !== "shadow" || !input.audit) return legacy;

  const granular = await decide(await cell(), split.featureSwitchKey);
  const decision = ({ reason }: { reason: DenialReason | undefined }) =>
    reason === undefined
      ? { allowed: true as const, permission: granular.enforced }
      : { allowed: false as const, reason };
  const { difference } = evaluateShadowComparison({
    legacy: decision(legacy),
    granular: decision(granular),
  });
  if (difference === "NONE") return legacy;
  return {
    ...legacy,
    shadow: Object.freeze({
      permissionCode: granular.enforced.code,
      difference,
      outcome: granular.reason === undefined ? "ALLOWED" : "DENIED",
      ...(granular.reason === undefined
        ? {}
        : { denialReason: granular.reason }),
    }),
  };
}
