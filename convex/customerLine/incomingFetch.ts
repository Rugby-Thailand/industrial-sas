"use node";

/**
 * The bytes of a file, from LINE into our storage. In Node, as a file has up
 * to 50 MB and the other runtime 64 MB for everything. Storage wants to know
 * the size before the first byte, so the file is held whole.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { signTicketPhotoUpload } from "../lib/ticketPhotoStorage";
import { openToken } from "./transportCrypto";
import { getLineContent } from "./transportProvider";

/** With the time LINE may take, still inside the ten minutes of an action. */
const STORE_MS = 4 * 60_000;

async function store(
  key: string,
  type: string,
  bytes: Uint8Array<ArrayBuffer>,
) {
  try {
    const stored = await fetch(
      await signTicketPhotoUpload(key, type, bytes.byteLength),
      {
        method: "PUT",
        headers: { "Content-Type": type },
        body: bytes,
        signal: AbortSignal.timeout(STORE_MS),
      },
    );
    return stored.ok;
  } catch {
    return false;
  }
}

export const run = internalAction({
  args: { messageId: v.id("customerLineMessages") },
  returns: v.null(),
  handler: async (ctx, { messageId }): Promise<null> => {
    const work = await ctx.runMutation(internal.customerLine.incoming.claim, {
      messageId,
    });
    if (work === null) return null;
    const { key } = work;
    const finish = (
      result:
        | { state: "saved"; type: string; size: number }
        | { state: "waiting" | "too_large" | "gone" | "failed" },
    ) =>
      ctx.runMutation(internal.customerLine.incoming.finish, {
        messageId,
        key,
        result,
      });

    const token = await openToken(work.tokenCiphertext);
    const content =
      token === null
        ? { state: "failed" as const }
        : await getLineContent(token, work.lineMessageId);
    if (content.state !== "ready") return await finish(content);
    const { bytes, type } = content;
    if (
      !(await ctx.runQuery(internal.customerLine.incoming.isWanted, {
        messageId,
      }))
    )
      return null;
    return await finish(
      (await store(key, type, bytes))
        ? { state: "saved", type, size: bytes.byteLength }
        : { state: "failed" },
    );
  },
});
