/** Step 1, Customer contact: what the customer wants, and who works on it. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { readableProducts } from "../customers";
import { nextNumber } from "../lib/documentNumbers";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { ok, type Result } from "../model/result";
import {
  NEXT,
  QUOTATION_LIMITS as LIMITS,
  type QuotationStatus,
} from "../model/sales/quotations";
import {
  commandArgs,
  defined,
  refuse,
  todayOf,
  wholeNumber,
  words,
  type Refusal,
} from "./common";
import {
  draftOf,
  readContent,
  readCostNote,
  readLines,
  readSettings,
  workOut,
  writeContent,
  writeCostNote,
  type LineDraft,
} from "./content";
import { isCustomerFixed } from "./links";
import { limitFor } from "./lowPrice";
import {
  changeQuotation,
  loadQuotation,
  loadVersion,
  onQuotation,
  outcome,
  quotationArgs,
  runSalesCommand,
} from "./shared";
import { moneyFields, requestFields } from "./validators";

type Request = Doc<"salesQuotations">["request"];
const NUMBER = {
  docType: "QUOTATION",
  format: { prefix: "QT", period: "NONE", digits: 4 },
} as const;
const NO_MONEY = Object.fromEntries(
  Object.keys(moneyFields).map((name) => [name, 0]),
) as Doc<"salesQuotationVersions">["money"];
const FIRST_TERMS: Doc<"salesQuotationVersions">["terms"] = { paymentDays: 30 };
const request = v.object(requestFields);

function checkRequest(input: Request): Result<Request, Refusal> {
  const what = words(input.what, LIMITS.text);
  if (!what) return refuse("FIELD_INVALID", "request.what");
  const quantities = words(input.quantities, LIMITS.short);
  if (quantities === null) return refuse("FIELD_INVALID", "request.quantities");
  const conditions = words(input.conditions, LIMITS.text);
  if (conditions === null) return refuse("FIELD_INVALID", "request.conditions");
  const { hopedSatang, neededOn, cameBy } = input;
  if (
    hopedSatang !== undefined &&
    !wholeNumber(hopedSatang, 1, LIMITS.eachSatang)
  )
    return refuse("FIELD_INVALID", "request.hopedSatang");
  if (neededOn !== undefined && !isIsoDate(neededOn))
    return refuse("FIELD_INVALID", "request.neededOn");
  return ok(
    defined({ what, quantities, conditions, hopedSatang, neededOn, cameBy }),
  );
}

async function checkCustomer(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
): Promise<Result<null, Refusal>> {
  const customer = await ctx.tenantDb.get<Doc<"customers">>(
    "customers",
    customerId,
  );
  if (customer === null) return refuse("FIELD_INVALID", "customerId");
  return customer.status === "ACTIVE" ? ok(null) : refuse("CUSTOMER_ARCHIVED");
}

/** A new request, and with `askForCost` the Cost maker has it at once. */
export const create = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: { table: "salesQuotations" },
  args: {
    ...commandArgs,
    customerId: v.id("customers"),
    request,
    askForCost: v.optional(v.boolean()),
  },
  returns: outcome,
  handler: (ctx, args) =>
    runSalesCommand(
      ctx,
      {
        operation: "sales.quotation.create",
        args,
        fields: ["customerId", "request"],
      },
      async ({ now, actor, log }) => {
        const clean = checkRequest(args.request);
        if (!clean.ok) return clean;
        const customer = await checkCustomer(ctx, args.customerId);
        if (!customer.ok) return customer;
        const status: QuotationStatus = args.askForCost ? "COSTING" : "REQUEST";
        const number = await nextNumber(ctx.tenantDb, {
          ...NUMBER,
          date: todayOf(ctx, now),
        });
        const quotationId = (await ctx.tenantDb.insert("salesQuotations", {
          number,
          customerId: args.customerId,
          status,
          waitsFor: NEXT[status],
          waitsSince: now,
          open: true,
          revision: 1,
          versionNo: 1,
          request: clean.value,
          costAsked: status === "COSTING",
          contactUserId: actor,
          sentWays: [],
          createdAt: now,
          createdByUserId: actor,
          updatedAt: now,
          updatedByUserId: actor,
        })) as Id<"salesQuotations">;
        const versionId = (await ctx.tenantDb.insert("salesQuotationVersions", {
          quotationId,
          no: 1,
          terms: FIRST_TERMS,
          money: NO_MONEY,
          createdAt: now,
        })) as Id<"salesQuotationVersions">;
        await ctx.tenantDb.patch("salesQuotations", quotationId, { versionId });
        const row = { _id: quotationId, versionNo: 1 };
        await log(row, "CREATED");
        if (args.askForCost) await log(row, "COST_ASKED");
        return ok({ quotationId, revision: 1, status, versionNo: 1 });
      },
    ),
});

/** The request and its customer, as far as a call sends them. */
async function requestPatch(
  ctx: TenantFunctionContext,
  quotation: Doc<"salesQuotations">,
  input: {
    readonly request?: Request | undefined;
    readonly customerId?: Id<"customers"> | undefined;
  },
): Promise<
  Result<{ request?: Request; customerId?: Id<"customers"> }, Refusal>
