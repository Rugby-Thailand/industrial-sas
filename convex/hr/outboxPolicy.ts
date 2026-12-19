/**
 * External HR messages are off unless the deployment sets
 * HR_EXTERNAL_NOTIFICATIONS=on, whatever the saved switches say.
 */
export const externalNotificationsEnabled = () =>
  process.env.HR_EXTERNAL_NOTIFICATIONS === "on";

export const MAX_SEND_ATTEMPTS = 5;
/** 1, 4, 16 and 64 minutes after the failed attempt. */
export const retryDelay = (attempts: number) =>
  60_000 * 4 ** Math.max(0, attempts - 1);

/**
 * Only variables made for this purpose, never another deployment secret, and
 * named for one organization (`HR_NOTIFY_<ORG ID>_…`). Every tenant shares the
 * deployment's variables, so the name is what keeps one tenant from sending
 * with another's credentials.
 */
export const channelVariableAllowed = (name: string, orgId: string) =>
  /^HR_NOTIFY_[A-Z0-9_]{1,80}$/.test(name) &&
  name.startsWith(`HR_NOTIFY_${orgId.toUpperCase()}_`) &&
  name.length > `HR_NOTIFY_${orgId}_`.length;

export interface ChannelTarget {
  readonly type: "WEBHOOK" | "DISCORD" | "TELEGRAM" | "LINE_OA";
  readonly recipient?: string | undefined;
}
export interface ChannelCall {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The provider call for one message; `value` is the deployment variable. */
export function channelCall(
  channel: ChannelTarget,
  value: string,
  message: { readonly text: string; readonly key: string },
): ChannelCall | null {
  const json = { "Content-Type": "application/json" };
  if (channel.type === "WEBHOOK" || channel.type === "DISCORD") {
    if (!value.startsWith("https://")) return null;
    return {
      url: value,
      // Receivers drop a repeated key when a send succeeded but timed out.
      headers: { ...json, "Idempotency-Key": message.key },
      body: JSON.stringify(
        channel.type === "DISCORD"
          ? { content: message.text, allowed_mentions: { parse: [] } }
          : { text: message.text, key: message.key },
      ),
    };
  }
  if (!channel.recipient) return null;
  if (channel.type === "TELEGRAM") {
    if (!/^\d+:[\w-]+$/.test(value)) return null;
    return {
      url: `https://api.telegram.org/bot${value}/sendMessage`,
      headers: json,
      body: JSON.stringify({ chat_id: channel.recipient, text: message.text }),
    };
  }
  return {
    url: "https://api.line.me/v2/bot/message/push",
    headers: {
      ...json,
      Authorization: `Bearer ${value}`,
    },
    body: JSON.stringify({
      to: channel.recipient,
      messages: [{ type: "text", text: message.text }],
    }),
  };
}
