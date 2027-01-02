/**
 * What staff write in a chat, on its way to LINE: a text, photos and PDFs in
 * one push, so that it arrives whole and LINE counts it once. How a message
 * goes out once is in `messages.ts`.
 *
 * LINE and the customer open a file without a login. Each try gives every file
 * a code of its own that only this action and LINE know; what is kept is its
 * hash (`openFile.ts`).
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "../_generated/server";
import { sha256Hex } from "../lib/idempotency";
import { randomCode } from "../lib/randomCode";
import { CUSTOMER_LINE_PERMISSION } from "../lib/permissions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  CHAT_LIMITS,
  FILE_CODE_BYTES,
  FILE_PATH,
  PDF_TYPE,
} from "../model/customerLine/chats";
import {
  authorizeMessage,
  claimMessage,
  finishMessage,
  pushMessage,
  startSending,
  startWorker,
  type LineMessage,
} from "./messages";
import type { LineMessagePart } from "./transportProvider";
import { triedPush } from "./validators";

/** An answer is wanted as long as its chat can get it, which is asked too. */
const wanted = () => Promise.resolve(true);
/** A photo may need a second one, for its smaller copy. */
const CODES = 2 * CHAT_LIMITS.files;

/** The fields of an answer that starts now, or starts again. */
export const startAnswer = (
  ctx: TenantFunctionContext,
  earlier: LineMessage | null,
  now: number,
) =>
  startSending(earlier, {
    actorId: ctx.tenant.actor._id,
    permissionCode: CUSTOMER_LINE_PERMISSION.send,
    now,
    holdMs: 0,
  });

export const sendAnswer = (
  ctx: TenantFunctionContext,
  messageId: Id<"customerLineMessages">,
) => startWorker(ctx, internal.customerLine.answers.deliver, messageId, 0);

const work = {
  messageId: v.id("customerLineMessages"),
  leaseId: v.string(),
};

/**
 * Takes the answer for one try, and keeps the hashes of the codes its files
 * get. The codes of a try that failed stay good: LINE may have taken it.
 */
export const claim = internalMutation({
  args: { messageId: work.messageId, codeHashes: v.array(v.string()) },
  returns: v.union(
    v.null(),
    v.object({
      to: v.string(),
      tokenCiphertext: v.string(),
      retryKey: v.string(),
      leaseId: v.string(),
      text: v.optional(v.string()),
      /** Which code opens it, and its smaller copy. */
      files: v.array(
        v.object({
          type: v.string(),
          name: v.string(),
          code: v.number(),
          previewCode: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, { messageId, codeHashes }) => {
    const claimed = await claimMessage(
      ctx,
      messageId,
      wanted,
      internal.customerLine.answers.deliver,
    );
    if (!claimed?.send) return null;
    const { message, send } = claimed;
    let used = 0;
    const openWith = async (place: number, preview: boolean) => {
      const code = used++;
      await ctx.db.insert("customerLineFileRoutes", {
        codeHash: codeHashes[code]!,
        ownerOrganizationId: message.orgId,
        messageId,
        place,
        preview,
      });
      return code;
    };
    const files = [];
    for (const [place, file] of (message.files ?? []).entries()) {
      const code = await openWith(place, false);
      files.push({
        type: file.type!,
        name: file.name ?? "",
        code,
        previewCode:
          file.previewKey === undefined ? code : await openWith(place, true),
      });
    }
    return {
      ...send,
      files,
      ...(message.text === undefined ? {} : { text: message.text }),
    };
  },
});

export const authorize = internalQuery({
  args: work,
  returns: v.boolean(),
  handler: (ctx, args) => authorizeMessage(ctx, args, wanted),
});

export const finish = internalMutation({
  args: { ...work, tried: triedPush },
  returns: v.null(),
  handler: async (ctx, { tried, ...args }) => {
    await finishMessage(
      ctx,
      args,
      tried,
      wanted,
      internal.customerLine.answers.deliver,
    );
    return null;
  },
});

/** One try: take it, ask LINE once, write down how it ended. */
export const deliver = internalAction({
  args: { messageId: work.messageId },
  returns: v.null(),
  handler: async (ctx, { messageId }): Promise<null> => {
    const codes = Array.from({ length: CODES }, () =>
      randomCode(FILE_CODE_BYTES),
    );
    const claimed = await ctx.runMutation(internal.customerLine.answers.claim, {
      messageId,
      codeHashes: await Promise.all(codes.map(sha256Hex)),
    });
    if (claimed === null) return null;
    const { text, files, ...send } = claimed;
    const address = (code: number) =>
      `${process.env.CONVEX_SITE_URL ?? ""}${FILE_PATH}${codes[code]}`;
    const parts: LineMessagePart[] = [
      ...(text === undefined ? [] : [{ type: "text" as const, text }]),
      ...files.map(({ type, name, code, previewCode }) =>
        // LINE takes no PDF from an account, so it goes as a link.
        type === PDF_TYPE
          ? { type: "text" as const, text: `${name}\n${address(code)}` }
          : {
              type: "image" as const,
              originalContentUrl: address(code),
              previewImageUrl: address(previewCode),
            },
      ),
    ];
    const mine = { messageId, leaseId: send.leaseId };
    const tried = await pushMessage(send, parts, () =>
      ctx
        .runQuery(internal.customerLine.answers.authorize, mine)
        .catch(() => false),
    );
    await ctx.runMutation(internal.customerLine.answers.finish, {
      ...mine,
      tried,
    });
    return null;
  },
});
