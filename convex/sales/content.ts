/**
 * What is on one version: its lines, what they cost, the note that goes with
 * the cost, and the sums. The only module that opens the cost and profit
 * tables, so who gets them is decided in one place (`reads.ts`).
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { readableProducts } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import {
  costKnown,
  pricedLine,
  withoutLines,
  offeredMoney,
  type QuotationMoney,
  type QuotationProfit,
  type WholeDiscount,
} from "../model/sales/money";
import {
  DEFAULT_LOW_PRICE_BPS,
  QUOTATION_LIMITS as LIMITS,
} from "../model/sales/quotations";
import { defined, refuse, wholeNumber, words, type Refusal } from "./common";
import type { Change, Quotation, Version } from "./shared";

export type Line = Doc<"salesQuotationLines">;
type CostRow = Doc<"salesLineCosts">;
type CostNote = Pick<Doc<"salesCostNotes">, "text" | "byUserId" | "at">;
export type Profit = Doc<"salesQuotationProfits">;
export type LineCost = Pick<CostRow, "eachE4" | "extras">;
type Quantity = Line["quantities"][number];

/** A line as it will be saved, on its old row when it has one. */
export interface LineDraft extends Pick<
  Line,
  "kind" | "text" | "unit" | "quantities" | "chosen" | "addedBy"
> {
  readonly lineId?: Id<"salesQuotationLines"> | undefined;
  readonly productId?: Line["productId"] | undefined;
  readonly discount?: Line["discount"] | undefined;
  readonly cost: LineCost | null;
}
export interface Content {
  readonly lines: readonly Line[];
  readonly costs: ReadonlyMap<Id<"salesQuotationLines">, CostRow>;
}

export const readLines = (
  ctx: TenantFunctionContext,
  versionId: Id<"salesQuotationVersions">,
) =>
  ctx.tenantDb
    .byIndex<Line>("salesQuotationLines", "by_orgId_versionId_position", [
      { field: "versionId", value: versionId },
    ])
    .all(LIMITS.lines);

/** Costs by line. Only for somebody who may see a cost, or for the sums. */
export async function readCosts(
  ctx: TenantFunctionContext,
  versionId: Id<"salesQuotationVersions">,
): Promise<Content["costs"]> {
  const rows = await ctx.tenantDb
    .byIndex<CostRow>("salesLineCosts", "by_orgId_versionId", [
      { field: "versionId", value: versionId },
    ])
    .all(LIMITS.lines);
  return new Map(rows.map((row) => [row.lineId, row]));
}

export async function readContent(
  ctx: TenantFunctionContext,
  versionId: Id<"salesQuotationVersions">,
): Promise<Content> {
  const [lines, costs] = await Promise.all([
    readLines(ctx, versionId),
    readCosts(ctx, versionId),
  ]);
  return { lines, costs };
}

/** The note with the cost. Only for somebody who may see a cost. */
export const readCostNote = (
  ctx: TenantFunctionContext,
  versionId: Id<"salesQuotationVersions">,
) =>
  ctx.tenantDb
    .byIndex<Doc<"salesCostNotes">>("salesCostNotes", "by_orgId_versionId", [
      { field: "versionId", value: versionId },
    ])
    .unique();

/** Put this note with the cost of a version, or none. */
export async function writeCostNote(
  ctx: TenantFunctionContext,
  quotationId: Id<"salesQuotations">,
  version: Pick<Version, "_id" | "sentAt">,
  note: CostNote | null,
) {
  if (version.sentAt !== undefined)
    throw new Error("A sent version never changes");
  const old = await readCostNote(ctx, version._id);
  // Who wrote it stays with the words.
  if (old?.text === note?.text) return;
  if (old) await ctx.tenantDb.delete("salesCostNotes", old._id);
  if (note)
    await ctx.tenantDb.insert("salesCostNotes", {
      quotationId,
      versionId: version._id,
      text: note.text,
      byUserId: note.byUserId,
      at: note.at,
    });
}

/** Only for somebody who may see profit. */
export const readProfit = (
  ctx: TenantFunctionContext,
  versionId: Id<"salesQuotationVersions">,
) =>
  ctx.tenantDb
    .byIndex<Profit>("salesQuotationProfits", "by_orgId_versionId", [
      { field: "versionId", value: versionId },
    ])
    .unique();

/** The yes of a Price approver for a version that waited for it. */
export async function allowProfit(
  ctx: TenantFunctionContext,
  versionId: Id<"salesQuotationVersions">,
  allowed: NonNullable<Profit["allowed"]>,
) {
  const profit = await readProfit(ctx, versionId);
  if (profit === null) throw new Error("A priced version has no profit");
  await ctx.tenantDb.patch("salesQuotationProfits", profit._id, { allowed });
}

