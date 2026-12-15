import { formatBoundedCount } from "@/lib/boundedCount";
import { clientRef, type RefValue } from "@/lib/convex/clientRef";
import { api } from "../../../convex/_generated/api";

export const CUSTOMER_LINE_PATH = "/master-data/customers/line";
export const CUSTOMER_LINE_SETTINGS_PATH =
  "/master-data/customers/line/settings";

export function customerLineGroupPath(
  groupId: string,
  customerId?: string,
): string {
  const path = `${CUSTOMER_LINE_PATH}/${encodeURIComponent(groupId)}`;
  return customerId ? `${path}?${new URLSearchParams({ customerId })}` : path;
}

const groups = api.customerLine.groups;
const transport = api.customerLine.transport;

// Adapt projections with document IDs to the string IDs used by the UI.
export const customerLineRefs = {
  viewer: groups.viewer,
  listGroups: clientRef(groups.listGroups),
  countPendingGroups: groups.countPendingGroups,
  countCustomerOpenQuestions: groups.countCustomerOpenQuestions,
  listPendingGroups: clientRef(groups.listPendingGroups),
  getGroup: clientRef(groups.getGroup),
  listQuestions: clientRef(groups.listQuestions),
  listContacts: clientRef(groups.listContacts),
  getPrimaryConnectionSummary: groups.getPrimaryConnectionSummary,
  getPrimaryConnection: clientRef(groups.getPrimaryConnection),
  approveGroup: groups.approveGroup,
  setGroupState: groups.setGroupState,
  setContact: groups.setContact,
  queueReply: groups.queueReply,
  disconnectConnection: groups.disconnectConnection,
  connectPrimary: clientRef(transport.connectPrimary),
  testConnection: transport.testConnection,
} as const;

export type LineViewer = RefValue<typeof customerLineRefs.viewer>;
export type LineGroup = NonNullable<RefValue<typeof customerLineRefs.getGroup>>;
export type LineQuestion = RefValue<
  typeof customerLineRefs.listQuestions
>["page"][number];
export type LineContact = RefValue<
  typeof customerLineRefs.listContacts
>["page"][number];
export type LinePrimaryConnectionSummary = NonNullable<
  RefValue<typeof customerLineRefs.getPrimaryConnectionSummary>
>;
export type LinePrimaryConnection = NonNullable<
  RefValue<typeof customerLineRefs.getPrimaryConnection>
>;

export type LineGroupState = LineGroup["state"];
export type LineBoundedCount = RefValue<
  typeof customerLineRefs.countPendingGroups
>;
/** Server-side list filters on the all-groups inbox. */
export type LineGroupFilter = "needsReply" | "pending";
export type LineProviderDeparture = NonNullable<LineGroup["providerDeparture"]>;
export type LineQuestionState = LineQuestion["state"];
export type LineContactState = LineContact["state"];
export type LineConnectionState = LinePrimaryConnectionSummary["state"];

const LINE_ERROR_CODES = [
  "DENIED",
  "FORBIDDEN",
  "VERSION_CONFLICT",
  "NOT_FOUND",
  "PROVIDER_LEFT",
  "CONNECTION_NOT_READY",
  "CONNECTION_NOT_FOUND",
  "GROUP_STALE",
  "GROUP_NOT_PENDING",
  "GROUP_DISCONNECTED",
  "GROUP_NOT_ACTIVE",
  "CUSTOMER_UNAVAILABLE",
  "INVALID_TRANSITION",
  "CONTACT_NOT_FOUND",
  "CONTACT_LEFT",
  "INVALID_NAME",
  "NAME_REQUIRED",
  "INVALID_TEXT",
  "QUESTION_NOT_FOUND",
  "DELIVERY_UNCERTAIN",
  "QUESTION_NOT_OPEN",
  "INVALID_STATE",
  "INVALID_INPUT",
  "INVALID_CREDENTIALS",
  "BOT_CONFLICT",
  "PROVIDER_ERROR",
  "LINE_CREDENTIALS_INVALID",
  "LINE_STORAGE_UNAVAILABLE",
  "LINE_PROVIDER_UNAVAILABLE",
  "LINE_BOT_VERIFICATION_FAILED",
  "LINE_CONNECTION_UNAVAILABLE",
  "LINE_TEST_TARGET_UNAVAILABLE",
  "LINE_TEST_UNCONFIRMED",
  "LINE_TEST_FAILED",
  "LINE_TEST_PROOF_UNAVAILABLE",
  "UNKNOWN",
] as const;

