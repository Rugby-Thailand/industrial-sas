import type { Infer } from "convex/values";

import { internal } from "../_generated/api";
import { httpAction, type ActionCtx } from "../_generated/server";
import { sha256Hex } from "../lib/idempotency";
import {
  cleanName,
  CHAT_LIMITS,
  wellFormed,
} from "../model/customerLine/chats";
import { LIMITS, WEBHOOK_PATH_PREFIX } from "./policy";
import {
  decryptLineCredential,
  lineSignature,
  verifyLineSignature,
} from "./transportCrypto";
import {
  boundedProviderId,
  boundedText,
  isLineGroupId,
  isLineUserId,
  isReplyToken,
  isRetryKey,
  jsonRecord,
  LINE_MAX_WEBHOOK_BYTES,
  parseJson,
  readBoundedBody,
} from "./transportInput";
import type { lineEvent } from "./validators";

type LineWebhookEvent = Infer<typeof lineEvent>;
type Content = NonNullable<LineWebhookEvent["message"]>;

/**
 * More than LINE lets anybody write, and little enough that a page of messages
 * can always be read. What is longer is cut and not lost.
 */
const MOST_TEXT = 2 * CHAT_LIMITS.text;
const words = (value: unknown) =>
  typeof value === "string" && value.trim() !== ""
    ? { text: wellFormed(value.slice(0, MOST_TEXT)) }
    : {};

const FILE_KINDS = {
  image: "IMAGE",
  video: "VIDEO",
  audio: "AUDIO",
  file: "FILE",
} as const;

/** What a message says. One of a kind we do not know is kept without words. */
function contentOf(message: Record<string, unknown>): Content {
  switch (message.type) {
    case "text":
      return { kind: "TEXT", ...words(message.text) };
    case "image":
    case "video":
    case "audio":
    case "file": {
      const name =
        typeof message.fileName === "string"
          ? cleanName(message.fileName, CHAT_LIMITS.fileName)
          : undefined;
      const size = message.fileSize;
      const provider = jsonRecord(message.contentProvider)?.type;
      return {
        kind: FILE_KINDS[message.type],
        file: {
          ...(name === undefined ? {} : { name }),
          ...(Number.isSafeInteger(size) ? { size: size as number } : {}),
          atLine: provider === undefined || provider === "line",
        },
      };
    }
    case "sticker": {
      // LINE does not give the picture, only what it is about.
      const { keywords } = message;
      return {
        kind: "STICKER",
        ...words(
          message.text ??
            (Array.isArray(keywords)
              ? keywords.slice(0, 3).filter(isText).join(", ")
              : undefined),
        ),
      };
    }
    case "location": {
      const { latitude, longitude } = message;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
        return { kind: "OTHER" };
      const line = (value: unknown) =>
        typeof value === "string" ? cleanName(value, 300) : undefined;
      const title = line(message.title);
      const address = line(message.address);
      return {
        kind: "PLACE",
        place: {
          ...(title === undefined ? {} : { title }),
          ...(address === undefined ? {} : { address }),
          latitude: latitude as number,
          longitude: longitude as number,
        },
      };
    }
    default:
      return { kind: "OTHER" };
  }
}
const isText = (value: unknown): value is string => typeof value === "string";

/** Rooms (chats of several people without a group) stay out. */
function chatOf(source: Record<string, unknown> | null) {
  const sender = isLineUserId(source?.userId)
    ? { senderId: source.userId }
    : {};
  if (source?.type === "group" && isLineGroupId(source.groupId))
    return { kind: "GROUP" as const, lineId: source.groupId, ...sender };
  if (source?.type === "user" && isLineUserId(source.userId))
    return { kind: "PERSON" as const, lineId: source.userId, ...sender };
  return null;
}

/** LINE's clock may be a little before ours, and no more than that. */
const CLOCK_MS = 5 * 60_000;

