import { LIMITS } from "./policy";
import {
  boundedProviderId,
  boundedText,
  isLineGroupId,
  isLineUserId,
  isRetryKey,
  jsonRecord,
  parseJson,
  readBoundedBody,
} from "./transportInput";

const lineOrigin = "https://api.line.me";
/** LINE serves rich menu images from a separate host. */
const lineDataOrigin = "https://api-data.line.me";
const requestTimeoutMs = 5_000;
const summaryTimeoutMs = 1_500;
const maxProviderJsonBytes = 16 * 1024;

type BotInfo = {
  botUserId: string;
  basicId: string;
  name: string;
};

/**
 * `rate_limited`: LINE answered 429 (a rate, concurrency or monthly message
 * limit) and sent nothing, so the caller retries later with the same key.
 */
type LineSendResult =
  | { state: "accepted"; acceptedRequestId?: string }
  /** `unauthorized`: LINE does not take our access token (any more). */
  | { state: "failed"; unauthorized?: true }
  /** `monthlyLimit`: no message is left this month, so waiting is no help. */
  | { state: "rate_limited"; monthlyLimit?: true }
  | { state: "unknown" };

type GroupMessage = {
  to: string;
  text: string;
  retryKey: string;
};

export async function providerRequest<T>(
  path: string,
  token: string,
  options: RequestInit,
  read: (response: Response) => Promise<T> | T,
  timeoutMs = requestTimeoutMs,
  host: "api" | "data" = "api",
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(options.headers);
    headers.set("authorization", `Bearer ${token}`);
    const origin = host === "data" ? lineDataOrigin : lineOrigin;
    const response = await fetch(`${origin}${path}`, {
      ...options,
      headers,
      redirect: "error",
      signal: controller.signal,
    });
    try {
      return await read(response);
    } finally {
      if (response.body && !response.bodyUsed) {
        await response.body.cancel().catch(() => undefined);
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

async function readProviderJson(response: Response) {
  if (!response.ok) return null;
  const body = await readBoundedBody(response, maxProviderJsonBytes);
  return body === null ? null : jsonRecord(parseJson(body));
}

export async function getLineBotInfo(token: string): Promise<BotInfo | null> {
  return providerRequest("/v2/bot/info", token, {}, async (response) => {
    const info = await readProviderJson(response);
    if (!isLineUserId(info?.userId)) return null;
    const basicId = boundedText(info.basicId, 128);
    const name = boundedText(info.displayName, 200);
    return basicId && name ? { botUserId: info.userId, basicId, name } : null;
  });
}

export async function getLineGroupName(
  token: string,
  groupId: string,
): Promise<string | undefined> {
  if (!isLineGroupId(groupId)) return undefined;
  return providerRequest(
    `/v2/bot/group/${groupId}/summary`,
    token,
    {},
    async (response) => {
      const info = await readProviderJson(response);
      return info?.groupId === groupId
        ? boundedText(info.groupName, LIMITS.groupName)
        : undefined;
    },
    summaryTimeoutMs,
  );
}

/** LINE's words for a used-up month, on the same 429 as "too fast". */
async function monthlyLimitReached(response: Response): Promise<boolean> {
  try {
    const body = await readBoundedBody(response, maxProviderJsonBytes);
    const said = body && jsonRecord(parseJson(body))?.message;
    return typeof said === "string" && /monthly limit/i.test(said);
  } catch {
    // Nothing was sent either way; only the reason stays unknown.
    return false;
  }
}

/**
 * What one message to this group needs of the month, and what is left.
 * LINE counts a group message once for each member. `left` is null without a
 * limit; the whole answer is null when LINE did not tell.
 */
export async function lineGroupRoom(
  token: string,
  groupId: string,
): Promise<{ left: number | null; needs: number } | null> {
  if (!isLineGroupId(groupId)) return null;
  const read = (path: string) =>
    providerRequest(path, token, {}, readProviderJson);
  const [quota, used, members] = await Promise.all([
    read("/v2/bot/message/quota"),
    read("/v2/bot/message/quota/consumption"),
    read(`/v2/bot/group/${groupId}/members/count`),
  ]).catch(() => [null, null, null]);
  const needs = members?.count;
  if (typeof needs !== "number") return null;
  if (quota?.type === "none") return { left: null, needs };
  if (typeof quota?.value !== "number" || typeof used?.totalUsage !== "number")
    return null;
  return { left: Math.max(0, quota.value - used.totalUsage), needs };
}

export async function pushLineGroupMessage(
  token: string,
  { to, text, retryKey }: GroupMessage,
): Promise<LineSendResult> {
  if (
    !isLineGroupId(to) ||
    !isRetryKey(retryKey) ||
    !boundedText(text, LIMITS.replyText)
  ) {
    return { state: "failed" };
  }
  try {
    return await providerRequest<LineSendResult>(
      "/v2/bot/message/push",
      token,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-line-retry-key": retryKey,
        },
        body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
      },
      async (response) => {
        if (response.ok || response.status === 409) {
          const acceptedRequestId = boundedProviderId(
            response.headers.get(
              response.ok ? "x-line-request-id" : "x-line-accepted-request-id",
            ),
          );
          if (acceptedRequestId)
            return { state: "accepted", acceptedRequestId };
          if (response.ok) return { state: "accepted" };
          return { state: "unknown" };
        }
        if (response.status === 429)
          return (await monthlyLimitReached(response))
            ? { state: "rate_limited", monthlyLimit: true }
            : { state: "rate_limited" };
        if (response.status === 401)
          return { state: "failed", unauthorized: true };
        if (
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408
        ) {
          return { state: "failed" };
        }
        return { state: "unknown" };
      },
    );
  } catch {
    // Network errors and timeouts can occur after LINE accepted the request.
    return { state: "unknown" };
  }
}

export async function deliverLineReply(
  token: string,
  message: GroupMessage,
  authorize: () => Promise<boolean>,
): Promise<LineSendResult | null> {
  if (!(await authorize())) return null;
  const result = await pushLineGroupMessage(token, message);
  if (result.state !== "unknown" || !(await authorize())) return result;
  // A short retry stays within LINE's retry window. A later definite rejection
  // cannot establish what happened to the first, ambiguous request. A rate
  // limit is no answer either: the worker retries later with the same key.
  const retry = await pushLineGroupMessage(token, message);
  return retry.state === "accepted" || retry.state === "rate_limited"
    ? retry
    : result;
}
