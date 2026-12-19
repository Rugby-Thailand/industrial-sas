import type { Value } from "convex/values";

import {
  TENANT_CONTEXT_DENIAL_CODES,
  TENANT_CONTEXT_DENIAL_MESSAGE,
} from "./tenantContext";
import { TENANT_DB_ERROR_CODES } from "./tenantDb";

/** Only a database or tenant-context refusal minted for this request passes. */
export function isSafePreflightFailure(
  data: Value,
  requestId: string,
): boolean {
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
