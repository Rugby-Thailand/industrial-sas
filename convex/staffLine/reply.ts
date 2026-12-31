import { isLineUserId, providerRequest as lineRequest } from "../customerLine";
import { appOrigin } from "../lib/appOrigin";
import {
  ALT_TEXT,
  buildMessage,
  type MessageInput,
  type MessageLanguage,
} from "../model/chat/messages";

/**
 * Reply helper. Every message goes out as a reply with the work row's reply
 * token through `provider.sendReply`; this module only shapes the body and
 * starts LINE's loading animation. Each message names its sender, such as
 * "HR · Yongkit"; the chat name stays the account's own (5.8).
 */

/** LINE allows sender names up to 20 characters. */
export const SENDERS = {
  yongkit: { en: "Yongkit", th: "โยงกิจ" },
  ownerBrief: { en: "Owner · Yongkit", th: "ภาพรวม · โยงกิจ" },
  warehouse: { en: "Warehouse · Yongkit", th: "คลังสินค้า · โยงกิจ" },
  purchasing: { en: "Purchasing · Yongkit", th: "จัดซื้อ · โยงกิจ" },
  hr: { en: "HR · Yongkit", th: "HR · โยงกิจ" },
} as const satisfies Record<string, Record<MessageLanguage, string>>;
export type Sender = keyof typeof SENDERS;

/** Icons live at public/line/sender/<agent>.png; LINE needs HTTPS for them. */
export function senderOf(
  agent: Sender,
  language: MessageLanguage,
  origin = appOrigin(),
) {
  const name = SENDERS[agent][language];
  return origin?.startsWith("https://")
    ? { name, iconUrl: `${origin}/line/sender/${agent}.png` }
    : { name };
}

/** The fixed reply body for one work row: catalogue messages and their sender. */
export function replyBody(
  inputs: readonly MessageInput[],
  language: MessageLanguage,
  agent: Sender = "yongkit",
  quoteToken?: string,
): string {
  const sender = senderOf(agent, language);
  const messages = inputs.map((input) => ({
    ...buildMessage(input, language),
    sender,
  }));
  if (inputs.length > 1 && inputs.every((input) => input.type === "answer")) {
    return JSON.stringify({
      messages: [
        {
          ...messages[0],
          contents: {
            type: "carousel",
            contents: messages.slice(0, 10).map((m) => m.contents),
          },
        },
      ],
    });
  }
  const first = inputs[0];
  // LINE supports quoteToken on text, not Flex. Keep the linked card alongside it.
  if (quoteToken && first?.type === "answer") {
    return JSON.stringify({
      messages: [
        {
          type: "text",
          text: ALT_TEXT[language],
          quoteToken,
          sender,
        },
        ...messages,
      ],
    });
  }
  return JSON.stringify({ messages });
}

/** LINE sends at most five messages in one reply. */
const REPLY_MESSAGES_MAX = 5;

/**
 * An agent's answer (5.3, 5.8): its text first, then the answer cards of
 * its last read (one carousel) and any confirm cards it prepared.
 */
export function agentReplyBody(
  text: string | undefined,
  inputs: readonly MessageInput[],
  language: MessageLanguage,
  agent: Sender,
): string {
  const sender = senderOf(agent, language);
  const answers = inputs.filter((input) => input.type === "answer");
  const others = inputs.filter((input) => input.type !== "answer");
  const part = (group: readonly MessageInput[]) =>
    group.length
      ? (
          JSON.parse(replyBody(group, language, agent)) as {
            messages: unknown[];
          }
        ).messages
      : [];
  const messages = [
    ...(text?.trim()
      ? [{ type: "text", text: text.trim().slice(0, 5000), sender }]
      : []),
    ...part(answers),
    ...part(others),
  ].slice(0, REPLY_MESSAGES_MAX);
  return messages.length
    ? JSON.stringify({ messages })
    : replyBody([{ type: "tryAgain" }], language, agent);
}

/**
 * The words a reply body shows the person, for chat context (5.9): every
 * text component and text message, one per line. Postback data, links and
 * confirm card codes are never text components, so they are never kept.
 */
export function readableText(body: string): string {
  const lines: string[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if (
      record.type === "text" &&
      typeof record.text === "string" &&
      record.quoteToken === undefined
    )
      lines.push(record.text);
    for (const [key, value] of Object.entries(record))
      if (key !== "action" && key !== "sender") visit(value);
  };
  try {
    visit((JSON.parse(body) as { messages?: unknown }).messages);
  } catch {
    return "";
  }
  return lines.join("\n");
}

const LOADING_STEPS = 5;
/**
 * `POST /v2/bot/chat/loading/start`: LINE's typing animation in a 1:1 chat
 * for up to 60 seconds, or until the reply arrives (3.7). Best effort.
 */
export async function startLoading(
  token: string,
  lineUserId: string,
  seconds = 60,
): Promise<boolean> {
  if (!isLineUserId(lineUserId)) return false;
  const loadingSeconds = Math.min(
    60,
    Math.max(
      LOADING_STEPS,
      Math.round(seconds / LOADING_STEPS) * LOADING_STEPS,
    ),
  );
  try {
    return await lineRequest(
      "/v2/bot/chat/loading/start",
      token,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: lineUserId, loadingSeconds }),
      },
      (response) => response.ok,
    );
  } catch {
    return false;
  }
}
