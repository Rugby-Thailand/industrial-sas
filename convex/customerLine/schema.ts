import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";

/**
 * The chats customers have with the company's LINE Official Account.
 *
 * Every row belongs to the connection (one Official Account) it came from, so
 * a second account never mixes with the first. A chat is one LINE group or one
 * person, for good: a group the account joins again is the same chat.
 *
 * LINE's own IDs (`lineId`, `lineUserId`, `lineMessageId`), keys of files and
 * sealed provider material never leave the backend.
 */
export const connectionState = v.union(
  v.literal("setup"),
  v.literal("active"),
  v.literal("disconnected"),
);
export const chatKind = v.union(v.literal("GROUP"), v.literal("PERSON"));
export const chatState = v.union(
  /** Nobody said whose it is. */
  v.literal("NEW"),
  v.literal("LINKED"),
  /** Nothing of it is saved. */
  v.literal("NOT_CUSTOMER"),
);
export const messageFrom = v.union(
  v.literal("CUSTOMER"),
  v.literal("STAFF"),
  v.literal("APP"),
);
export const messageKind = v.union(
  v.literal("TEXT"),
  v.literal("IMAGE"),
  v.literal("VIDEO"),
  v.literal("AUDIO"),
  v.literal("FILE"),
  v.literal("STICKER"),
  v.literal("PLACE"),
  /** A quotation. */
  v.literal("PAPER"),
  /** Whether a delivery arrived, with a button that says yes. */
  v.literal("QUESTION"),
  /** Written by the app in the thread only, never sent. */
  v.literal("NOTE"),
  /** Something LINE made since. Its words are only in LINE. */
  v.literal("OTHER"),
);
export const fileState = v.union(
  v.literal("LOADING"),
  v.literal("READY"),
  /** Over 50 MB: it can only be opened in LINE. */
  v.literal("TOO_LARGE"),
  /** LINE does not have it any more, or never gave it. */
  v.literal("GONE"),
);
/** What a note says of a delivery: it left, or it was delivered. */
export const deliveryNote = v.union(v.literal("LEFT"), v.literal("DELIVERED"));
/** Where the customer says something is. */
export const place = v.object({
  title: v.optional(v.string()),
  address: v.optional(v.string()),
  latitude: v.number(),
  longitude: v.number(),
});

export const messageState = v.union(
  v.literal("WAITING"),
  v.literal("SENT"),
  v.literal("FAILED"),
  v.literal("TAKEN_BACK"),
);
/** Why a message did not go. The words are the screen's. */
export const messageReason = v.union(
  /** The account is not in the group, or the person blocked it. */
  v.literal("LINE_CHAT_CLOSED"),
  v.literal("LINE_CONNECTION_CLOSED"),
  /** The chat is another customer's now, or the customer is archived. */
  v.literal("LINE_CUSTOMER_CHANGED"),
  /** What it is about moved on before the message left. */
  v.literal("LINE_NOT_NEEDED"),
  /** Whoever sent it lost the right before it left. */
  v.literal("LINE_NOT_ALLOWED"),
  v.literal("LINE_LIMIT_REACHED"),
  v.literal("LINE_BUSY"),
  v.literal("LINE_REFUSED"),
  /** LINE never confirmed: it may be in the chat or not. */
  v.literal("LINE_NOT_SURE"),
);

const messageFile = v.object({
  state: fileState,
  /** In R2. Known before the first byte, so a deletion always finds it. */
  key: v.optional(v.string()),
  name: v.optional(v.string()),
  type: v.optional(v.string()),
  size: v.optional(v.number()),
  /** A smaller copy of our own photo, for the chat in LINE. */
  previewKey: v.optional(v.string()),
  /** Fetching it from LINE: tries so far, and who is at it until when. */
  tries: v.optional(v.number()),
  waits: v.optional(v.number()),
  busyUntil: v.optional(v.number()),
});

