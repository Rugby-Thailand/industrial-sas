import { httpAction, type ActionCtx } from "../_generated/server";
import {
  decryptLineCredential,
  lineSignature,
  verifyLineSignature,
} from "../customerLine/transportCrypto";
import {
  boundedProviderId,
  isRetryKey,
  jsonRecord,
  LINE_MAX_WEBHOOK_BYTES,
  parseJson,
  readBoundedBody,
} from "../customerLine/transportInput";
import { postbackCategory, textCategory } from "./intent";
import { isLineUserId, LIMITS, WEBHOOK_PATH_PREFIX } from "./policy";
import {
  acceptHrEvents,
  findHrConnection,
  type HrLineEvent,
} from "./references";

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
 * Signed event → normalized, private-free shape. Only one-on-one chats are
 * kept (except `accountLink failed`, which LINE sends without a source).
 * Typed text is reduced to a category here and never crosses into storage.
 */
export function normalizeHrEvent(value: unknown): HrLineEvent | null {
  const event = jsonRecord(value);
  if (!event || event.mode === "standby") return null;
  const eventId = boundedProviderId(event.webhookEventId);
  if (!eventId || !isClock(event.timestamp)) return null;
  const common = { eventId, timestamp: event.timestamp };
  const source = jsonRecord(event.source);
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
  // Groups, rooms and unknown sources are never HR conversations.
  if (!lineUserId) return null;
  switch (event.type) {
    case "follow":
    case "unfollow":
      return { ...common, type: event.type, lineUserId };
    case "message":
    case "postback": {
      const handle = replyHandle(event.replyToken);
      if (!handle) return null;
      const category =
        event.type === "postback"
          ? postbackCategory(jsonRecord(event.postback)?.data)
          : textCategory(
              jsonRecord(event.message)?.type === "text"
                ? jsonRecord(event.message)?.text
                : undefined,
            );
      return {
        ...common,
        type: event.type,
        lineUserId,
        replyHandle: handle,
        category,
      };
    }
    default:
      return null;
  }
}

type WebhookContext = Pick<ActionCtx, "runQuery" | "runMutation">;

export async function handleHrLineWebhook(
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
    const connection = await ctx.runQuery(findHrConnection, { webhookKey });
    if (!connection) return new Response(null, { status: 404 });
    const secret = await decryptLineCredential(
      connection.verifierCiphertext,
      "channel-secret",
      process.env.LINE_SECRETS_KEY,
      "hr-line",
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
      .map(normalizeHrEvent)
      .filter((event) => event !== null);
    if (events.length === 0) return new Response(null, { status: 200 });
    const applied = await ctx.runMutation(acceptHrEvents, {
      connectionId: connection._id,
      revision: connection.revision,
      destination: connection.botUserId,
      events,
    });
    // A reconnect raced this delivery: let LINE redeliver against the new OA.
    return new Response(null, { status: applied.status === "ok" ? 200 : 503 });
  } catch {
    return new Response(null, { status: 503 });
  }
}

export const hrLineWebhook = httpAction(handleHrLineWebhook);
