import type { Doc } from "../_generated/dataModel";
import { CODE } from "../model/authorization/featureRegistry";
import { STAFF_LINE_ENTITLEMENT } from "../model/authorization/navigationPermissions";
export const MANAGE = CODE.staffLine.update;
export const adminGate = {
  permissionCode: MANAGE,
  entitlementKey: STAFF_LINE_ENTITLEMENT,
};
export const readGate = { ...adminGate, permissionCode: CODE.staffLine.read };
export const WEBHOOK_PATH_PREFIX = "/webhooks/staff-line/";
export const LIMITS = Object.freeze({
  events: 100,
  /** LINE link tokens live 10 minutes; the attempt never outlives them. */
  linkAttemptMs: 10 * 60_000,
  /** LINE accepts a reply token for about a minute; stay inside it. */
  replyWindowMs: 50_000,
  leaseMs: 15_000,
  /** Total reply attempts per work row across every worker run. */
  dispatchAttempts: 3,
  /** Recovery runs start this long after the lease they cover expires. */
  recoveryGraceMs: 1_000,
  sweepDelayMs: 55_000,
});

export type Connection = Doc<"staffLineConnections">;
export type Binding = Doc<"staffLineBindings">;
export type Attempt = Doc<"staffLineLinkAttempts">;
export type Work = Doc<"staffLineWork">;
/** 128-bit base64url refs, 22 characters. */
export const isRef = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);

export function base64url(bytes: Uint8Array): string {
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
  value = process.env.STAFF_LINE_APP_ORIGIN,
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

export function linkUrl(origin: string, ref: string, external = false) {
  const url = new URL("/line/link", origin);
  url.searchParams.set("ref", ref);
  if (external) url.searchParams.set("openExternalBrowser", "1");
  return url.toString();
}

export const connectionLive = (
  connection: Connection | null,
  revision: number,
): connection is Connection =>
  connection !== null &&
  connection.state === "active" &&
  connection.revision === revision &&
  connection.sealedSender !== undefined;
