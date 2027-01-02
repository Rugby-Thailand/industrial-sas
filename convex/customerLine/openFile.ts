/**
 * One file of an answer, opened by its code: by LINE, which shows the photo in
 * the chat, and by the customer, who taps the link to a PDF. Nobody of them
 * has a login. The code is the only way in, it opens that one file as long as
 * its message exists, and whatever is wrong, the answer is the same.
 *
 * The address of the stored file holds the ID of the business, so the bytes
 * come through here.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import { httpAction, internalQuery } from "../_generated/server";
import { sha256Hex } from "../lib/idempotency";
import {
  chatFilePrefix,
  contentDisposition,
  signTicketPhotoView,
} from "../lib/ticketPhotoStorage";
import {
  FILE_PATH,
  isFileCode,
  PDF_TYPE,
  PHOTO_TYPES,
} from "../model/customerLine/chats";

export const find = internalQuery({
  args: { codeHash: v.string() },
  returns: v.union(
    v.null(),
    v.object({ key: v.string(), name: v.optional(v.string()) }),
  ),
  handler: async (ctx, { codeHash }) => {
    const route = await ctx.db
      .query("customerLineFileRoutes")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .unique();
    if (route === null) return null;
    const [organization, message] = await Promise.all([
      ctx.db.get("organizations", route.ownerOrganizationId),
      ctx.db.get("customerLineMessages", route.messageId),
    ]);
    if (
      organization?.status !== "ACTIVE" ||
      message?.orgId !== organization._id ||
      message.from === "CUSTOMER"
    )
      return null;
    const file = message.files?.[route.place];
    const key = route.preview ? file?.previewKey : file?.key;
    if (
      file?.state !== "READY" ||
      !key?.startsWith(chatFilePrefix(organization._id))
    )
      return null;
    return { key, ...(file.name === undefined ? {} : { name: file.name }) };
  },
});

const NOT_FOUND = () =>
  new Response(null, { status: 404, headers: { "X-Robots-Tag": "noindex" } });
const TYPES = new Set([...PHOTO_TYPES, PDF_TYPE]);

export const open = httpAction(async (ctx, request) => {
  const code = new URL(request.url).pathname.slice(FILE_PATH.length);
  if (!isFileCode(code)) return NOT_FOUND();
  const found = await ctx.runQuery(internal.customerLine.openFile.find, {
    codeHash: await sha256Hex(code),
  });
  if (found === null) return NOT_FOUND();
  const stored = await signTicketPhotoView(found.key)
    .then(({ url }) => fetch(url))
    .catch(() => null);
  const type = stored?.headers.get("content-type") ?? "";
  if (!stored?.ok || !TYPES.has(type)) return NOT_FOUND();
  return new Response(stored.body, {
    headers: {
      "Content-Type": type,
      // Each phone in the group asks for itself, and a file never changes.
      "Cache-Control": "private, max-age=86400",
      "Content-Disposition": contentDisposition("inline", found.name ?? "file"),
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
});
