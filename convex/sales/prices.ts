/** Step 3, the Price setter: prices, discounts, conditions and versions. */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { readableProducts } from "../customers";
import { mutationWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { ok, type Result } from "../model/result";
import { WHOLE_BPS } from "../model/sales/money";
import {
  QUOTATION_LIMITS as LIMITS,
  replacesCost,
} from "../model/sales/quotations";
import {
  defined,
  refuse,
  todayOf,
  wholeNumber,
  words,
  type Refusal,
} from "./common";
import {
  checkCost,
  checkLine,
  draftOf,
  readContent,
  readCostNote,
  readSettings,
  sameQuantities,
  workOut,
  writeContent,
  writeCostNote,
  type Line,
  type LineCost,
  type LineDraft,
} from "./content";
import { askApprover, judgeLowPrice, limitFor, priceKeyOf } from "./lowPrice";
import {
  changeQuotation,
  onQuotation,
  outcome,
  quotationArgs,
  type Version,
} from "./shared";
import {
  costFields,
  lineDiscount,
  lineFields,
  quantityFields,
  termsFields,
  wholeDiscount,
} from "./validators";

const firstLine = (text: string) => text.split("\n")[0]!.slice(0, LIMITS.short);

function checkDiscount(
  discount: Line["discount"],
  field: string,
): Result<null, Refusal> {
  if (discount === undefined) return ok(null);
  const most =
    discount.kind === "PERCENT" ? WHOLE_BPS : Number.MAX_SAFE_INTEGER;
  return wholeNumber(discount.value, 0, most)
    ? ok(null)
    : refuse("FIELD_INVALID", field);
}

function checkTerms(terms: Version["terms"]): Result<null, Refusal> {
  for (const name of ["paymentDays", "earlyDays"] as const)
    if (!wholeNumber(terms[name] ?? 0, 0, LIMITS.paymentDays))
      return refuse("FIELD_INVALID", `terms.${name}`);
  for (const name of ["depositBps", "earlyBps", "toleranceBps"] as const)
    if (!wholeNumber(terms[name] ?? 0, 0, WHOLE_BPS))
      return refuse("FIELD_INVALID", `terms.${name}`);
  for (const name of ["validUntil", "deliveryOn"] as const)
    if (terms[name] !== undefined && !isIsoDate(terms[name]))
      return refuse("FIELD_INVALID", `terms.${name}`);
  return ok(null);
}

/** What a finished paper needs. */
function checkReady(
  drafts: readonly LineDraft[],
  terms: Version["terms"],
  today: string,
): Result<null, Refusal> {
  if (drafts.length === 0) return refuse("LINE_MISSING", "lines");
  for (const [index, { quantities }] of drafts.entries()) {
    // The paper prints a price for every quantity.
    const missing = quantities.findIndex(
      ({ eachSatang }) => eachSatang === undefined,
    );
    if (missing !== -1)
      return refuse("PRICE_MISSING", `lines.${index}.quantities.${missing}`);
  }
  if (terms.validUntil === undefined || terms.validUntil < today)
    return refuse("VALID_UNTIL_NEEDED", "terms.validUntil");
  return ok(null);
}

/**
 * Save the whole price, and with `ready` finish it. Under the limit, `reason`
 * asks a Price approver first, for exactly these prices and costs. A line that
 * is not in `lines` goes. Only somebody who may set a cost changes the cost of
 * a line the Cost maker wrote, and with it that line's quantities. Who may not
 * can take it away, and needs a yes to put another in its place.
 */
export const save = mutationWithOrg({
  permissionCode: CODE.quotations.setPrice,
  target: onQuotation,
  args: {
    ...quotationArgs,
    lines: v.array(
      v.object({
        /** Missing for a new line. */
        lineId: v.optional(v.id("salesQuotationLines")),
        ...lineFields,
        quantities: v.array(
          v.object({ ...quantityFields, eachSatang: v.optional(v.number()) }),
        ),
        chosen: v.number(),
        discount: v.optional(lineDiscount),
        /** For the Price setter's own lines: left out keeps, `null` clears. */
        cost: v.optional(v.union(v.null(), v.object(costFields))),
      }),
    ),
    discount: v.optional(wholeDiscount),
    terms: v.object(termsFields),
    note: v.optional(v.string()),
    ready: v.boolean(),
    /** Why the price is this low, for the Price approver. */
    reason: v.optional(v.string()),
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      {
        action: "savePrice",
        args,
        fields: ["lines", "prices", "discount", "terms", "note"],
      },
      async (change) => {
        const { quotation, version, rights, now, actor, log } = change;
        const note = words(args.note, LIMITS.text);
        if (note === null) return refuse("FIELD_INVALID", "note");
        const discount = checkDiscount(args.discount, "discount");
        if (!discount.ok) return discount;
        const terms = checkTerms(args.terms);
        if (!terms.ok) return terms;
        if (args.lines.length > LIMITS.lines)
          return refuse("TOO_MANY_LINES", "lines");

        const [before, settings] = await Promise.all([
          readContent(ctx, version._id),
          readSettings(ctx),
        ]);
        const old = new Map(before.lines.map((line) => [line._id, line]));
        const readProduct = readableProducts(ctx);
        const drafts: LineDraft[] = [];
        const reworded: string[] = [];
        for (const [index, input] of args.lines.entries()) {
          const at = `lines.${index}`;
          const { lineId, quantities, chosen } = input;
          const line = lineId === undefined ? undefined : old.get(lineId);
          // Gone, or named twice.
          if (lineId !== undefined && !line) return refuse("NOT_FOUND", at);
          if (line) old.delete(line._id);
          const mayCost = line?.addedBy !== "COST" || rights.has("COST");
          if (line && !mayCost) {
            if (input.kind !== line.kind)
              return refuse("COST_MAKER_NEEDED", `${at}.kind`);
            const nextProductId =
              input.kind === "PRODUCT" ? input.productId : undefined;
            if (nextProductId !== line.productId)
              return refuse("COST_MAKER_NEEDED", `${at}.productId`);
          }
          const text = await checkLine(readProduct, quotation, input, line, at);
          if (!text.ok) return text;
          if (line && !mayCost) {
            if (text.value.unit !== line.unit)
              return refuse("COST_MAKER_NEEDED", `${at}.unit`);
            if (text.value.text !== line.text)
              reworded.push(
                `${firstLine(line.text)} → ${firstLine(text.value.text)}`,
              );
          }
          for (const [place, { eachSatang }] of quantities.entries())
            if (
              eachSatang !== undefined &&
              !wholeNumber(eachSatang, 0, LIMITS.eachSatang)
            )
              return refuse("FIELD_INVALID", `${at}.quantities.${place}`);
          if (!wholeNumber(chosen, 0, quantities.length - 1))
            return refuse("FIELD_INVALID", `${at}.chosen`);
          const off = checkDiscount(input.discount, `${at}.discount`);
          if (!off.ok) return off;

          const saved = line && before.costs.get(line._id);
          let cost: LineCost | null = saved
            ? { eachE4: saved.eachE4, extras: saved.extras }
            : null;
          if (input.cost !== undefined) {
            if (!mayCost) return refuse("COST_MAKER_NEEDED", `${at}.cost`);
            const typed =
              input.cost === null
                ? ok(null)
                : checkCost(input.cost, quantities.length, `${at}.cost`);
            if (!typed.ok) return typed;
            cost = typed.value;
          } else if (
            cost !== null &&
            line &&
            !sameQuantities(line.quantities, quantities)
          )
            // The cost of another quantity is not known.
            return refuse("COST_MAKER_NEEDED", `${at}.quantities`);
          drafts.push({
            lineId,
            kind: input.kind,
            productId: input.productId,
            ...text.value,
            quantities,
            chosen,
            discount: input.discount,
            addedBy: line?.addedBy ?? "PRICE",
            cost,
          });
        }
        const sums = workOut(drafts, {
          discount: args.discount,
          terms: args.terms,
          limitBps: await limitFor(ctx, settings, [actor], now),
        });
        if (!sums.ok) return sums;
        // What is left was not in `lines`.
        const taken = rights.has("COST")
          ? []
          : [...old.values()].filter(({ addedBy }) => addedBy === "COST");
        const costLineTaken =
          taken.length > 0 ? (true as const) : version.costLineTaken;

        let allowed;
        let asked;
        let own = false;
        if (args.ready) {
          const whole = checkReady(drafts, args.terms, todayOf(ctx, now));
          if (!whole.ok) return whole;
          const replaced = replacesCost(costLineTaken, drafts);
          const priceKey = await priceKeyOf(drafts, args.discount, {
            earlyBps: args.terms.earlyBps,
            replaced,
          });
          const verdict = await judgeLowPrice(ctx, {
            versionId: version._id,
            profit: sums.value.profit,
            replaced,
            priceKey,
            rights,
            now,
          });
          if (verdict.kind === "NEEDS_YES") {
            const reason = words(args.reason, LIMITS.text);
            if (reason === null) return refuse("FIELD_INVALID", "reason");
            if (reason === undefined) return refuse("LOW_PRICE_NEEDS_YES");
            asked = { priceKey, reason };
          } else if (verdict.kind !== "NOT_LOW") {
            allowed = verdict.allowed;
            own = verdict.kind === "ONLY_APPROVER";
          }
        }
        const ready = args.ready && !asked;
        await ctx.tenantDb.patch("salesQuotationVersions", version._id, {
          money: await writeContent(ctx, {
            quotationId: quotation._id,
            version,
            before,
            drafts,
            sums: sums.value,
            allowed,
            change,
          }),
          discount: args.discount,
          terms: args.terms,
          note,
          costLineTaken,
          ...(ready ? { readyAt: now, readyBy: actor } : {}),
        });
        if (taken.length > 0)
          await log(quotation, "COST_LINE_TAKEN", {
            text: taken.map(({ text }) => firstLine(text)).join("\n"),
          });
        if (reworded.length > 0)
          await log(quotation, "COST_LINE_REWORDED", {
            text: reworded.join("\n"),
          });
        if (asked) {
          await askApprover(ctx, change, asked);
          return ok({ priceUserId: actor, status: "TO_APPROVE" as const });
        }
        // An earlier yes is in the history already.
        if (own) await log(quotation, "LOW_PRICE_ALLOWED");
        if (ready) await log(quotation, "PRICE_READY");
        return ok({
          priceUserId: actor,
          ...(ready ? { status: "READY" as const } : {}),
        });
      },
    ),
});

/** Work on it without waiting for a cost. Its lines then have no profit. */
export const startWithoutCost = mutationWithOrg({
  permissionCode: CODE.quotations.setPrice,
  target: onQuotation,
  args: quotationArgs,
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "priceWithoutCost", args },
      async ({ quotation, actor, log }) => {
        await log(quotation, "PRICED_WITHOUT_COST");
        return ok({
          status: "PRICING" as const,
          question: undefined,
          priceUserId: actor,
        });
      },
    ),
});

