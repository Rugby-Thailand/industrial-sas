/** The files of a quotation, each with the customer document that holds it. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { QUOTATION_LIMITS as LIMITS } from "../model/sales/quotations";

type Link = Doc<"salesQuotationFiles">;

export const readLinks = (
  ctx: TenantFunctionContext,
  quotationId: Id<"salesQuotations">,
) =>
  ctx.tenantDb
    .byIndex<Link>("salesQuotationFiles", "by_orgId_quotationId", [
      { field: "quotationId", value: quotationId },
    ])
    .all(LIMITS.files);

/** A document somebody archived on the customer's page is left out. */
export async function readDocuments(
  ctx: TenantFunctionContext,
  quotationId: Id<"salesQuotations">,
) {
  const rows = await Promise.all(
    (await readLinks(ctx, quotationId)).map(async (link) => ({
      link,
      document: await ctx.tenantDb.get<Doc<"customerDocuments">>(
        "customerDocuments",
        link.documentId,
      ),
    })),
  );
  return rows.flatMap(({ link, document }) =>
    document === null ||
    document.state === "ARCHIVED" ||
    document.state === "PENDING"
      ? []
      : [{ link, document }],
  );
}