export const customerLineTables = {
  customerLineConnections: defineTable(
    tenantFields({
      botUserId: v.string(),
      basicId: v.string(),
      name: v.string(),
      state: connectionState,
      /** The single OA the screens show. */
      primary: v.boolean(),
      /** Opaque, stable webhook route; reused when the same bot reconnects. */
      webhookKey: v.string(),
      /** Bumped on every reconnect/disconnect so in-flight work goes stale. */
      revision: v.number(),
      /** Sealed by transport; absent while disconnected. */
      sealedVerifier: v.optional(v.string()),
      sealedSender: v.optional(v.string()),
      /** Our own words for the notice; without them the app's. */
      note: v.optional(v.string()),
      identityVerifiedAt: v.number(),
      webhookVerifiedAt: v.optional(v.number()),
      testSentAt: v.optional(v.number()),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_primary", byOrg("primary"))
    .index("by_orgId_botUserId", byOrg("botUserId"))
    .index("by_orgId_webhookKey", byOrg("webhookKey")),
  /** One LINE group or person, for good. */
  customerLineChats: defineTable(
    tenantFields({
      connectionId: v.id("customerLineConnections"),
      /** The chat in LINE: the group's ID or the person's. */
      lineId: v.string(),
      kind: chatKind,
      state: chatState,
      customerId: v.optional(v.id("customers")),
      linkedAt: v.optional(v.number()),
      linkedByUserId: v.optional(v.id("users")),
      /** LINE's name. Of a group it goes when the chat is linked. */
      lineName: v.optional(v.string()),
      /** When LINE was last asked for it. */
      nameAt: v.optional(v.number()),
      /** What staff call it. */
      name: v.optional(v.string()),
      /** Not in the group, or blocked by the person: nothing can be sent. */
      away: v.boolean(),
      /** Missing: LINE never said. */
      friend: v.optional(v.boolean()),
      /** LINE's time of the last join, leave, follow or unfollow. */
      movedAt: v.optional(v.number()),
      /** The first message nobody answered. Missing: nobody waits. */
      waitingSince: v.optional(v.number()),
      /** It waits because somebody asked to be reminded. */
      reminded: v.optional(v.literal(true)),
      /** Comes back to "Needs you" then. */
      remindAt: v.optional(v.number()),
      /** Since when it waited, if somebody put it off until `remindAt`. */
      putOffSince: v.optional(v.number()),
      /**
       * Missing: in no list. So is a chat that is not a customer's, and a
       * person who only added the account.
       */
      lastAt: v.optional(v.number()),
      lastInAt: v.optional(v.number()),
      last: v.optional(
        v.object({
          messageId: v.id("customerLineMessages"),
          at: v.number(),
          from: messageFrom,
          kind: messageKind,
          text: v.optional(v.string()),
          deleted: v.optional(v.literal(true)),
          personId: v.optional(v.id("customerLinePeople")),
          userId: v.optional(v.id("users")),
        }),
      ),
      /** When the chat was told that it is saved. */
      noticeAt: v.optional(v.number()),
      /** Somebody is telling it now, until then. */
      noticeUntil: v.optional(v.number()),
      version: v.number(),
    }),
  )
    .index("by_orgId_connectionId_lineId", byOrg("connectionId", "lineId"))
    .index(
      "by_orgId_connectionId_waitingSince",
      byOrg("connectionId", "waitingSince"),
    )
    .index("by_orgId_connectionId_remindAt", byOrg("connectionId", "remindAt"))
    .index("by_orgId_connectionId_lastAt", byOrg("connectionId", "lastAt"))
    .index(
      "by_orgId_connectionId_customerId_lastAt",
      byOrg("connectionId", "customerId", "lastAt"),
    )
    .index("by_orgId_state_lastAt", byOrg("state", "lastAt")),
  /** Who wrote in a chat. Nobody is here who did not write. */
  customerLinePeople: defineTable(
    tenantFields({
      chatId: v.id("customerLineChats"),
      lineUserId: v.string(),
      name: v.optional(v.string()),
      /** When LINE was last asked for it. */
      nameAt: v.optional(v.number()),
    }),
  ).index("by_orgId_chatId_lineUserId", byOrg("chatId", "lineUserId")),
  /**
   * Every message of a chat, in and out. What goes out has a `state` and the
   * fields of the queue (`messages.ts`). One row is one push.
   */
  customerLineMessages: defineTable(
    tenantFields({
      connectionId: v.id("customerLineConnections"),
      chatId: v.id("customerLineChats"),
      /** LINE's time; for ours the time it was queued. */
      at: v.number(),
      from: messageFrom,
      kind: messageKind,
      text: v.optional(v.string()),
      place: v.optional(place),
      /** One for what came in; an answer may have a few. */
      files: v.optional(v.array(messageFile)),
      /** A saved problem uses it, so the clean-up leaves it. */
      keep: v.optional(v.literal(true)),

      /** What came in. Without a person: LINE did not say who. */
      lineMessageId: v.optional(v.string()),
      personId: v.optional(v.id("customerLinePeople")),
      editedAt: v.optional(v.number()),
      deletedAt: v.optional(v.number()),

      /** The paper it is about, its number, and whose it is. */
      sourceId: v.optional(v.id("salesQuotations")),
      versionNo: v.optional(v.number()),
      paperNumber: v.optional(v.string()),
      customerId: v.optional(v.id("customers")),

      /**
       * The delivery that a note or the question is about, with what the thread
       * shows of it. A question has no `about`.
       */
      dispatchId: v.optional(v.id("stockDispatches")),
      delivery: v.optional(
        v.object({
          about: v.optional(deliveryNote),
          number: v.string(),
          pallets: v.number(),
        }),
      ),
      /** Of the code behind the button of a question. */
      codeHash: v.optional(v.string()),
      /** Somebody in the chat pressed it. It counts once. */
      answered: v.optional(
        v.object({
          at: v.number(),
          personId: v.optional(v.id("customerLinePeople")),
        }),
      ),

      state: v.optional(messageState),
      reason: v.optional(messageReason),
      /** From the browser: one tap sends once. */
      clientId: v.optional(v.string()),
      /** Since when the customer waited, if it does not arrive. */
      waitedSince: v.optional(v.number()),
      /** The right its sender must still have when it leaves. */
      permissionCode: v.optional(v.string()),
      /** And where, when it is a right in one warehouse: that of a delivery. */
      warehouseId: v.optional(v.id("warehouses")),
      queuedAt: v.optional(v.number()),
      queuedByUserId: v.optional(v.id("users")),
      /** Nothing leaves before this. */
      leavesAt: v.optional(v.number()),
      retryKey: v.optional(v.string()),
      /** LINE forgets a key after a day. */
      keyMadeAt: v.optional(v.number()),
      attempts: v.optional(v.number()),
      /** An attempt may have reached LINE: only the same key may follow. */
      uncertain: v.optional(v.boolean()),
      leaseId: v.optional(v.string()),
      leaseExpiresAt: v.optional(v.number()),
      acceptedRequestId: v.optional(v.string()),
      finishedAt: v.optional(v.number()),
    }),
  )
    .index("by_orgId_chatId_at", byOrg("chatId", "at"))
    .index(
      "by_orgId_connectionId_lineMessageId",
      byOrg("connectionId", "lineMessageId"),
    )
    .index("by_orgId_chatId_clientId", byOrg("chatId", "clientId"))
    /** One row for each version of a paper and chat, whatever is tried. */
    .index(
      "by_orgId_sourceId_versionNo_chatId",
      byOrg("sourceId", "versionNo", "chatId"),
    )
    .index("by_orgId_dispatchId", byOrg("dispatchId"))
    .index("by_orgId_chatId_codeHash", byOrg("chatId", "codeHash"))
    /** Daily retention, without what a problem uses (retention.ts). */
    .index("by_orgId_keep_at", byOrg("keep", "at")),
  /** A file somebody picked for an answer, until the answer takes it. */
  customerLineUploads: defineTable(
    tenantFields({
      chatId: v.id("customerLineChats"),
      key: v.string(),
      previewKey: v.optional(v.string()),
      name: v.string(),
      type: v.string(),
      size: v.number(),
      state: v.union(v.literal("PENDING"), v.literal("READY")),
      expiresAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_expiresAt", byOrg("expiresAt")),
  /** Signed-event idempotency and unsend tombstones, per connection. */
  customerLineEvents: defineTable(
    tenantFields({
      connectionId: v.id("customerLineConnections"),
      eventId: v.string(),
      receivedAt: v.number(),
      unsentMessageId: v.optional(v.string()),
    }),
  )
    .index("by_orgId_connectionId_eventId", byOrg("connectionId", "eventId"))
    .index(
      "by_orgId_connectionId_unsentMessageId",
      byOrg("connectionId", "unsentMessageId"),
    )
    /** Daily retention deletes rows after 30 days (retention.ts). */
    .index("by_orgId_receivedAt", byOrg("receivedAt")),
};

/**
 * Global routing for calls without a login. A webhook route resolves an opaque
 * key (or a bot user ID) to exactly one owning organization; the connection
 * itself is then read under that owner's tenant prefix and cross-checked.
 */
export const customerLineGlobalTables = {
  customerLineRoutes: defineTable({
    webhookKey: v.string(),
    botUserId: v.string(),
    ownerOrganizationId: v.id("organizations"),
    connectionId: v.id("customerLineConnections"),
  })
    .index("by_webhookKey", ["webhookKey"])
    .index("by_botUserId", ["botUserId"]),
  /**
   * Where a code leads that LINE, or a customer, opens without a login: to one
   * file of one answer. Only the hash of the code is kept.
   */
  customerLineFileRoutes: defineTable({
    codeHash: v.string(),
    ownerOrganizationId: v.id("organizations"),
    messageId: v.id("customerLineMessages"),
    /** Which of its files, and whether the smaller copy of it. */
    place: v.number(),
    preview: v.boolean(),
  })
    .index("by_codeHash", ["codeHash"])
    .index("by_messageId", ["messageId"]),
};
