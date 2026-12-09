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
