import { isLineUserId, providerRequest as lineRequest } from "../customerLine";
import {
  ALT_TEXT,
  buildMessage,
  type MessageInput,
  type MessageLanguage,
} from "../model/chat/messages";
import { appOrigin } from "./policy";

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