export const readSettings = (ctx: Pick<TenantFunctionContext, "tenantDb">) =>
  ctx.tenantDb
    .byIndex<Doc<"salesSettings">>("salesSettings", "by_orgId")
    .unique();

export const draftOf = (line: Line, cost: LineCost | undefined): LineDraft => ({
  lineId: line._id,
  kind: line.kind,
  productId: line.productId,
  text: line.text,
  unit: line.unit,
  quantities: line.quantities,
  chosen: line.chosen,
  discount: line.discount,
  addedBy: line.addedBy,
  cost:
    cost === undefined ? null : { eachE4: cost.eachE4, extras: cost.extras },
});

/** The same amount, however many decimals it was typed with. */
const thousandths = ({ units, scale }: Omit<Quantity, "eachSatang">) =>
  units * 10 ** (LIMITS.quantityScale - scale);
export const sameQuantity = (
  one: Omit<Quantity, "eachSatang">,
  other: Omit<Quantity, "eachSatang">,
) => thousandths(one) === thousandths(other);
export const sameQuantities = (
  one: readonly Omit<Quantity, "eachSatang">[],
  other: readonly Omit<Quantity, "eachSatang">[],
) =>
  one.length === other.length &&
  one.every((quantity, index) => sameQuantity(quantity, other[index]!));

/**
 * Words, unit, product and quantities of one line, checked and trimmed. A line
 * that is only words now has no product any more.
 */
export async function checkLine(
  readProduct: ReturnType<typeof readableProducts>,
  quotation: Pick<Quotation, "customerId">,
  line: Pick<Line, "kind" | "text" | "unit"> & {
    readonly productId?: Line["productId"] | undefined;
    readonly quantities: readonly Omit<Quantity, "eachSatang">[];
  },
  before: Line | undefined,
  at: string,
): Promise<
  Result<
    Pick<Line, "text" | "unit"> & {
      readonly productId?: Line["productId"] | undefined;
    },
    Refusal
  >
> {
  const text = words(line.text, LIMITS.text);
  if (!text) return refuse("FIELD_INVALID", `${at}.text`);
  const unit = words(line.unit, LIMITS.unit);
  if (!unit) return refuse("FIELD_INVALID", `${at}.unit`);
  if (line.productId !== undefined && line.productId !== before?.productId) {
    const product =
      line.kind === "PRODUCT" ? await readProduct(line.productId) : null;
    if (product?.customerId !== quotation.customerId)
      return refuse("FIELD_INVALID", `${at}.productId`);
  }
  const { quantities } = line;
  if (quantities.length < 1 || quantities.length > LIMITS.quantities)
    return refuse("FIELD_INVALID", `${at}.quantities`);
  for (const [index, quantity] of quantities.entries())
    if (
      !wholeNumber(quantity.scale, 0, LIMITS.quantityScale) ||
      !wholeNumber(quantity.units, 1, LIMITS.quantityUnits) ||
      quantities.slice(0, index).some((other) => sameQuantity(other, quantity))
    )
      return refuse("FIELD_INVALID", `${at}.quantities.${index}`);
  const productId = line.kind === "PRODUCT" ? line.productId : undefined;
  return ok({ text, unit, productId });
}

/** Whether it still costs what it did, whatever its extras are called. */
export const sameCost = (one: LineCost | undefined, other: LineCost) => {
  const numbers = ({ eachE4, extras }: LineCost) =>
    JSON.stringify([
      eachE4,
      extras.map(({ amountE4, per }) => [amountE4, per]),
    ]);
  return one !== undefined && numbers(one) === numbers(other);
};

export function checkCost(
  cost: LineCost,
  quantities: number,
  at: string,
): Result<LineCost | null, Refusal> {
  if (cost.eachE4.length !== quantities)
    return refuse("FIELD_INVALID", `${at}.eachE4`);
  for (const [index, each] of cost.eachE4.entries())
    if (each !== null && !wholeNumber(each, 0, LIMITS.costE4))
      return refuse("FIELD_INVALID", `${at}.eachE4.${index}`);
  if (cost.extras.length > LIMITS.extras)
    return refuse("FIELD_INVALID", `${at}.extras`);
  const extras = [];
  for (const [index, extra] of cost.extras.entries()) {
    const name = words(extra.name, LIMITS.short);
    if (!name || !wholeNumber(extra.amountE4, 0, LIMITS.costE4))
      return refuse("FIELD_INVALID", `${at}.extras.${index}`);
    extras.push({ ...extra, name });
  }
  const known = cost.eachE4.filter((each) => each !== null).length;
  if (known === 0 && extras.length === 0) return ok(null);
  // A line has a cost for every quantity or for none: the sums use one of
  // them, and another choice must not turn a known cost into an unknown one.
  if (known > 0 && known < quantities)
    return refuse("COST_MISSING", `${at}.eachE4`);
  return ok({ eachE4: [...cost.eachE4], extras });
}

