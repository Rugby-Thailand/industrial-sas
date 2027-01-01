/** Step 2, the Cost maker: the lines of the paper and what each one costs. */
import { v } from "convex/values";

import { readableProducts } from "../customers";
import { mutationWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ok } from "../model/result";
import { discountFits } from "../model/sales/orders";
import { QUOTATION_LIMITS as LIMITS } from "../model/sales/quotations";
import { defined, refuse, words } from "./common";
import {
  anyCost,
  checkCost,
  checkLine,
  draftOf,
  readContent,
  readSettings,
  sameCost,
  sameQuantity,
  workOut,
  writeContent,
  writeCostNote,
  type LineDraft,
} from "./content";
import { limitFor } from "./lowPrice";
import { changeQuotation, onQuotation, outcome, quotationArgs } from "./shared";
import { costFields, lineFields, quantityFields } from "./validators";

/**
 * Save the whole cost. A line of the Cost maker that is not in `lines` goes;
 * a line the Price setter added stays when it is left out. A price stays with
 * its quantity: a new quantity has none until the Price setter gives it one.
 * No answer, and no refusal, says what a price is. A `note` that is left out
 * goes too.
 */
export const save = mutationWithOrg({
  permissionCode: CODE.quotations.workOutCost,
  target: onQuotation,
  args: {
    ...quotationArgs,
    lines: v.array(
      v.object({
        /** Missing for a new line. */
        lineId: v.optional(v.id("salesQuotationLines")),
        ...lineFields,
        quantities: v.array(v.object(quantityFields)),
        ...costFields,
      }),
    ),
    /** For the Price setter and the Price approver; it may name a cost. */
    note: v.optional(v.string()),
    /** The cost is ready: the Price setter has it now. */
    finish: v.boolean(),
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "saveCost", args, fields: ["lines", "costs", "costNote"] },
      async (change) => {
        const { quotation, version, now, actor, log } = change;
        const note = words(args.note, LIMITS.text);
        if (note === null) return refuse("FIELD_INVALID", "note");
        const [before, settings] = await Promise.all([
          readContent(ctx, version._id),
          readSettings(ctx),
        ]);
        const old = new Map(before.lines.map((line) => [line._id, line]));
        const readProduct = readableProducts(ctx);
        const drafts: LineDraft[] = [];
        for (const [index, input] of args.lines.entries()) {
          const at = `lines.${index}`;
          const { lineId } = input;
          const line = lineId === undefined ? undefined : old.get(lineId);
          // Gone, or named twice.
          if (lineId !== undefined && !line) return refuse("NOT_FOUND", at);
          if (line) old.delete(line._id);
          const text = await checkLine(readProduct, quotation, input, line, at);
          if (!text.ok) return text;
          const cost = checkCost(input, input.quantities.length, at);
          if (!cost.ok) return cost;
          const counted = line?.quantities[line.chosen];
          const chosen = counted
            ? input.quantities.findIndex((quantity) =>
                sameQuantity(quantity, counted),
              )
            : 0;
          drafts.push({
            lineId,
            kind: input.kind,
            ...text.value,
            quantities: input.quantities.map((quantity) => {
              const eachSatang = line?.quantities.find((other) =>
                sameQuantity(other, quantity),
              )?.eachSatang;
              return defined({ ...quantity, eachSatang });
            }),
            chosen: Math.max(0, chosen),
            // An amount off was given for the number that is gone.
            discount: discountFits(line?.discount, chosen >= 0)
              ? line?.discount
              : undefined,
            // Once the Cost maker says what it costs, it is theirs: the Price
            // setter who added it does not change that any more.
            addedBy:
              line &&
              (cost.value === null ||
                sameCost(before.costs.get(line._id), cost.value))
                ? line.addedBy
                : "COST",
            cost: cost.value,
          });
        }
        for (const line of old.values())
          if (line.addedBy === "PRICE")
            drafts.push(draftOf(line, before.costs.get(line._id)));
        if (drafts.length > LIMITS.lines)
          return refuse("TOO_MANY_LINES", "lines");
        if (args.finish && !anyCost(drafts))
          return refuse("COST_MISSING", "lines");
        const sums = workOut(drafts, {
          discount: version.discount,
          terms: version.terms,
          limitBps: await limitFor(ctx, settings, [actor], now),
        });
        if (!sums.ok) return sums;
        await ctx.tenantDb.patch("salesQuotationVersions", version._id, {
          money: await writeContent(ctx, {
            quotationId: quotation._id,
            version,
            before,
            drafts,
            sums: sums.value,
            change,
          }),
          // These are the lines and the costs as the Cost maker wants them.
          costLineTaken: undefined,
        });
        await writeCostNote(
          ctx,
          quotation._id,
          version,
          note === undefined ? null : { text: note, byUserId: actor, at: now },
        );
        const finished = args.finish && quotation.status === "COSTING";
        if (finished) await log(quotation, "COST_DONE");
        return ok({
          costUserId: actor,
          ...(finished
            ? { status: "PRICING" as const, question: undefined }
            : {}),
        });
      },
    ),
});

/** Something is missing: back to Customer contact, with the question. */
export const askContact = mutationWithOrg({
  permissionCode: CODE.quotations.workOutCost,
  target: onQuotation,
  args: { ...quotationArgs, question: v.string() },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "askContact", args, fields: ["question"] },
      async ({ quotation, now, actor, log }) => {
        const text = words(args.question, LIMITS.text);
        if (!text) return refuse("FIELD_INVALID", "question");
        await log(quotation, "CONTACT_ASKED", { text });
        return ok({
          status: "QUESTION" as const,
          question: { from: "COST" as const, text, byUserId: actor, at: now },
          costUserId: actor,
        });
      },
    ),
});

/** The cost was not right after all. Possible until the price is ready. */
export const takeBack = mutationWithOrg({
  permissionCode: CODE.quotations.workOutCost,
  target: onQuotation,
  args: quotationArgs,
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "takeCostBack", args },
      async ({ quotation, actor, log }) => {
        await log(quotation, "COST_TAKEN_BACK");
        // Nobody may have asked for one yet, and now it waits for a Cost maker.
        return ok({
          status: "COSTING" as const,
          costAsked: true,
          costUserId: actor,
        });
      },
    ),
});
