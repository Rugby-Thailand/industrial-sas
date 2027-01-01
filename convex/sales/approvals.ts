/** Step 4, the Price approver: yes or no to a price under the limit. */
import { v } from "convex/values";

import { mutationWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ok } from "../model/result";
import { QUOTATION_LIMITS as LIMITS } from "../model/sales/quotations";
import { defined, refuse, words } from "./common";
import { allowProfit } from "./content";
import { isOnlyApprover, newestAsk } from "./lowPrice";
import { changeQuotation, onQuotation, outcome, quotationArgs } from "./shared";

/**
 * A yes finishes the price as it is. A no gives it back to the Price setter
 * and says why. Whoever comes second, or looks at an old page, is refused by
 * `expectedRevision`: a price never changes while it waits here.
 */
export const answer = mutationWithOrg({
  permissionCode: CODE.quotations.approvePrice,
  target: onQuotation,
  args: {
    ...quotationArgs,
    yes: v.boolean(),
    /** For the Price setter. A no needs them. */
    words: v.optional(v.string()),
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "answerLowPrice", args, fields: ["lowPrice"] },
      async ({ quotation, version, now, actor, log }) => {
        const said = words(args.words, LIMITS.text);
        if (said === null || (!args.yes && said === undefined))
          return refuse("FIELD_INVALID", "words");
        const ask = await newestAsk(ctx, version._id);
        if (!ask || ask.answer) throw new Error("Nobody asked for this yes");
        if (ask.byUserId === actor && !(await isOnlyApprover(ctx, now)))
          return refuse("OWN_LOW_PRICE");

        const by = { byUserId: actor, at: now };
        await ctx.tenantDb.patch("salesLowPriceAsks", ask._id, {
          answer: defined({ yes: args.yes, words: said, ...by }),
        });
        await log(
          quotation,
          args.yes ? "LOW_PRICE_ALLOWED" : "LOW_PRICE_REFUSED",
          { text: said },
        );
        // Customer contact and the Cost maker read these two, and an approver
        // in them would say that the price was low.
        const shown = { shownByUserId: ask.byUserId };
        if (!args.yes) return ok({ status: "PRICING" as const, ...shown });
        await allowProfit(ctx, version._id, by);
        await ctx.tenantDb.patch("salesQuotationVersions", version._id, {
          readyAt: now,
          readyBy: ask.byUserId,
        });
        await log(quotation, "PRICE_READY", { of: ask.byUserId });
        return ok({ status: "READY" as const, ...shown });
      },
    ),
});
