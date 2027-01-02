import { convexSiteOrigin } from "@/lib/convex/siteOrigin";
import { typedClientRef, type RefValue } from "@/lib/convex/clientRef";
import { api } from "../../../convex/_generated/api";

export const lineRefs = {
  viewer: typedClientRef(api.customerLine.connection.viewer),
  account: typedClientRef(api.customerLine.connection.getPrimaryConnection),
  summary: typedClientRef(
    api.customerLine.connection.getPrimaryConnectionSummary,
  ),
  chats: typedClientRef(api.customerLine.chats.list),
  counts: typedClientRef(api.customerLine.chats.counts),
  chat: typedClientRef(api.customerLine.chats.get),
  messages: typedClientRef(api.customerLine.chatMessages.list),
};
export const lineWrites = {
  link: api.customerLine.chats.link,
  rename: api.customerLine.chats.rename,
  notCustomer: api.customerLine.chats.notCustomer,
  useAgain: api.customerLine.chats.useAgain,
  noAnswer: api.customerLine.chats.noAnswer,
  remind: api.customerLine.chats.remind,
  files: api.customerLine.chatMessages.files,
  startFile: api.customerLine.chatMessages.startFile,
  finishFile: api.customerLine.chatMessages.finishFile,
  send: api.customerLine.chatMessages.send,
  again: api.customerLine.chatMessages.again,
  setNote: api.customerLine.connection.setNote,
  disconnect: api.customerLine.connection.disconnectConnection,
};
/** These ask LINE, so they are actions. */
export const lineActions = {
  connect: api.customerLine.transport.connectPrimary,
  test: api.customerLine.transport.testConnection,
  checkLimit: api.customerLine.transport.checkLimit,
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
