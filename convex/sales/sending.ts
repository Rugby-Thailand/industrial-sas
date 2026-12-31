/** Steps 5 and 6, Customer contact: send it, and write down the answer. */
import { v } from "convex/values";

import { mutationWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ok } from "../model/result";
import { checkAnswer, takeAnswer } from "./answers";
import { readLinks } from "./fileRows";
import { buildPaper } from "./paper";
import {
  changeQuotation,
  onQuotation,
  outcome,
  quotationArgs,
  refuse,
  todayOf,
} from "./shared";
import { answerFields, sentWay } from "./validators";

/**
 * Mark the finished version as sent. The first time keeps the paper as it is
 * now, for good; the same version by another way only adds the way.
 */
export const send = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: { ...quotationArgs, way: sentWay },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "send", args, fields: ["sentWays"] },
      async ({ quotation, version, now, actor, log }) => {
        if (version.sentAt !== undefined) {
          if (quotation.sentWays.includes(args.way)) return ok({});
          await log(quotation, "SENT", { way: args.way });
          return ok({ sentWays: [...quotation.sentWays, args.way] });
        }
        const today = todayOf(ctx, now);
        if ((version.terms.validUntil ?? "") < today)
          return refuse("VALID_UNTIL_NEEDED", "terms.validUntil");
        const [paper, sentBy, links] = await Promise.all([
          buildPaper(ctx, quotation),
          ctx.members.displayName(actor),
          readLinks(ctx, quotation._id),
        ]);
        await ctx.tenantDb.patch("salesQuotationVersions", version._id, {
          sentAt: now,
          paper: { ...paper, date: today, ...(sentBy ? { sentBy } : {}) },
        });
        const went = new Set(paper.files.map(({ documentId }) => documentId));
        for (const link of links)
          if (went.has(link.documentId) && !link.sent)
            await ctx.tenantDb.patch("salesQuotationFiles", link._id, {
              sent: true,
            });
        await log(quotation, "SENT", { way: args.way });
        return ok({
          status: "SENT" as const,
          sentWays: [args.way],
          answer: undefined,
          contactUserId: actor,
        });
      },
    ),
});

/** What the customer said, written down by hand. */
export const answer = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: {
    ...quotationArgs,
    /** The version they answered, so an old page cannot accept a new price. */
    versionNo: v.number(),
    ...answerFields,
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "answer", args, fields: ["answer"] },
      async ({ quotation, version, now, actor, log }) => {
        if (args.versionNo !== quotation.versionNo)
          return refuse("VERSION_CONFLICT", "versionNo");
        const said = await checkAnswer(ctx, version, args);
        if (!said.ok) return said;
        return ok({
          ...(await takeAnswer(quotation, said.value, log, {
            byUserId: actor,
            at: now,
          })),
          contactUserId: actor,
        });
      },
    ),
});
