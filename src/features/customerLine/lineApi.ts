import { convexSiteOrigin } from "@/lib/convex/siteOrigin";
import { typedClientRef, type RefValue } from "@/lib/convex/clientRef";
import { api } from "../../../convex/_generated/api";

const { chats, chatMessages, connection, transport } = api.customerLine;

export const lineRefs = {
  viewer: typedClientRef(connection.viewer),
  account: typedClientRef(connection.getPrimaryConnection),
  summary: typedClientRef(connection.getPrimaryConnectionSummary),
  chats: typedClientRef(chats.list),
  counts: typedClientRef(chats.counts),
  chat: typedClientRef(chats.get),
  messages: typedClientRef(chatMessages.list),
};
export const lineWrites = {
  link: chats.link,
  rename: chats.rename,
  notCustomer: chats.notCustomer,
  useAgain: chats.useAgain,
  noAnswer: chats.noAnswer,
  remind: chats.remind,
  files: chatMessages.files,
  startFile: chatMessages.startFile,
  finishFile: chatMessages.finishFile,
  send: chatMessages.send,
  again: chatMessages.again,
  setNote: connection.setNote,
  disconnect: connection.disconnectConnection,
};
/** These ask LINE, so they are actions. */
export const lineActions = {
  connect: transport.connectPrimary,
  test: transport.testConnection,
  checkLimit: transport.checkLimit,
};

export type Viewer = RefValue<typeof lineRefs.viewer>;
export type Chat = RefValue<typeof lineRefs.chats>["page"][number];
export type OpenChat = NonNullable<RefValue<typeof lineRefs.chat>>;
export type MessagePage = RefValue<typeof lineRefs.messages>;
export type ChatMessage = MessagePage["page"][number];
export type MessageFile = ChatMessage["files"][number];
export type Account = NonNullable<RefValue<typeof lineRefs.account>>;
export type ChatList = "NEEDS_YOU" | "FOLLOW_UP" | "ALL";

type QueryAnswer<T> =
  | { readonly status: "pending" }
  | { readonly status: "error" }
  | {
      readonly status: "success";
      readonly data:
        { readonly ok: true; readonly value: T } | { readonly ok: false };
    };
/** What a query said; `undefined` while it is asked and when it failed. */
export const valueOf = <T>(answer: QueryAnswer<T>): T | undefined =>
  answer.status === "success" && answer.data.ok ? answer.data.value : undefined;
export const hasFailed = <T>(answer: QueryAnswer<T>): boolean =>
  answer.status === "error" || (answer.status === "success" && !answer.data.ok);

/** Why a write was refused, and who was faster where that is the reason. */
export interface Refusal {
  readonly code: string;
  readonly by?: string | undefined;
}
/** The refusal inside an answer of a write, or null when it was done. */
export function refusalIn(
  answer:
    { readonly ok: true; readonly value: unknown } | { readonly ok: false },
): Refusal | null {
  if (!answer.ok) return { code: "FORBIDDEN" };
  const { value } = answer;
  return typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string"
    ? (value as Refusal)
    : null;
}

/**
 * Derives the full HTTPS webhook URL from `webhookPath` using `NEXT_PUBLIC_CONVEX_SITE_URL`,
 * falling back to the Convex deployment `.convex.site` host derived from `NEXT_PUBLIC_CONVEX_URL`.
 */
export function resolveLineWebhookUrl(
  webhookPath: string,
  options?: {
    readonly siteUrl?: string | undefined;
    readonly convexUrl?: string | undefined;
  },
): string {
  const normalizedPath = webhookPath.startsWith("/")
    ? webhookPath
    : `/${webhookPath}`;
  const origin = convexSiteOrigin(options?.siteUrl, options?.convexUrl);
  return origin ? `${origin}${normalizedPath}` : normalizedPath;
}