async function normalizeEvent(
  value: unknown,
): Promise<LineWebhookEvent | null> {
  const event = jsonRecord(value);
  const chat = chatOf(jsonRecord(event?.source));
  // In standby another system of the account answers.
  if (event === null || chat === null || event.mode === "standby") return null;
  const eventId = boundedProviderId(event.webhookEventId);
  const { timestamp } = event;
  if (
    !eventId ||
    typeof timestamp !== "number" ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0
  )
    return null;
  const common = {
    ...chat,
    eventId,
    timestamp: Math.min(timestamp, Date.now() + CLOCK_MS),
    ...(isReplyToken(event.replyToken) ? { replyToken: event.replyToken } : {}),
  };
  const messageIdOf = (from: unknown) => boundedProviderId(from, LIMITS.lineId);
  switch (event.type) {
    case "join":
    case "leave":
      return chat.kind === "GROUP" ? { ...common, type: event.type } : null;
    case "follow":
    case "unfollow":
      return chat.kind === "PERSON" ? { ...common, type: event.type } : null;
    case "message":
    case "messageEdited": {
      const message = jsonRecord(event.message);
      const messageId = messageIdOf(message?.id);
      return message && messageId
        ? {
            ...common,
            type: event.type === "message" ? "message" : "edit",
            messageId,
            message: contentOf(message),
          }
        : null;
    }
    case "unsend": {
      const messageId = messageIdOf(jsonRecord(event.unsend)?.messageId);
      return messageId ? { ...common, type: "unsend", messageId } : null;
    }
    case "postback": {
      const code = boundedText(jsonRecord(event.postback)?.data, 300);
      // Only its hash goes on: a log may hold what a function was given.
      return code
        ? { ...common, type: "tap", codeHash: await sha256Hex(code) }
        : null;
    }
    default:
      return null;
  }
}

/** One event that cannot be read says nothing about the others. */
async function readEvent(value: unknown): Promise<LineWebhookEvent | null> {
  try {
    return await normalizeEvent(value);
  } catch {
    return null;
  }
}

type WebhookContext = Pick<ActionCtx, "runQuery" | "runMutation">;

async function handleLineWebhook(
  ctx: WebhookContext,
  request: Request,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith(WEBHOOK_PATH_PREFIX)) {
    return new Response(null, { status: 404 });
  }
  const webhookKey = path.slice(WEBHOOK_PATH_PREFIX.length);
  const signature = lineSignature(request.headers.get("x-line-signature"));
  if (!isRetryKey(webhookKey)) return new Response(null, { status: 404 });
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
      internal.customerLine.events.findConnection,
      { webhookKey },
    );
    if (!connection) {
      return new Response(null, { status: 404 });
    }
    const secret = await decryptLineCredential(
      connection.secretCiphertext,
      "channel-secret",
      process.env.LINE_SECRETS_KEY,
    );
    if (!(await verifyLineSignature(body, signature, secret))) {
      return new Response(null, { status: 401 });
    }

    let payload: Record<string, unknown> | null;
    try {
      payload = jsonRecord(parseJson(body));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (!Array.isArray(payload?.events))
      return new Response(null, { status: 400 });
    if (payload.destination !== connection.botUserId) {
      return new Response(null, { status: 401 });
    }

    const events = (
      await Promise.all((payload.events as unknown[]).map(readEvent))
    )
      .filter((event) => event !== null)
      .sort((a, b) => a.timestamp - b.timestamp);
    if (events.length === 0 && payload.events.length > 0) {
      return new Response(null, { status: 200 });
    }
    let failed = false;
    // One call in practice. An empty list still proves the address.
    for (
      let from = 0;
      from === 0 || from < events.length;
      from += LIMITS.events
    ) {
      const accepted = await ctx.runMutation(
        internal.customerLine.events.acceptEvents,
        {
          connectionId: connection._id,
          destination: connection.botUserId,
          revision: connection.revision,
          events: events.slice(from, from + LIMITS.events),
        },
      );
      if (accepted.status !== "ok") return new Response(null, { status: 503 });
      failed ||= accepted.failed > 0;
    }
    // LINE sends all of them again, and the ones that are here do nothing.
    return new Response(null, { status: failed ? 503 : 200 });
  } catch {
    return new Response(null, { status: 503 });
  }
}

export const lineWebhook = httpAction(handleLineWebhook);
