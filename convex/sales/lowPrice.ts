/**
 * Whether a finished price may leave the Price setter.
 *
 * A quotation under the organization's limit needs a yes, and nobody says yes
 * to their own price, except the only person who has that right. A yes is for
 * one version with exactly these prices, costs and discounts (`priceKeyOf`),
 * so it still counts after the price was taken back and not changed.
 */
import type { Doc, Id } from "../_generated/dataModel";
import {
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import { sha256Hex } from "../lib/idempotency";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { QuotationProfit } from "../model/sales/money";
import { STEP_PERMISSION, type Rights } from "../model/sales/quotations";
import type { LineDraft, Profit } from "./content";
import type { Change, Quotation, Version } from "./shared";

export type LowPriceAsk = Doc<"salesLowPriceAsks">;
type VersionId = Id<"salesQuotationVersions">;

/** Another key: another price, cost, quantity or discount. Words do not count. */
export const priceKeyOf = (
  drafts: readonly Pick<
    LineDraft,
    "quantities" | "chosen" | "discount" | "cost"
  >[],
  discount: Version["discount"],
) =>
  sha256Hex(
    JSON.stringify([
      drafts.map(({ quantities, chosen, discount: off, cost }) => [
        quantities.map(({ units, scale, eachSatang }) => [
          units,
          scale,
          eachSatang ?? null,
        ]),
        chosen,
        off ? [off.kind, off.value] : null,
        cost
          ? [
              cost.eachE4,
              cost.extras.map(({ amountE4, per }) => [amountE4, per]),
            ]
          : null,
      ]),
      discount ? [discount.kind, discount.value] : null,
    ]),
  );

/** Whether this person is the only one who may say yes to a low price. */
export async function isOnlyApprover(
  ctx: TenantFunctionContext,
  now: number,
): Promise<boolean> {
  const approvers = await permissionHolders(
    tenantAccessAdministratorReader(ctx.tenantDb),
    STEP_PERMISSION.APPROVE,
    now,
  );
  return approvers.size === 1 && approvers.has(ctx.tenant.membership._id);
}

type LowPriceVerdict =
  | { readonly kind: "NEEDS_YES" }
  | { readonly kind: "NOT_LOW" }
  /** By an earlier yes, or by the only approver, now and of their own. */
  | {
      readonly kind: "HAS_YES" | "ONLY_APPROVER";
      readonly allowed: NonNullable<Profit["allowed"]>;
    };

export async function judgeLowPrice(
  ctx: TenantFunctionContext,
  {
    versionId,
    profit,
    priceKey,
    rights,
    now,
  }: {
    readonly versionId: VersionId;
    readonly profit: Pick<QuotationProfit, "under">;
    readonly priceKey: string;
    readonly rights: Rights;
    readonly now: number;
  },
): Promise<LowPriceVerdict> {
  if (!profit.under) return { kind: "NOT_LOW" };
  // After a yes nobody asks for the same again, so it is the newest.
  const [same] = await ctx.tenantDb
    .byIndex<LowPriceAsk>(
      "salesLowPriceAsks",
      "by_orgId_versionId_priceKey_at",
      [
        { field: "versionId", value: versionId },
        { field: "priceKey", value: priceKey },
      ],
    )
    .take(1, "desc");
  if (same?.answer?.yes) {
    const { byUserId, at } = same.answer;
    return { kind: "HAS_YES", allowed: { byUserId, at } };
  }
  if (rights.has("APPROVE") && (await isOnlyApprover(ctx, now)))
    return {
      kind: "ONLY_APPROVER",
      allowed: { byUserId: ctx.tenant.actor._id, at: now },
    };
  return { kind: "NEEDS_YES" };
}

/** The last time somebody asked about this version. */
export async function newestAsk(
  ctx: TenantFunctionContext,
  versionId: VersionId,
): Promise<LowPriceAsk | undefined> {
  const [ask] = await ctx.tenantDb
    .byIndex<LowPriceAsk>("salesLowPriceAsks", "by_orgId_versionId_at", [
      { field: "versionId", value: versionId },
    ])
    .take(1, "desc");
  return ask;
}

export async function askApprover(
  ctx: TenantFunctionContext,
  {
    quotation,
    version,
    actor,
    now,
    log,
  }: Change & { readonly quotation: Quotation; readonly version: Version },
  { priceKey, reason }: Pick<LowPriceAsk, "priceKey" | "reason">,
) {
  await ctx.tenantDb.insert("salesLowPriceAsks", {
    quotationId: quotation._id,
    versionId: version._id,
    priceKey,
    reason,
    byUserId: actor,
    at: now,
  });
  await log(quotation, "LOW_PRICE_ASKED", { text: reason });
}
