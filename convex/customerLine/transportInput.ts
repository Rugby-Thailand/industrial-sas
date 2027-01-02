export const LINE_MAX_WEBHOOK_BYTES = 512 * 1024;

export const isLineGroupId = (value: unknown): value is string =>
  typeof value === "string" && /^C[A-Fa-f0-9]{32}$/.test(value);

export const isLineUserId = (value: unknown): value is string =>
  typeof value === "string" && /^U[A-Fa-f0-9]{32}$/.test(value);

/** A group or a person: what a message can be sent to. */
export const isLineChatId = (value: unknown): value is string =>
  isLineGroupId(value) || isLineUserId(value);

export const isReplyToken = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);

export const isRetryKey = (value: string): boolean =>
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

export const isLocalId = (value: string): boolean =>
  /^[a-z0-9]{1,128}$/i.test(value);

export function jsonRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function boundedText(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string" || value.length > limit) return undefined;
  return value.trim() || undefined;
}

export function boundedProviderId(
  value: unknown,
  maxLength = 128,
): string | undefined {
  return typeof value === "string" &&
    value.length <= maxLength &&
    /^[a-z0-9_-]+$/i.test(value)
    ? value
    : undefined;
}

export { readBoundedBody } from "../lib/readBoundedBody";

export function parseJson(body: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
}
