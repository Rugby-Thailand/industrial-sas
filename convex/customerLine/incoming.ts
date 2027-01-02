/**
 * Files customers send. LINE only promises them for a while, so they are
 * fetched at once and put into our own storage. Here is who fetches one and
 * what became of it; the bytes go through `incomingFetch.ts`.
 *
 * The key is on the row before the first byte is written. So whoever deletes
 * the message deletes the file too, also while it is on its way.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { chatFilePrefix, r2Configured } from "../lib/ticketPhotoStorage";
import { dropObject } from "./chatRows";
import type { Message } from "./policy";

const SECOND = 1_000;
export const FETCH = Object.freeze({
  tries: 3,
  /** Before the second and the third try. */
  retryMs: [30 * SECOND, 5 * 60 * SECOND],
  /** While LINE is preparing a large video: how often, and how far apart. */
  waits: 40,
  waitMs: 15 * SECOND,
  /** An action has ten minutes, so after this nobody is at it any more. */
  leaseMs: 10 * 60 * SECOND + 30 * SECOND,
});

type File = NonNullable<Message["files"]>[number];
const message = { messageId: v.id("customerLineMessages") };

const loading = (row: Message | null): File | null => {
  const file = row?.files?.[0];
  return row?.deletedAt === undefined && file?.state === "LOADING"
    ? file
    : null;
};

const put = (ctx: MutationCtx, row: Message, file: File) =>
  ctx.db.patch("customerLineMessages", row._id, { files: [file] });

/** Later again, or never: then it can only be opened in LINE. */
async function notNow(
  ctx: MutationCtx,
  row: Message,
  file: File,
  how: "failed" | "waiting",
) {
  const { busyUntil: _free, ...rest } = file;
  const tries = file.tries ?? 0;
  const waits = (file.waits ?? 0) + (how === "waiting" ? 1 : 0);
  const over = how === "waiting" ? waits > FETCH.waits : tries >= FETCH.tries;
  if (over) {
    if (file.key !== undefined) await dropObject(ctx, file.key);
    const { key: _key, tries: _tries, waits: _waits, ...known } = rest;
    await put(ctx, row, { ...known, state: "GONE" });
    return;
  }
  // LINE was there and is not ready: that is no failed try.
  await put(ctx, row, {
    ...rest,
    waits,
    tries: how === "waiting" ? tries - 1 : tries,
  });
  await ctx.scheduler.runAfter(
    how === "waiting" ? FETCH.waitMs : FETCH.retryMs[tries - 1]!,
    internal.customerLine.incomingFetch.run,
    { messageId: row._id },
  );
}

/** Takes the file for one try. Null: it is there, gone, or somebody has it. */
export const claim = internalMutation({
  args: message,
  returns: v.union(
    v.null(),
    v.object({
      lineMessageId: v.string(),
      tokenCiphertext: v.string(),
      key: v.string(),
    }),
  ),
  handler: async (ctx, { messageId }) => {
    const row = await ctx.db.get("customerLineMessages", messageId);
    const file = loading(row);
    const now = Date.now();
    if (row === null || file === null || (file.busyUntil ?? 0) > now)
      return null;
    // The third try never came back.
    if ((file.tries ?? 0) >= FETCH.tries) {
      await notNow(ctx, row, file, "failed");
      return null;
    }
    const tried = { ...file, tries: (file.tries ?? 0) + 1 };
    const connection = await ctx.db.get(
      "customerLineConnections",
      row.connectionId,
    );
    if (
      connection?.sealedSender === undefined ||
      row.lineMessageId === undefined ||
      !r2Configured()
    ) {
      await notNow(ctx, row, tried, "failed");
      return null;
    }
    const key =
      file.key ?? `${chatFilePrefix(row.orgId)}${crypto.randomUUID()}`;
    await put(ctx, row, { ...tried, key, busyUntil: now + FETCH.leaseMs });
    // Again on its own, in case this one stops without a word.
    await ctx.scheduler.runAfter(
      FETCH.leaseMs,
      internal.customerLine.incomingFetch.run,
      { messageId },
    );
    return {
      lineMessageId: row.lineMessageId,
      tokenCiphertext: connection.sealedSender,
      key,
    };
  },
});

/** Asked between LINE and our storage: the customer may have deleted it. */
export const isWanted = internalQuery({
  args: message,
  returns: v.boolean(),
  handler: async (ctx, { messageId }) =>
    loading(await ctx.db.get("customerLineMessages", messageId)) !== null,
});

export const finish = internalMutation({
  args: {
    ...message,
    key: v.string(),
    result: v.union(
      v.object({
        state: v.literal("saved"),
        type: v.string(),
        size: v.number(),
      }),
      v.object({
        state: v.union(
          v.literal("waiting"),
          v.literal("too_large"),
          v.literal("gone"),
          v.literal("failed"),
        ),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, key, result }) => {
    const row = await ctx.db.get("customerLineMessages", messageId);
    const file = loading(row);
    if (row === null || file?.key !== key) {
      // Deleted while it was on its way. Nothing of it may stay.
      const kept = row?.files?.some((one) => one.key === key);
      if (result.state === "saved" && !kept) await dropObject(ctx, key);
      return null;
    }
    const { name } = file;
    const named = name === undefined ? {} : { name };
    switch (result.state) {
      case "saved":
        await put(ctx, row, {
          ...named,
          state: "READY",
          key,
          type: result.type,
          size: result.size,
        });
        return null;
      case "too_large":
      case "gone":
        // An earlier try may have written it.
        await dropObject(ctx, key);
        await put(ctx, row, {
          ...named,
          ...(file.size === undefined ? {} : { size: file.size }),
          state: result.state === "gone" ? "GONE" : "TOO_LARGE",
        });
        return null;
      default:
        await notNow(ctx, row, file, result.state);
        return null;
    }
  },
});

/** Once more for a file that was being written when its message went. */
export const dropLate = internalMutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, { key }) => {
    await dropObject(ctx, key);
    return null;
  },
});