/** Back to the Cost maker, with what the Price setter wants to know. */
export const askCostMaker = mutationWithOrg({
  permissionCode: CODE.quotations.setPrice,
  target: onQuotation,
  args: { ...quotationArgs, question: v.string() },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "askCostMaker", args, fields: ["question"] },
      async ({ quotation, now, actor, log }) => {
        const text = words(args.question, LIMITS.text);
        if (!text) return refuse("FIELD_INVALID", "question");
        await log(quotation, "COST_MAKER_ASKED", { text });
        return ok({
          status: "COSTING" as const,
          costAsked: true,
          question: { from: "PRICE" as const, text, byUserId: actor, at: now },
          priceUserId: actor,
        });
      },
    ),
});

/** Change a finished price that was not sent yet, or do not ask after all. */
export const takeBack = mutationWithOrg({
  permissionCode: CODE.quotations.setPrice,
  target: onQuotation,
  args: quotationArgs,
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "takePriceBack", args },
      async ({ quotation, version, actor, log }) => {
        await ctx.tenantDb.patch("salesQuotationVersions", version._id, {
          readyAt: undefined,
          readyBy: undefined,
        });
        await log(
          quotation,
          quotation.status === "TO_APPROVE"
            ? "LOW_PRICE_NOT_ASKED"
            : "PRICE_TAKEN_BACK",
        );
        return ok({ status: "PRICING" as const, priceUserId: actor });
      },
    ),
});

