import { CHAT_LIMITS, cleanName } from "../model/customerLine/chats";
import {
  boundedProviderId,
  boundedText,
  isLineChatId,
  isLineGroupId,
  isLineUserId,
  isReplyToken,
  isRetryKey,
  jsonRecord,
  parseJson,
  readBoundedBody,
} from "./transportInput";

const lineOrigin = "https://api.line.me";
/** LINE serves files of messages and rich menu images from a separate host. */
const lineDataOrigin = "https://api-data.line.me";
const requestTimeoutMs = 5_000;
const nameTimeoutMs = 3_000;
/** A video of 50 MB on a slow day, well inside an action of ten minutes. */
const contentTimeoutMs = 4 * 60_000;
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

/** What one push may hold here. */
export type LineMessagePart =
  | { type: "text"; text: string }
  | { type: "image"; originalContentUrl: string; previewImageUrl: string }
  | LineButton;
/** A few words with one button. `data` comes back when somebody presses it. */
interface LineButton {
  type: "template";
  /** For the list of chats, and for a phone that cannot show a button. */
  altText: string;
  template: {
    type: "buttons";
    text: string;
    actions: [
      { type: "postback"; label: string; data: string; displayText: string },
    ];
  };
}

export type LinePush = {
  /** A group or a person. */
  to: string;
  messages: readonly LineMessagePart[];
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

/**
 * A name from LINE. `null`: LINE has none for us, such as of somebody who left
 * or blocked the account. Throws when LINE did not answer.
 */
async function lineName(
  path: string,
  token: string,
  field: "groupName" | "displayName",
): Promise<string | null> {
  return providerRequest(
    path,
    token,
    {},
    async (response) => {
      if (response.status === 404 || response.status === 403) return null;
      const info = await readProviderJson(response);
      if (info === null) throw new Error("LINE did not give a name.");
      const name = info[field];
      return (typeof name === "string" && cleanName(name)) || null;
    },
    nameTimeoutMs,
  );
}

/** What LINE calls a group, or the person of a one-to-one chat. */
export const getLineChatName = (token: string, lineId: string) =>
  isLineGroupId(lineId)
    ? lineName(`/v2/bot/group/${lineId}/summary`, token, "groupName")
    : getLinePersonName(token, lineId);

/** Somebody in a group need not be a friend, so LINE is asked by the group. */
export async function getLinePersonName(
  token: string,
  lineUserId: string,
  groupId?: string,
): Promise<string | null> {
  if (!isLineUserId(lineUserId)) return null;
  if (groupId !== undefined && !isLineGroupId(groupId)) return null;
  return lineName(
    groupId === undefined
      ? `/v2/bot/profile/${lineUserId}`
      : `/v2/bot/group/${groupId}/member/${lineUserId}`,
    token,
    "displayName",
  );
}

/** `true` also when the account is not in the group any more. */
export async function leaveLineGroup(
  token: string,
  groupId: string,
): Promise<boolean> {
  if (!isLineGroupId(groupId)) return false;
  return providerRequest(
    `/v2/bot/group/${groupId}/leave`,
    token,
    { method: "POST" },
    (response) => response.ok || response.status === 404,
  );
}

type LineContent =
  | { state: "ready"; bytes: Uint8Array<ArrayBuffer>; type: string }
  /** LINE is still preparing a large video or voice message. */
  | { state: "waiting" }
  | { state: "too_large" }
  /** Unsent, or so old that LINE let go of it. */
  | { state: "gone" }
  | { state: "failed" };

/** The file of one message, at once and whole. */
export async function getLineContent(
  token: string,
  messageId: string,
  maxBytes: number = CHAT_LIMITS.incomingBytes,
): Promise<LineContent> {
  if (boundedProviderId(messageId) === undefined) return { state: "gone" };
  try {
    return await providerRequest<LineContent>(
      `/v2/bot/message/${messageId}/content`,
      token,
      {},
      async (response) => {
        if (response.status === 202) return { state: "waiting" };
        if (response.status === 404 || response.status === 410)
          return { state: "gone" };
        if (!response.ok) return { state: "failed" };
        const bytes = await readBoundedBody(response, maxBytes);
        if (bytes === null) return { state: "too_large" };
        if (bytes.byteLength === 0) return { state: "failed" };
        const type = response.headers.get("content-type")?.split(";")[0];
        return {
          state: "ready",
          bytes,
          type: /^[\w.+-]{1,60}\/[\w.+-]{1,60}$/.test(type ?? "")
            ? type!.toLowerCase()
            : "application/octet-stream",
        };
      },
      contentTimeoutMs,
      "data",
    );
  } catch {
    return { state: "failed" };
  }
}

/**
 * A free answer to an event, which LINE takes once and only within a minute.
 * It has no retry key, so nothing may be sent this way that must arrive once.
 */
export async function replyLineMessage(
  token: string,
  replyToken: string,
  text: string,
): Promise<boolean> {
  if (!isReplyToken(replyToken) || !isSendable({ type: "text", text }))
    return false;
  return providerRequest(
    "/v2/bot/message/reply",
    token,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ replyToken, messages: [{ type: "text", text }] }),
    },
    (response) => response.ok,
  ).catch(() => false);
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
 * What one push to this chat needs of the month, and what is left. LINE counts
 * a push once for each person who gets it. `left` is null without a limit; the
 * whole answer is null when LINE did not tell.
 */
export async function lineChatRoom(
  token: string,
  lineId: string,
): Promise<{ left: number | null; needs: number } | null> {
  if (!isLineChatId(lineId)) return null;
  const read = (path: string) =>
    providerRequest(path, token, {}, readProviderJson);
  const [quota, used, members] = await Promise.all([
    read("/v2/bot/message/quota"),
    read("/v2/bot/message/quota/consumption"),
    isLineGroupId(lineId)
      ? read(`/v2/bot/group/${lineId}/members/count`)
      : { count: 1 },
  ]).catch(() => [null, null, null]);
  const needs = members?.count;
  if (typeof needs !== "number") return null;
  if (quota?.type === "none") return { left: null, needs };
  if (typeof quota?.value !== "number" || typeof used?.totalUsage !== "number")
    return null;
  return { left: Math.max(0, quota.value - used.totalUsage), needs };
}

const isOpenAddress = (url: string) =>
  url.length <= 2_000 && URL.canParse(url) && url.startsWith("https://");
const fits = (text: string, most: number) =>
  text.trim() !== "" && text.length <= most;
/** LINE's limits. It refuses the whole push when one of them is passed. */
function isSendable(part: LineMessagePart): boolean {
  if (part.type === "text") return fits(part.text, CHAT_LIMITS.text);
  if (part.type === "image")
    return (
      isOpenAddress(part.originalContentUrl) &&
      isOpenAddress(part.previewImageUrl)
    );
  const { text, actions } = part.template;
  const [{ label, data, displayText }] = actions;
  return (
    fits(part.altText, 1_500) &&
    fits(text, 160) &&
    fits(label, 20) &&
    fits(data, 300) &&
    fits(displayText, 300)
  );
}

/** One push to a group or a person, with the key that makes it arrive once. */
export async function pushLineMessage(
  token: string,
  { to, messages, retryKey }: LinePush,
): Promise<LineSendResult> {
  if (
    !isLineChatId(to) ||
    !isRetryKey(retryKey) ||
    messages.length === 0 ||
    messages.length > 5 ||
    !messages.every(isSendable)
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
        body: JSON.stringify({ to, messages }),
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
