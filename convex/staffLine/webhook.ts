import { CHOICE_PREFIX } from "../model/chat/intent";
import { isActData } from "../model/chat/actions";
import { ASK_PREFIX } from "../model/chat/menus";
import { httpAction, type ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import {
  boundedProviderId,
  decryptLineCredential,
  isLineUserId,
  isRetryKey,
  jsonRecord,
  LINE_MAX_WEBHOOK_BYTES,
  lineSignature,
  parseJson,
  readBoundedBody,
  verifyLineSignature,
} from "../customerLine";
import { LIMITS, WEBHOOK_PATH_PREFIX } from "./policy";
import type { StaffLineEvent } from "./eventShape";
const isClock = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value > 0 &&
  value <= Date.now() + 5 * 60_000;

const replyHandle = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value)
    ? value
    : undefined;

/**
 * What typed text says about its language: Thai script, or two or more
 * plain Latin words. Codes, numbers, one word and emoji say nothing;
 * events.ts falls back to the person's Yongkit language.
 */
function languageHint(text: unknown): "th" | "en" | undefined {
  if (typeof text !== "string") return undefined;
  if (/[ก-๙]/.test(text)) return "th";
  const words = text
    .split(/\s+/)
    .filter((token) => /^[("']*[a-z]{2,}('[a-z]+)?[)"'.,!?:;]*$/i.test(token));
  return words.length >= 2 ? "en" : undefined;
}

/** Only linked Ask work carries question content until terminal cleanup. */
export function normalizeStaffEvent(value: unknown): StaffLineEvent | null {
  const event = jsonRecord(value);
  if (!event || event.mode === "standby") return null;
  const eventId = boundedProviderId(event.webhookEventId);
  if (!eventId || !isClock(event.timestamp)) return null;
  const common = { eventId, timestamp: event.timestamp };
  const source = jsonRecord(event.source);
  if (source?.type === "group" || source?.type === "room") {
    const id = source.type === "group" ? source.groupId : source.roomId;
    if (
      typeof id !== "string" ||
      !/^[CR][a-fA-F0-9]{32}$/.test(id) ||
      id[0] !== (source.type === "group" ? "C" : "R") ||
      event.type === "leave"
    )
      return null;
    return { ...common, type: "leave", chatId: id };
  }
  const lineUserId =
    source?.type === "user" && isLineUserId(source.userId)
      ? source.userId
      : undefined;

  if (event.type === "accountLink") {
    const link = jsonRecord(event.link);
    const nonce = link?.nonce;
    if (
      (link?.result !== "ok" && link?.result !== "failed") ||
      typeof nonce !== "string" ||
      !/^[A-Za-z0-9_-]{10,255}$/.test(nonce)
    )
      return null;
    if (link.result === "ok" && !lineUserId) return null;
    const handle = replyHandle(event.replyToken);
    return {
      ...common,
      type: "accountLink",
      linkResult: link.result,
      nonce,
      ...(link.result === "ok" && lineUserId ? { lineUserId } : {}),
      ...(link.result === "ok" && handle ? { replyHandle: handle } : {}),
    };
  }
  if (!lineUserId) return null;
  switch (event.type) {
    case "follow":
    case "unfollow":
      return { ...common, type: event.type, lineUserId };
    case "message":
    case "postback": {
      const handle = replyHandle(event.replyToken);
      if (!handle) return null;
      const message = jsonRecord(event.message);
      const text = message?.text;
      const postback = jsonRecord(event.postback);
      const data = postback?.data;
      const date = jsonRecord(postback?.params)?.date;
      // The stock menu opens the keyboard. Wait for its filled-in message.
      let selection, act;
      if (event.type === "postback" && typeof data === "string") {
        if (isActData(data)) act = data.slice(0, 300);
        else if (data.startsWith(CHOICE_PREFIX))
          selection =
            data.slice(CHOICE_PREFIX.length, 100) +
            (typeof date === "string" ? ":" + date : "");
        else if (
          data.startsWith(ASK_PREFIX) &&
          data !== ASK_PREFIX + "stock.find"
        )
          selection = data.slice(ASK_PREFIX.length, 100);
      }
      const hint = event.type === "message" ? languageHint(text) : undefined;
      return {
        ...common,
        type: event.type,
        lineUserId,
        replyHandle: handle,
        ...(hint ? { languageHint: hint } : {}),
        ...(selection ? { selection } : {}),
        ...(act ? { act } : {}),
        ...(event.type === "message" &&
        message?.type === "text" &&
        typeof text === "string"
          ? {
              question: text.slice(0, 5000),
              ...(typeof message.quoteToken === "string"
                ? { quoteToken: message.quoteToken.slice(0, 1024) }
                : {}),
            }
          : {}),
        ...(event.type === "message"
          ? {
              content:
                message?.type === "text"
                  ? ("text" as const)
                  : ("other" as const),
            }
          : {}),
      };
    }
    default:
      return null;
  }
}

type WebhookContext = Pick<ActionCtx, "runQuery" | "runMutation">;

export async function handleStaffLineWebhook(
  ctx: WebhookContext,
  request: Request,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const webhookKey = path.slice(WEBHOOK_PATH_PREFIX.length);
  if (!path.startsWith(WEBHOOK_PATH_PREFIX) || !isRetryKey(webhookKey))
    return new Response(null, { status: 404 });
  const signature = lineSignature(request.headers.get("x-line-signature"));
  if (!signature) return new Response(null, { status: 401 });

  let body: Uint8Array<ArrayBuffer> | null;
  try {
    body = await readBoundedBody(request, LINE_MAX_WEBHOOK_BYTES);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (body === null) return new Response(null, { status: 413 });

  try {
    const connection = await ctx.runQuery(
      internal.staffLine.events.findConnection,
      { webhookKey },
    );
    if (!connection) return new Response(null, { status: 404 });
    const secret = await decryptLineCredential(
      connection.verifierCiphertext,
      "channel-secret",
      process.env.LINE_SECRETS_KEY,
      "staff-line",
    );
    if (!(await verifyLineSignature(body, signature, secret)))
      return new Response(null, { status: 401 });

    let payload: Record<string, unknown> | null;
    try {
      payload = jsonRecord(parseJson(body));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (
      !Array.isArray(payload?.events) ||
      payload.events.length > LIMITS.events
    )
      return new Response(null, { status: 400 });
    if (payload.destination !== connection.botUserId)
      return new Response(null, { status: 401 });

    const events = (payload.events as unknown[])
      .map(normalizeStaffEvent)
      .filter((event) => event !== null);
    if (events.length === 0) return new Response(null, { status: 200 });
    const applied = await ctx.runMutation(
      internal.staffLine.events.acceptEvents,
      {
        connectionId: connection._id,
        revision: connection.revision,
        destination: connection.botUserId,
        events,
      },
    );
    // A reconnect raced this delivery: let LINE redeliver against the new OA.
    return new Response(null, { status: applied.status === "ok" ? 200 : 503 });
  } catch {
    return new Response(null, { status: 503 });
  }
}

export const staffLineWebhook = httpAction(handleStaffLineWebhook);