/**
 * A sent version never changes: copy it to the next one and work on that. The
 * customer's answer stays with the quotation until the new version is sent.
 */
export const newVersion = mutationWithOrg({
  permissionCode: CODE.quotations.setPrice,
  target: onQuotation,
  args: quotationArgs,
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "newVersion", args, fields: ["versionNo"] },
      async (change) => {
        const { quotation, version, now, actor, log } = change;
        const [content, costNote, settings] = await Promise.all([
          readContent(ctx, version._id),
          readCostNote(ctx, version._id),
          readSettings(ctx),
        ]);
        const drafts = content.lines.map((line) => ({
          ...draftOf(line, content.costs.get(line._id)),
          lineId: undefined,
        }));
        const sums = workOut(drafts, {
          discount: version.discount,
          terms: version.terms,
          limitBps: await limitFor(ctx, settings, [actor], now),
        });
        if (!sums.ok) return sums;
        const versionNo = version.no + 1;
        const versionId = (await ctx.tenantDb.insert(
          "salesQuotationVersions",
          defined({
            quotationId: quotation._id,
            no: versionNo,
            discount: version.discount,
            terms: version.terms,
            note: version.note,
            money: version.money,
            costLineTaken: version.costLineTaken,
            createdAt: now,
          }),
        )) as Id<"salesQuotationVersions">;
        await writeContent(ctx, {
          quotationId: quotation._id,
          version: { _id: versionId },
          before: { lines: [], costs: new Map() },
          drafts,
          sums: sums.value,
          change,
        });
        await writeCostNote(ctx, quotation._id, { _id: versionId }, costNote);
        await log({ _id: quotation._id, versionNo }, "NEW_VERSION");
        return ok({
          status: "PRICING" as const,
          versionId,
          versionNo,
          priceUserId: actor,
        });
      },
    ),
});
