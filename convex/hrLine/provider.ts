import {
  jsonRecord,
  parseJson,
  readBoundedBody,
} from "../customerLine/transportInput";
import { isLineUserId } from "./policy";

export { getLineBotInfo } from "../customerLine/transportProvider";

const lineOrigin = "https://api.line.me";
const timeoutMs = 5_000;
const maxJsonBytes = 16 * 1024;

async function lineRequest<T>(
  path: string,
  token: string,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    const response = await fetch(`${lineOrigin}${path}`, {
      ...init,
      headers,
      redirect: "error",
      signal: controller.signal,
    });
    try {
      return await read(response);
    } finally {
      if (response.body && !response.bodyUsed)
        await response.body.cancel().catch(() => undefined);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function json(response: Response) {
  const body = await readBoundedBody(response, maxJsonBytes);
  if (body === null) return null;
  try {
    return jsonRecord(parseJson(body));
  } catch {
    return null;
  }
}

/** `POST /v2/bot/user/{userId}/linkToken`; null on any failure. */
export async function issueLinkToken(
  token: string,
  lineUserId: string,
): Promise<string | null> {
  if (!isLineUserId(lineUserId)) return null;
  try {
    return await lineRequest(
      `/v2/bot/user/${lineUserId}/linkToken`,
      token,
      { method: "POST" },
      async (response) => {
        if (!response.ok) return null;
        const value = (await json(response))?.linkToken;
        return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value)
          ? value
          : null;
      },
    );
  } catch {
    return null;
  }
}

/**
 * - `accepted`: LINE accepted the reply (not proof of delivery).
 * - `invalid_handle`: 400 for an unusable reply token.
 * - `rejected`: any other definite 4xx.
 * - `unknown`: 5xx, 408, 429, network error or timeout; LINE may have accepted.
 */
export type ReplyResult =
  "accepted" | "invalid_handle" | "rejected" | "unknown";

export async function sendReply(
  token: string,
  replyHandle: string,
  preparedBody: string,
): Promise<ReplyResult> {
  let messages: unknown;
  try {
    messages = jsonRecord(JSON.parse(preparedBody))?.messages;
  } catch {
    return "rejected";
  }
  if (!Array.isArray(messages) || messages.length === 0) return "rejected";
  try {
    return await lineRequest(
      "/v2/bot/message/reply",
      token,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ replyToken: replyHandle, messages }),
      },
      async (response) => {
        if (response.ok) return "accepted";
        if (response.status === 400) {
          const message = (await json(response))?.message;
          return typeof message === "string" && /reply token/i.test(message)
            ? "invalid_handle"
            : "rejected";
        }
        if (
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429
        )
          return "rejected";
        return "unknown";
      },
    );
  } catch {
    return "unknown";
  }
}
