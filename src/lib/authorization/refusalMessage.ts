export const AUTHORIZATION_REFUSAL_REASONS = [
  "NO_PERMISSION",
  "OUT_OF_WAREHOUSE_SCOPE",
  "ENTITLEMENT_DISABLED",
  "HR_PERIOD_CLOSING",
  "SELF_APPROVAL",
  "REQUESTER_HOLDS_ROLE",
  "ACCESS_CHANGED",
] as const;

type AuthorizationRefusalReason =
  (typeof AUTHORIZATION_REFUSAL_REASONS)[number];

/** The code of a server denial that does not name its reason. */
const UNDISCLOSED_DENIAL = "AUTHORIZATION_DENIED";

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

export interface FormatAuthorizationRefusalInput {
  readonly reason: AuthorizationRefusalReason | (string & {});
  readonly requestId: string;
  readonly actionLabel?: string | undefined;
  readonly featureLabel?: string | undefined;
}

/**
 * The arguments of the `AuthorizationRefusal.message` ICU select: the reason
 * (`other` when the client has no copy for it) and which labels it may name.
 */
function refusalMessageValues({
  reason,
  actionLabel,
  featureLabel,
}: Omit<FormatAuthorizationRefusalInput, "requestId">) {
  const action = actionLabel?.trim() ?? "";
  const feature = featureLabel?.trim() ?? "";
  return {
    reason: REFUSAL_REASONS.has(reason) ? reason : "other",
    detail: feature ? (action ? "both" : "feature") : "none",
    action,
    feature,
  };
}

/**
 * A concise, locale-aware refusal that keeps the specific denial reason and
 * appends ` · {requestId}`. `t` is the `AuthorizationRefusal` translator.
 */
export function formatAuthorizationRefusal(
  { requestId, ...input }: FormatAuthorizationRefusalInput,
  t: (key: "message", values: Record<string, string>) => string,
): string {
  const body = t("message", refusalMessageValues(input));
  const id = requestId.trim();
  return id ? `${body} · ${id}` : body;
}
