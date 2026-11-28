import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { timezoneOffsetMinutes, toLocal } from "../model/hr/calendar";
import { isEmployedOn } from "../model/hr/schedule";

export const WEBHOOK_PATH_PREFIX = "/webhooks/hr-line/";
export const SELF_ACCESS = HR_PERMISSION.selfAccess;
export const MANAGE = HR_PERMISSION.adminManage;

export const LIMITS = Object.freeze({
  events: 100,
  /** LINE link tokens live 10 minutes; the attempt never outlives them. */
  linkAttemptMs: 10 * 60_000,
  handoffMs: 24 * 60 * 60_000,
  /** LINE accepts a reply token for about a minute; stay inside it. */
  replyWindowMs: 50_000,
  leaseMs: 15_000,
  /** Total reply attempts per work row across every worker run. */
  dispatchAttempts: 3,
  /** Recovery runs start this long after the lease they cover expires. */
  recoveryGraceMs: 1_000,
  sweepDelayMs: 55_000,
});

export type Connection = Doc<"hrLineConnections">;
export type Binding = Doc<"hrLineBindings">;
export type Attempt = Doc<"hrLineLinkAttempts">;
export type Work = Doc<"hrLineWork">;
export type Handoff = Doc<"hrLineHandoffs">;
export type Target = Handoff["target"];
export type Category = NonNullable<Work["category"]>;

export const TARGETS: readonly Target[] = [
  "LEAVE",
  "PERSONAL_LEAVE",
  "CORRECTION",
  "REQUESTS",
  "TASKS",
  "TODAY",
];

/** Locale-less in-app destination of each handoff target (§5.1). */
export const TARGET_PATHS: Readonly<Record<Target, string>> = Object.freeze({
  LEAVE: "/hr/leave?new=1",
  PERSONAL_LEAVE: "/hr/leave?new=1",
  CORRECTION: "/hr/time",
  REQUESTS: "/hr/requests?tab=leave",
  TASKS: "/hr/tasks",
  TODAY: "/hr/today",
});

const LINE_USER_ID = /^U[0-9a-fA-F]{32}$/;
export const isLineUserId = (value: unknown): value is string =>
  typeof value === "string" && LINE_USER_ID.test(value);
export const WEBHOOK_KEY =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 128-bit base64url refs, 22 characters. */
export const isRef = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function randomToken(bytes = 16): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The configured web origin, or null: https only, no path, query or hash. */
export function appOrigin(
  value = process.env.HR_LINE_APP_ORIGIN,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && url.hostname === "localhost";
    if ((url.protocol !== "https:" && !local) || url.username || url.password)
      return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function localeOf(organization: Doc<"organizations"> | null): string {
  const locale = (organization?.settings as { locale?: unknown } | undefined)
    ?.locale;
  return locale === "en" ? "en" : "th";
}

export const handoffUrl = (origin: string, locale: string, ref: string) =>
  `${origin}/${locale}/hr/line?ref=${ref}`;
export const linkUrl = (origin: string, locale: string, ref: string) =>
  `${origin}/${locale}/hr/line?link=${ref}`;

export function todayIn(organization: Doc<"organizations">, now: number) {
  const offset = timezoneOffsetMinutes(organization.settings.timezone);
  return offset.ok ? toLocal(now, offset.value).date : null;
}

/**
 * The employee may use HR LINE now: active, employed today and still linked
 * to exactly this account. Pure over loaded rows so web and webhook paths
 * share one rule.
 */
export function employeeEligible(
  employee: Doc<"hrEmployees"> | null,
  userId: Id<"users">,
  organization: Doc<"organizations"> | null,
  now: number,
): employee is Doc<"hrEmployees"> {
  if (employee === null || organization?.status !== "ACTIVE") return false;
  if (employee.orgId !== organization._id) return false;
  if (employee.status !== "ACTIVE" || employee.userId !== userId) return false;
  const today = todayIn(organization, now);
  return (
    today !== null &&
    isEmployedOn(
      {
        startDate: employee.employmentStartDate,
        endDate: employee.employmentEndDate,
        intervals: employee.employmentIntervals,
      },
      today,
    )
  );
}

export const connectionLive = (
  connection: Connection | null,
  revision: number,
): connection is Connection =>
  connection !== null &&
  connection.state === "active" &&
  connection.revision === revision &&
  connection.sealedSender !== undefined;
