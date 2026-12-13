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
  chatId: v.optional(v.string()),
  language: v.optional(v.union(v.literal("th"), v.literal("en"))),
  linkResult: v.optional(v.union(v.literal("ok"), v.literal("failed"))),
  nonce: v.optional(v.string()),
});
export type StaffLineEvent = Infer<typeof staffLineEvent>;
