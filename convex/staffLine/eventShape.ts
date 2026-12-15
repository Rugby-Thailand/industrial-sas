import { v, type Infer } from "convex/values";
export const staffLineEvent = v.object({
  eventId: v.string(),
  timestamp: v.number(),
  type: v.union(
    v.literal("leave"),
    v.literal("message"),
    v.literal("postback"),
    v.literal("follow"),
    v.literal("unfollow"),
    v.literal("accountLink"),
  ),
  lineUserId: v.optional(v.string()),
  replyHandle: v.optional(v.string()),
  question: v.optional(v.string()),
  quoteToken: v.optional(v.string()),
  selection: v.optional(v.string()),
  /** Postback data of an action, Confirm or Cancel button. */
  act: v.optional(v.string()),
  chatId: v.optional(v.string()),
  /** Typed text's own language, if it shows one; see languageHint. */
  languageHint: v.optional(v.union(v.literal("th"), v.literal("en"))),
  linkResult: v.optional(v.union(v.literal("ok"), v.literal("failed"))),
  nonce: v.optional(v.string()),
  /** Message events only: anything but text gets Text only (3.11). */
  content: v.optional(v.union(v.literal("text"), v.literal("other"))),
});
export type StaffLineEvent = Infer<typeof staffLineEvent>;