export type LineErrorCode = (typeof LINE_ERROR_CODES)[number];

export { formatBoundedCount };

export function normalizeLineErrorCode(code: unknown): LineErrorCode {
  if (typeof code === "string") {
    const normalized = code.trim().toUpperCase();
    if ((LINE_ERROR_CODES as readonly string[]).includes(normalized)) {
      return normalized as LineErrorCode;
    }
  }
  return "UNKNOWN";
}

export type LineWriteOutcome =
  { readonly ok: true } | { readonly ok: false; readonly code: LineErrorCode };

/**
 * Interprets a Convex `TenantFunctionOutcome` from `customerLine` mutations and actions.
 * Core mutation success returns `outcome.value === null`; any nested string `code`
 * (even without `ok: false`) or `ok: false` is treated as failure.
 */
export function readLineWriteOutcome(outcome: unknown): LineWriteOutcome {
  if (typeof outcome !== "object" || outcome === null) {
    return { ok: false, code: "UNKNOWN" };
  }
  const envelope = outcome as {
    ok?: unknown;
    value?: unknown;
    denial?: { code?: unknown };
  };
  if (envelope.ok !== true) {
    return { ok: false, code: "DENIED" };
  }
  const value = envelope.value;
  if (value === null || value === true || value === undefined) {
    return { ok: true };
  }
  if (typeof value === "object") {
    const record = value as { ok?: unknown; code?: unknown; error?: unknown };
    if (
      typeof record.code === "string" ||
      record.ok === false ||
      typeof record.error === "string"
    ) {
      return {
        ok: false,
        code: normalizeLineErrorCode(record.code ?? record.error),
      };
    }
    return { ok: true };
  }
  if (value === false) {
    return { ok: false, code: "UNKNOWN" };
  }
  return { ok: true };
}

function normalizeOrigin(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.replace(/\/+$/u, "");
}

function deriveConvexSiteOrigin(
  convexUrl: string | undefined,
): string | undefined {
  const cleaned = normalizeOrigin(convexUrl);
  if (!cleaned) return undefined;
  try {
    const parsed = new URL(cleaned);
    if (parsed.hostname.endsWith(".convex.cloud")) {
      parsed.hostname = parsed.hostname.replace(
        /\.convex\.cloud$/u,
        ".convex.site",
      );
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/**
 * Derives the full HTTPS webhook URL from `webhookPath` using `NEXT_PUBLIC_CONVEX_SITE_URL`,
 * falling back to the Convex deployment `.convex.site` host derived from `NEXT_PUBLIC_CONVEX_URL`.
 */
export function resolveLineWebhookUrl(
  webhookPath: string,
  options?: {
    readonly siteUrl?: string | undefined;
    readonly convexUrl?: string | undefined;
  },
): string {
  const normalizedPath = webhookPath.startsWith("/")
    ? webhookPath
    : `/${webhookPath}`;
  const explicitSite = normalizeOrigin(
    options?.siteUrl ?? process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
  );
  if (explicitSite) return `${explicitSite}${normalizedPath}`;

  const derivedSite = deriveConvexSiteOrigin(
    options?.convexUrl ?? process.env.NEXT_PUBLIC_CONVEX_URL,
  );
  if (derivedSite) return `${derivedSite}${normalizedPath}`;

  return normalizedPath;
}
