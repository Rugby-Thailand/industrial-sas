import { v, type Validator } from "convex/values";

import {
  chatKind,
  chatState,
  connectionState,
  deliveryNote,
  fileState,
  messageFrom,
  messageKind,
  messageReason,
  messageState,
  place,
} from "./schema";

/** A count read with a bounded `take`; `more` means "at least `count`". */
export const boundedCount = v.object({ count: v.number(), more: v.boolean() });

/* What the screens get: no ID of LINE's, no key of a file, nothing sealed. */

const chatFields = {
  _id: v.id("customerLineChats"),
  kind: chatKind,
  state: chatState,
  /** What staff call it. */
  name: v.optional(v.string()),
  /** What LINE calls it. Of a group only until it is linked. */
  lineName: v.optional(v.string()),
  customer: v.optional(
    v.object({
      customerId: v.id("customers"),
      name: v.string(),
      archived: v.boolean(),
    }),
  ),
  /**
   * The day it was first known. Only of a chat that is not a customer's, as
   * nothing else is left to know it by.
   */
  firstAt: v.optional(v.number()),
  /** The account is not in the group, or the person blocked it. */
  away: v.boolean(),
  /** Missing: LINE never said. With `lastInAt`: whether a message may fail. */
  friend: v.optional(v.boolean()),
  waitingSince: v.optional(v.number()),
  /** It waits because somebody asked to be reminded. */
  reminded: v.boolean(),
  remindAt: v.optional(v.number()),
  lastAt: v.optional(v.number()),
  /** When the customer last wrote. */
  lastInAt: v.optional(v.number()),
  last: v.optional(
    v.object({
      messageId: v.id("customerLineMessages"),
      at: v.number(),
      from: messageFrom,
      kind: messageKind,
      /** One short line. */
      text: v.optional(v.string()),
      deleted: v.boolean(),
      /** Who wrote it. Null: LINE did not say. */
      by: v.union(v.string(), v.null()),
      /** The reader did. */
      mine: v.boolean(),
    }),
  ),
  /** Send back with every change of the chat. */
  version: v.number(),
};
export const chatView = v.object(chatFields);
export const openChatView = v.object({
  ...chatFields,
  /** Why it cannot be answered now. Missing: it can. */
  problem: v.optional(messageReason),
});

export const messageView = v.object({
  _id: v.id("customerLineMessages"),
  at: v.number(),
  from: messageFrom,
  kind: messageKind,
  /** Who wrote it. Null: LINE did not say, or the app did. */
  by: v.union(v.string(), v.null()),
  /** Who in the chat: two people in a group may have the same name. */
  personId: v.optional(v.id("customerLinePeople")),
  /** The reader sent it. */
  mine: v.boolean(),
  /** What their browser sent it with, so the screen knows its own again. */
  clientId: v.optional(v.string()),
  text: v.optional(v.string()),
  place: v.optional(place),
  /** In their order; `chatMessages.files` gives the addresses. */
  files: v.array(
    v.object({
      state: fileState,
      name: v.optional(v.string()),
      type: v.optional(v.string()),
      size: v.optional(v.number()),
    }),
  ),
  editedAt: v.optional(v.number()),
  /** The customer deleted it; only the row is left. */
  deleted: v.boolean(),
  /** A problem was saved from it. */
  savedAsProblem: v.optional(v.literal(true)),
  paper: v.optional(
    v.object({
      quotationId: v.id("salesQuotations"),
      number: v.optional(v.string()),
      versionNo: v.number(),
    }),
  ),
  /** What a note or a question is about. The words of a note are the screen's. */
  delivery: v.optional(
    v.object({
      /** Of a note. */
      about: v.optional(deliveryNote),
      /** Of a note: its page. Missing: this reader may not open that. */
      page: v.optional(
        v.object({
          dispatchId: v.id("stockDispatches"),
          warehouseId: v.id("warehouses"),
        }),
      ),
      number: v.string(),
      pallets: v.number(),
      /** Of a question that waits: not before this time. */
      leavesAt: v.optional(v.number()),
      /** Of a question: when somebody pressed "All arrived", and who. */
      answered: v.optional(
        v.object({
          at: v.number(),
          /** Null: LINE did not say. */
          by: v.union(v.string(), v.null()),
          /** It is what counts now: nobody here took it back. */
          counts: v.boolean(),
        }),
      ),
      /**
       * Of a question: when one of us said what arrived, and whether all did.
       * Only for a reader who may open the page of the delivery.
       */
      said: v.optional(
        v.object({
          at: v.number(),
          by: v.union(v.string(), v.null()),
          all: v.boolean(),
        }),
      ),
    }),
  ),
  /** What became of one of ours. */
  state: v.optional(messageState),
  reason: v.optional(messageReason),
  /** Only with `LINE_NOT_SURE`: sending again is refused later. */
  sendAgainUntil: v.optional(v.number()),
});

export const connectionView = v.object({
  _id: v.id("customerLineConnections"),
  name: v.string(),
  basicId: v.string(),
  state: connectionState,
  webhookPath: v.string(),
  identityVerifiedAt: v.number(),
  webhookVerifiedAt: v.optional(v.number()),
  testSentAt: v.optional(v.number()),
  /** Our own words for the notice, and the app's for when there are none. */
  note: v.optional(v.string()),
  defaultNote: v.string(),
});

export const pageOf = <Item extends Validator<unknown, "required", string>>(
  item: Item,
) =>
  v.object({
    page: v.array(item),
    continueCursor: v.union(v.string(), v.null()),
  });

/** `null` on success; otherwise a stable, safe refusal code. */
export const refusal = v.object({ code: v.string() });
export const mutationResult = v.union(v.null(), refusal);

/** What one event says, after transport checked its signature and its shape. */
export const lineEvent = v.object({
  eventId: v.string(),
  timestamp: v.number(),
  kind: chatKind,
  /** The group or the person the chat is with. */
  lineId: v.string(),
  type: v.union(
    v.literal("join"),
    v.literal("leave"),
    v.literal("follow"),
    v.literal("unfollow"),
    v.literal("message"),
    v.literal("edit"),
    v.literal("unsend"),
    v.literal("tap"),
  ),
  /** Missing when LINE does not say who in the group. */
  senderId: v.optional(v.string()),
  messageId: v.optional(v.string()),
  /** Of the code behind a button that somebody pressed. */
  codeHash: v.optional(v.string()),
  /** Good for one free answer, for a minute. */
  replyToken: v.optional(v.string()),
  message: v.optional(
    v.object({
      kind: messageKind,
      text: v.optional(v.string()),
      place: v.optional(place),
      file: v.optional(
        v.object({
          name: v.optional(v.string()),
          size: v.optional(v.number()),
          /** `false`: it is on somebody's server, and not fetched. */
          atLine: v.boolean(),
        }),
      ),
    }),
  ),
});

/** How one push ended (`transportProvider.ts`). */
export const triedPush = v.union(
  v.object({
    state: v.literal("accepted"),
    acceptedRequestId: v.optional(v.string()),
  }),
  v.object({
    state: v.literal("failed"),
    unauthorized: v.optional(v.literal(true)),
  }),
  v.object({
    state: v.literal("rate_limited"),
    monthlyLimit: v.optional(v.literal(true)),
  }),
  /** `blocked`: the last check said no, so nothing was sent. */
  v.object({ state: v.union(v.literal("unknown"), v.literal("blocked")) }),
);
