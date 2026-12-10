export const AUTHORIZATION_REFUSAL_REASONS = [
  "NO_PERMISSION",
  "OUT_OF_WAREHOUSE_SCOPE",
  "ENTITLEMENT_DISABLED",
  "FEATURE_SWITCH_OFF",
  "HR_PERIOD_CLOSING",
  "SELF_APPROVAL",
] as const;

export type AuthorizationRefusalReason =
  (typeof AUTHORIZATION_REFUSAL_REASONS)[number];

/** The code of a server denial that does not name its reason. */
export const UNDISCLOSED_DENIAL = "AUTHORIZATION_DENIED";

const REFUSAL_REASONS: ReadonlySet<string> = new Set([
  ...AUTHORIZATION_REFUSAL_REASONS,
  UNDISCLOSED_DENIAL,
]);

export interface AuthorizationRefusal {
  readonly reason: string;
  readonly requestId: string;
}

type Envelope = {
  readonly ok?: unknown;
  readonly requestId?: unknown;
  readonly denial?: {
    readonly reason?: unknown;
    readonly code?: unknown;
    readonly requestId?: unknown;
  };
  readonly value?: {
    readonly ok?: unknown;
    readonly written?: unknown;
    readonly code?: unknown;
    readonly requestId?: unknown;
    readonly error?: { readonly code?: unknown; readonly requestId?: unknown };
  };
};

const firstText = (...values: readonly unknown[]) =>
  values.find((value): value is string => typeof value === "string") ?? "";

/**
 * The reason a server denial names when the client has copy for it, else the
 * denial's code (`AUTHORIZATION_DENIED`), else UNKNOWN. A reason without copy
 * (such as REVERIFICATION_REQUIRED) keeps the generic "was refused" message.
 */
export function readDenialReason(
  denial: { readonly reason?: unknown; readonly code?: unknown } | undefined,
): string {
  const reason = denial?.reason;
  return typeof reason === "string" && REFUSAL_REASONS.has(reason)
    ? reason
    : firstText(denial?.code) || "UNKNOWN";
}

/**
 * The authorization refusal in a tenant write's `{ ok, requestId, value |
 * denial }` envelope, or null. A denial reports its named reason (see
 * `readDenialReason`); a refused value counts only when its code is a
 * refusal reason (a record rule such as HR_PERIOD_CLOSING).
 */
export function readAuthorizationRefusal(
  outcome: unknown,
): AuthorizationRefusal | null {
  if (typeof outcome !== "object" || outcome === null) return null;
  const envelope = outcome as Envelope;
  if (envelope.ok === false)
    return {
      reason: readDenialReason(envelope.denial),
      requestId: firstText(envelope.denial?.requestId, envelope.requestId),
    };
  const value = envelope.value;
  if (envelope.ok !== true || value?.written === true || value?.ok === true)
    return null;
  const reason = firstText(value?.error?.code, value?.code);
  return REFUSAL_REASONS.has(reason)
    ? {
        reason,
        requestId: firstText(
          value?.error?.requestId,
          value?.requestId,
          envelope.requestId,
        ),
      }
    : null;
}

/**
 * A refused write whose message is already formatted for the member.
 * `useAsyncOperation` shows its message as is; `data.code` keeps the reason.
 */
export class FormattedRefusal extends Error {
  override readonly name = "FormattedRefusal";
  readonly data: { readonly code: string };

  constructor(message: string, reason: string) {
    super(message);
    this.data = { code: reason };
  }
}

export type AuthorizationRefusalMessageKey =
  | "NO_PERMISSION"
  | "NO_PERMISSION_GENERIC"
  | "OUT_OF_WAREHOUSE_SCOPE"
  | "OUT_OF_WAREHOUSE_SCOPE_FEATURE"
  | "OUT_OF_WAREHOUSE_SCOPE_DETAIL"
  | "ENTITLEMENT_DISABLED"
  | "ENTITLEMENT_DISABLED_FEATURE"
  | "FEATURE_SWITCH_OFF"
  | "FEATURE_SWITCH_OFF_FEATURE"
  | "HR_PERIOD_CLOSING"
  | "SELF_APPROVAL"
  | "DENIED"
  | "UNKNOWN";

export type RefusalTranslator = (
  key: AuthorizationRefusalMessageKey,
  values?: Record<string, string>,
) => string;

export interface FormatAuthorizationRefusalInput {
  readonly reason: AuthorizationRefusalReason | (string & {});
  readonly requestId: string;
  readonly actionLabel?: string | undefined;
  readonly featureLabel?: string | undefined;
  readonly t: RefusalTranslator;
}

/**
 * Wraps the `AuthorizationRefusal` slice of a message catalogue as a pure
 * `RefusalTranslator` for non-React callers and unit tests.
 */
export function createRefusalTranslator(
  messages: Readonly<Record<AuthorizationRefusalMessageKey, string>>,
): RefusalTranslator {
  return (key, values) => {
    const template = messages[key];
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      Object.hasOwn(values, name) ? values[name]! : match,
    );
  };
}

function cleanLabel(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function resolveRefusalBody({
  reason,
  actionLabel,
  featureLabel,
  t,
}: Omit<FormatAuthorizationRefusalInput, "requestId">): string {
  const action = cleanLabel(actionLabel);
  const feature = cleanLabel(featureLabel);

  switch (reason) {
    case "NO_PERMISSION":
      return action && feature
        ? t("NO_PERMISSION", { action, feature })
        : t("NO_PERMISSION_GENERIC");
    case "OUT_OF_WAREHOUSE_SCOPE":
      if (action && feature) {
        return t("OUT_OF_WAREHOUSE_SCOPE_DETAIL", { action, feature });
      }
      return feature
        ? t("OUT_OF_WAREHOUSE_SCOPE_FEATURE", { feature })
        : t("OUT_OF_WAREHOUSE_SCOPE");
    case "ENTITLEMENT_DISABLED":
      return feature
        ? t("ENTITLEMENT_DISABLED_FEATURE", { feature })
        : t("ENTITLEMENT_DISABLED");
    case "FEATURE_SWITCH_OFF":
      return feature
        ? t("FEATURE_SWITCH_OFF_FEATURE", { feature })
        : t("FEATURE_SWITCH_OFF");
    case "HR_PERIOD_CLOSING":
      return t("HR_PERIOD_CLOSING");
    case "SELF_APPROVAL":
      return t("SELF_APPROVAL");
    case UNDISCLOSED_DENIAL:
      return action && feature
        ? t("DENIED", { action, feature })
        : t("UNKNOWN");
    default:
      return t("UNKNOWN");
  }
}

/**
 * Formats a concise, locale-aware authorization refusal message that always
 * preserves the specific denial reason and appends ` · {requestId}`.
 */
export function formatAuthorizationRefusal(
  input: FormatAuthorizationRefusalInput,
): string {
  const body = resolveRefusalBody(input);
  const requestId = input.requestId.trim();
  return requestId ? `${body} · ${requestId}` : body;
}