export interface Sums {
  readonly money: QuotationMoney;
  readonly profit: QuotationProfit & { readonly limitBps: number };
}

/**
 * The sums of one version; a line without a price counts as nothing yet.
 * `profit.under` counts every quantity it is offered for.
 */
export function workOut(
  drafts: readonly LineDraft[],
  options: {
    readonly discount: WholeDiscount | undefined;
    readonly terms: Pick<Version["terms"], "depositBps" | "earlyBps">;
    readonly limitBps: number;
  },
): Result<Sums, Refusal> {
  const sums = offeredMoney(
    drafts.map(({ quantities, chosen, discount, cost }) => {
      const at = (index: number) =>
        pricedLine(
          quantities[index]!,
          { eachSatang: quantities[index]!.eachSatang, discount },
          cost && { eachE4: cost.eachE4[index] ?? null, extras: cost.extras },
        );
      return {
        chosen: at(chosen),
        // One without a price yet is not a low price.
        others: quantities.flatMap(({ eachSatang }, index) =>
          index === chosen || eachSatang === undefined ? [] : [at(index)],
        ),
      };
    }),
    {
      discount: options.discount,
      depositBps: options.terms.depositBps,
      earlyBps: options.terms.earlyBps,
      limitBps: options.limitBps,
    },
  );
  return sums === null
    ? refuse("TOO_LARGE")
    : ok({
        money: sums.money,
        profit: { ...sums.profit, limitBps: options.limitBps },
      });
}

/** As it is set. Whoever makes a price goes by `limitFor`. */
export const limitOf = (settings: Doc<"salesSettings"> | null) =>
  settings?.lowPriceBps ?? DEFAULT_LOW_PRICE_BPS;

/** Whether the Cost maker's part is there: at least one line with a cost. */
export const anyCost = (drafts: readonly LineDraft[]) =>
  drafts.some(
    ({ cost, chosen }) =>
      cost !== null &&
      costKnown({ eachE4: cost.eachE4[chosen] ?? null, extras: cost.extras }),
  );

/**
 * Save the lines of a version that was not sent, in this order, with their
 * costs and the sums. Everything is checked before.
 */
export async function writeContent(
  ctx: TenantFunctionContext,
  {
    quotationId,
    version,
    before,
    drafts,
    sums,
    allowed,
    change,
  }: {
    readonly quotationId: Id<"salesQuotations">;
    readonly version: Pick<Version, "_id" | "sentAt">;
    /** What is saved now; nothing for a new version. */
    readonly before: Content;
    readonly drafts: readonly LineDraft[];
    readonly sums: Sums;
    /** Who let a price under the limit pass. */
    readonly allowed?: Profit["allowed"];
    readonly change: Pick<Change, "now" | "actor">;
  },
) {
  if (version.sentAt !== undefined)
    throw new Error("A sent version never changes");
  const { tenantDb } = ctx;
  const owner = { quotationId, versionId: version._id };
  const kept = new Set(drafts.map(({ lineId }) => lineId));
  for (const line of before.lines) {
    if (kept.has(line._id)) continue;
    await tenantDb.delete("salesQuotationLines", line._id);
    const cost = before.costs.get(line._id);
    if (cost) await tenantDb.delete("salesLineCosts", cost._id);
  }
  for (const [position, { lineId, cost, ...fields }] of drafts.entries()) {
    let id = lineId;
    if (id === undefined)
      id = (await tenantDb.insert(
        "salesQuotationLines",
        defined({ ...owner, position, ...fields }),
      )) as Id<"salesQuotationLines">;
    else
      // A missing product or discount clears the old one.
      await tenantDb.patch("salesQuotationLines", id, {
        position,
        ...fields,
        productId: fields.productId,
        discount: fields.discount,
      });
    const old = before.costs.get(id);
    const row = { ...cost, byUserId: change.actor, at: change.now };
    if (cost === null) {
      if (old) await tenantDb.delete("salesLineCosts", old._id);
    } else if (old === undefined)
      await tenantDb.insert("salesLineCosts", { ...owner, lineId: id, ...row });
    else if (
      JSON.stringify([old.eachE4, old.extras]) !==
      JSON.stringify([cost.eachE4, cost.extras])
    )
      await tenantDb.patch("salesLineCosts", old._id, row);
  }
  const profit = await readProfit(ctx, version._id);
  if (profit) await tenantDb.delete("salesQuotationProfits", profit._id);
  await tenantDb.insert(
    "salesQuotationProfits",
    defined({ ...owner, ...sums.profit, allowed }),
  );
  return withoutLines(sums.money);
}