> {
  const clean = input.request && checkRequest(input.request);
  if (clean?.ok === false) return clean;
  const { customerId } = input;
  if (customerId !== undefined && customerId !== quotation.customerId) {
    if (await isCustomerFixed(ctx, quotation._id))
      return refuse("QUOTATION_CUSTOMER_FIXED", "customerId");
    const customer = await checkCustomer(ctx, customerId);
    if (!customer.ok) return customer;
    // Its files are documents of the first customer.
    const file = await ctx.tenantDb
      .byIndex<Doc<"salesQuotationFiles">>(
        "salesQuotationFiles",
        "by_orgId_quotationId",
        [{ field: "quotationId", value: quotation._id }],
      )
      .first();
    if (file !== null) return refuse("FILES_BELONG_TO_CUSTOMER", "customerId");
    // So are the products the Cost maker chose, who may have asked back.
    const readProduct = readableProducts(ctx);
    for (const { productId } of quotation.versionId
      ? await readLines(ctx, quotation.versionId)
      : [])
      if (
        productId &&
        (await readProduct(productId))?.customerId !== customerId
      )
        return refuse("PRODUCTS_BELONG_TO_CUSTOMER", "customerId");
  }
  return ok(defined({ request: clean?.value, customerId }));
}

export const saveRequest = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: {
    ...quotationArgs,
    request,
    customerId: v.optional(v.id("customers")),
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "saveRequest", args, fields: ["request"] },
      ({ quotation }) => requestPatch(ctx, quotation, args),
    ),
});

/** Give it to the Cost maker, also as the answer to their question. */
export const askForCost = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: {
    ...quotationArgs,
    /** Saved with it when something changed. */
    request: v.optional(request),
    answer: v.optional(v.string()),
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "askForCost", args, fields: ["request"] },
      async ({ quotation, actor, log }) => {
        const answer = words(args.answer, LIMITS.text);
        if (answer === null) return refuse("FIELD_INVALID", "answer");
        const patch = await requestPatch(ctx, quotation, args);
        if (!patch.ok) return patch;
        await log(quotation, "COST_ASKED", { text: answer });
        return ok({
          ...patch.value,
          status: "COSTING" as const,
          costAsked: true,
          question: undefined,
          contactUserId: actor,
        });
      },
    ),
});

/**
 * A repeat order: take the lines, the costs and their note of an earlier
 * quotation of the same customer, and go to the price. Prices are not taken:
 * they are not Customer contact's to see or to set. The answer has no cost in
 * it either.
 */
export const useEarlierCost = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: {
    ...quotationArgs,
    request: v.optional(request),
    earlierId: v.id("salesQuotations"),
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "useEarlierCost", args, fields: ["request", "costFrom"] },
      async (change) => {
        const { quotation, version, log } = change;
        const patch = await requestPatch(ctx, quotation, args);
        if (!patch.ok) return patch;
        const earlier = await loadQuotation(ctx, args.earlierId);
        if (
          earlier === null ||
          earlier._id === quotation._id ||
          earlier.customerId !== quotation.customerId
        )
          return refuse("FIELD_INVALID", "earlierId");
        const earlierVersion = await loadVersion(ctx, earlier);
        const from = await readContent(ctx, earlierVersion._id);
        const drafts = from.lines.flatMap((line): LineDraft[] => {
          const cost = from.costs.get(line._id);
          if (cost === undefined) return [];
          return [
            {
              ...draftOf(line, cost),
              lineId: undefined,
              quantities: line.quantities.map(({ units, scale }) => ({
                units,
                scale,
              })),
              discount: undefined,
              addedBy: "COST",
            },
          ];
        });
        if (drafts.length === 0) return refuse("NO_COST_TO_USE", "earlierId");
        const [before, settings] = await Promise.all([
          readContent(ctx, version._id),
          readSettings(ctx),
        ]);
        const sums = workOut(drafts, {
          discount: version.discount,
          terms: version.terms,
          limitBps: await limitFor(ctx, settings, [change.actor], change.now),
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
        });
        // It explains these costs, so it comes with them.
        await writeCostNote(
          ctx,
          quotation._id,
          version,
          await readCostNote(ctx, earlierVersion._id),
        );
        await log(quotation, "EARLIER_COST_USED", { text: earlier.number });
        return ok({
          ...patch.value,
          status: "PRICING" as const,
          question: undefined,
          costFrom: earlier.number,
          contactUserId: change.actor,
        });
      },
    ),
});

/** Not a price request. It stays in the list of what is over. */
export const drop = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: quotationArgs,
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(ctx, { action: "drop", args }, async (change) => {
      await change.log(change.quotation, "DROPPED");
      return ok({ status: "DROPPED" as const, question: undefined });
    }),
});

export const bringBack = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: quotationArgs,
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(ctx, { action: "bringBack", args }, async (change) => {
      await change.log(change.quotation, "BROUGHT_BACK");
      return ok({ status: "REQUEST" as const });
    }),
});
