/**
 * Running document numbers, one series for each document type, prefix and
 * period. HR lets an administrator choose its formats; other features pass
 * their own. The tables keep their first name, `hrDocumentSequences`.
 */
import type { Doc } from "../_generated/dataModel";
import { documentNumber, documentPeriodKey } from "../model/hr/requests";
import type { TenantDocumentAccess } from "./tenantDb";

type NumberFormat = Pick<
  Doc<"hrDocumentFormats">,
  "prefix" | "period" | "digits"
>;

/** Take the next number in the caller's transaction, so gaps need a rollback. */
export async function nextNumber(
  tenantDb: TenantDocumentAccess,
  {
    docType,
    format,
    date,
  }: {
    readonly docType: string;
    readonly format: NumberFormat;
    readonly date: string;
  },
): Promise<string> {
  const series = `${format.prefix}:${documentPeriodKey(format.period, date)}`;
  const row = await tenantDb
    .byIndex<Doc<"hrDocumentSequences">>(
      "hrDocumentSequences",
      "by_orgId_docType_series",
      [
        { field: "docType", value: docType },
        { field: "series", value: series },
      ],
    )
    .unique();
  const next = row?.next ?? 1;
  if (row === null)
    await tenantDb.insert("hrDocumentSequences", {
      docType,
      series,
      next: next + 1,
    });
  else await tenantDb.patch("hrDocumentSequences", row._id, { next: next + 1 });
  return documentNumber(format, date, next);
}
